import { createHash, timingSafeEqual } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { TokenSigner } from './auth.js';
import { LoginLimiter } from './loginLimiter.js';
import { ANIMALS } from './domain/animals.js';
import { PHOTO_COUNT } from './domain/photos.js';
import { RuleError, type User } from './domain/model.js';
import { MAX_PERSONA_TURNS } from './domain/personaChat.js';
import { QUESTIONS } from './domain/questions.js';
import { REPORT_REASONS } from './domain/report.js';
import { SAFETY_TIPS } from './domain/safety.js';
import type { Question } from './domain/types.js';
import { SCALE_MAX, SCALE_MIN, SURVEY_PHASES, SURVEY_QUESTIONS, SURVEY_RANGES, SURVEY_ROLES, PHASE_ITEMS, type SurveyRange, type SurveyRole } from './domain/survey.js';
import { messageDto, recommendationDto, roomDto, userDto } from './serialize.js';
import { HttpError, OPENER_MAX, type BFiveService } from './service.js';

type Authed = Request & { user: User };
/** 질문 직렬화: 꼬리 질문은 LLM(cardWriter)이 답변마다 판단하므로 어떤 질문이든 나올 수 있다 */
function questionDto(q: Question) {
  return { ...q, hasFollowUp: true };
}


/**
 * 서비스 규칙 위반(RuleError) 안내. 저장소·DB가 낸 원문(영어)은 화면에 내보내지 않는다.
 * 대부분은 서비스가 먼저 걸러 한국어로 안내하고, 여기는 동시에 일어난 요청처럼 그 뒤에 걸린 경우다.
 */
const RULE_MESSAGES: Record<RuleError['code'], string> = {
  room_closed: '이 대화방은 닫혔어요.',
  persona_phase_over: '이미 실제 대화로 넘어간 방이에요.',
  persona_turn_limit: `모의 대화 ${MAX_PERSONA_TURNS}회를 모두 사용했어요.`,
  not_initiator: '상대에게 관심을 보낸 사람만 할 수 있어요.',
  real_not_started: '아직 실제 대화가 시작되지 않았어요.',
  not_member: '대화방을 찾을 수 없어요.',
  room_exists: '이미 열려 있는 대화방이 있어요.',
  follow_up_limit: '꼬리 질문은 질문마다 한 번만 할 수 있어요.',
  // 차단한 사이라는 사실은 알리지 않는다
  blocked: '프로필을 찾을 수 없어요.',
  real_not_requested: '아직 실제 대화 요청이 없어요.',
  refine_limit: '추가 대화를 모두 사용했어요.',
  survey_duplicate: '이미 답한 설문이에요.',
  invalid: '요청을 처리하지 못했어요. 입력한 내용을 확인해 주세요.',
};

const answerSchema = z.object({
  questionId: z.string().max(40),
  text: z.string().max(200).default(''),
});

export function createApp(
  service: BFiveService,
  signer: TokenSigner,
  {
    corsOrigins = (process.env.CORS_ORIGIN ?? '*').split(',').map((o) => o.trim()),
    adminPassword = null,
    trustProxy = 0,
    now,
  }: {
    corsOrigins?: string[];
    /** 관리자 모드 비밀번호. null이면 관리자 API는 404 (서버는 config의 값을 넘긴다) */
    adminPassword?: string | null;
    /**
     * 앞에 둔 프록시(로드 밸런서) 수. 1 이상이면 X-Forwarded-For에서 접속한 곳(IP)을 읽는다 (로그인 시도 제한에 쓴다).
     * 0이면 연결된 주소를 그대로 쓴다 (프록시 뒤에서는 모두 같은 주소로 보여 닉네임 기준으로만 세는 것과 같아진다)
     */
    trustProxy?: number;
    /** 테스트용 시계 (관리자 비밀번호 시도 제한) */
    now?: () => Date;
  } = {},
) {
  const allowAll = corsOrigins.includes('*');
  const app = express();
  app.disable('x-powered-by');
  if (trustProxy > 0) app.set('trust proxy', trustProxy);
  app.use(express.json({ limit: '32kb' }));

  app.use((req, res, next) => {
    // 허용한 주소에서 온 요청에만 그 주소를 돌려준다 (개발용 *는 모두 허용)
    const origin = req.headers.origin;
    if (allowAll) res.setHeader('Access-Control-Allow-Origin', '*');
    else if (origin && corsOrigins.includes(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Admin-Password');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return void res.sendStatus(204);
    next();
  });

  const wrap =
    (fn: (req: Authed, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
      fn(req as Authed, res).catch(next);

  const authed = (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    const token = signer.verify(header?.startsWith('Bearer ') ? header.slice(7) : null);
    if (!token) return next(new HttpError(401, 'unauthorized', '다시 시작해 주세요.'));
    service
      .requireUser(token.userId)
      .then((user) => {
        // 비밀번호를 바꾼 뒤에는 예전 토큰(다른 기기)을 받지 않는다
        if (user.sessionVersion !== token.version) {
          throw new HttpError(401, 'session_expired', '비밀번호가 바뀌어 다시 로그인해 주세요.');
        }
        (req as Authed).user = user;
        next();
      })
      .catch(next);
  };

  /**
   * 관리자 비밀번호 시도 제한. 비밀번호가 짧아(기본 4자리) 무차별 대입을 막는다.
   * - 한 사용자: 15분에 5번 틀리면 429
   * - 서버 전체: 15분에 30번 틀리면 429 (계정을 여러 개 만들어 시도하는 경우)
   */
  const adminFailsPerUser = new LoginLimiter(5, 15 * 60 * 1000, now);
  const adminFailsAll = new LoginLimiter(30, 15 * 60 * 1000, now);
  const ALL = 'all';

  /**
   * 관리자 비밀번호 확인 (authed 뒤에 쓴다: 로그인한 사람만 시도할 수 있다).
   * 비밀번호는 저장하지 않고 요청마다 X-Admin-Password 헤더로 받는다.
   * 길이와 상관없이 같은 시간에 비교하도록 해시끼리 비교한다.
   */
  const adminOnly = (req: Request, _res: Response, next: NextFunction) => {
    if (!adminPassword) return next(new HttpError(404, 'not_found', '없는 경로예요.'));
    const key = `user:${(req as Authed).user.id}`;
    const wait = Math.max(adminFailsPerUser.retryAfterMs(key), adminFailsAll.retryAfterMs(ALL));
    if (wait > 0) {
      const minutes = Math.max(1, Math.ceil(wait / 60000));
      return next(
        new HttpError(429, 'too_many_attempts', `관리자 비밀번호를 여러 번 틀렸어요. ${minutes}분 뒤에 다시 시도해 주세요.`, {
          retryAfterSeconds: Math.ceil(wait / 1000),
        }),
      );
    }
    const given = String(req.headers['x-admin-password'] ?? '');
    const digest = (v: string) => createHash('sha256').update(v).digest();
    if (!timingSafeEqual(digest(given), digest(adminPassword))) {
      adminFailsPerUser.fail(key);
      adminFailsAll.fail(ALL);
      // 로그인 토큰 문제(401)와 구분되도록 403으로 돌려준다 (401이면 화면이 로그아웃시킨다)
      return next(new HttpError(403, 'wrong_admin_password', '관리자 비밀번호가 맞지 않아요.'));
    }
    adminFailsPerUser.succeed(key);
    next();
  };

  // -------------------------------------------------------------- public
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/meta', (_req, res) => {
    res.json({
      animals: ANIMALS,
      photoCount: PHOTO_COUNT,
      questions: QUESTIONS.map(questionDto),
      maxPersonaTurns: MAX_PERSONA_TURNS,
      maxOpenerLength: OPENER_MAX,
      safetyTips: SAFETY_TIPS,
      reportReasons: REPORT_REASONS,
      // 설문 문항·단계별 문항·척도 (화면은 같은 내용을 frontend/src/lib/survey.ts에 둔다)
      survey: { questions: SURVEY_QUESTIONS, phaseItems: PHASE_ITEMS, scale: { min: SCALE_MIN, max: SCALE_MAX } },
    });
  });

  app.post(
    '/api/users',
    wrap(async (req, res) => {
      const body = z
        .object({ nickname: z.string(), photo: z.string().optional(), password: z.string(), gender: z.string().optional() })
        .parse(req.body);
      const user = await service.createUser(body.nickname, body.photo ?? '', body.password, body.gender ?? '');
      res.status(201).json({ user: userDto(user), token: signer.sign(user.id, user.sessionVersion) });
    }),
  );

  app.post(
    '/api/auth/login',
    wrap(async (req, res) => {
      const body = z.object({ nickname: z.string(), password: z.string() }).parse(req.body);
      const user = await service.login(body.nickname, body.password, req.ip ?? '');
      res.json({ user: userDto(user), token: signer.sign(user.id, user.sessionVersion) });
    }),
  );

  // -------------------------------------------------------------- me
  app.get(
    '/api/me',
    authed,
    wrap(async (req, res) => {
      // 카드 내용은 본인에게 돌려주지 않는다. 만들었는지, 첫마디를 썼는지만 알린다
      const persona = await service.store.getPersona(req.user.id);
      res.json({ user: userDto(req.user), hasPersona: Boolean(persona), hasOpener: Boolean(persona?.opener) });
    }),
  );

  app.put(
    '/api/me/password',
    authed,
    wrap(async (req, res) => {
      const body = z.object({ currentPassword: z.string(), newPassword: z.string() }).parse(req.body);
      const version = await service.changePassword(req.user, body.currentPassword, body.newPassword);
      // 지금 기기는 새 토큰으로 계속 로그인 상태를 유지한다
      res.json({ token: signer.sign(req.user.id, version) });
    }),
  );

  app.delete(
    '/api/me',
    authed,
    wrap(async (req, res) => {
      await service.deleteAccount(req.user);
      res.status(204).end();
    }),
  );

  // 온보딩: 정해진 질문을 순서대로 하나씩. 답변마다 섹션 작성·꼬리 질문 판단이 이루어진다.
  app.get(
    '/api/me/onboarding',
    authed,
    wrap(async (req, res) => {
      const draft = await service.getOnboarding(req.user);
      if (!draft) return res.json({ draft: null, nextQuestion: questionDto(QUESTIONS[0]) });
      const nextQuestion = QUESTIONS.find((q) => !draft.answers.some((a) => a.questionId === q.id));
      res.json({
        draft: { answered: draft.answers.map((a) => a.questionId), followUpsUsed: draft.followUpsUsed },
        ...(draft.pendingFollowUp
          ? { followUp: draft.pendingFollowUp }
          : nextQuestion
            ? { nextQuestion: questionDto(nextQuestion) }
            : {}),
      });
    }),
  );

  app.post(
    '/api/me/onboarding/answer',
    authed,
    wrap(async (req, res) => {
      const { answer } = z.object({ answer: answerSchema }).parse(req.body);
      const result = await service.answerOnboarding(req.user, answer);
      if (result.step === 'followUp') return res.json({ step: 'followUp', followUp: result.followUp });
      if (result.step === 'question') return res.json({ step: 'question', nextQuestion: questionDto(result.question) });
      res.json({ step: 'done' });
    }),
  );

  // 토키 첫마디: 상대가 Yes를 누르면 내 AI 토키가 이 말로 대화를 시작한다
  app.put(
    '/api/me/opener',
    authed,
    wrap(async (req, res) => {
      const { text } = z.object({ text: z.string() }).parse(req.body);
      await service.setOpener(req.user, text);
      res.json({ hasOpener: true });
    }),
  );
  // 상태 메시지(한 줄 소개): 다른 사람에게 보이는 프로필 사진 아래 한 줄
  app.get(
    '/api/me/intro',
    authed,
    wrap(async (req, res) => {
      res.json(await service.getIntro(req.user));
    }),
  );
  // AI 추천 후보 (저장하지 않는다. 고른 뒤 PUT으로 저장)
  app.post(
    '/api/me/intro/suggestions',
    authed,
    wrap(async (req, res) => {
      res.json({ suggestions: await service.suggestIntros(req.user) });
    }),
  );
  // 직접 수정 (추천을 고르거나 고쳐 쓴 글도 여기로 저장)
  app.put(
    '/api/me/intro',
    authed,
    wrap(async (req, res) => {
      const { text } = z.object({ text: z.string() }).parse(req.body);
      res.json(await service.setIntro(req.user, text));
    }),
  );
  // -------------------------------------------------------------- persona refine
  // 구체화 대화: 카드 완성 뒤 질문·답변을 최대 5회 더 나눈다. 응답에 카드 내용은 담지 않는다.
  app.get(
    '/api/me/refine',
    authed,
    wrap(async (req, res) => {
      res.json(await service.getRefine(req.user));
    }),
  );

  app.post(
    '/api/me/refine/question',
    authed,
    wrap(async (req, res) => {
      res.json(await service.nextRefineQuestion(req.user));
    }),
  );

  app.post(
    '/api/me/refine/answer',
    authed,
    wrap(async (req, res) => {
      const { text } = z.object({ text: z.string() }).parse(req.body);
      res.json(await service.answerRefine(req.user, text));
    }),
  );

  // -------------------------------------------------------------- explore
  app.get(
    '/api/recommendations',
    authed,
    wrap(async (req, res) => {
      const { items, daily } = await service.recommendations(req.user);
      res.json({ items: items.map(recommendationDto), daily });
    }),
  );

  app.post(
    '/api/swipes',
    authed,
    wrap(async (req, res) => {
      const body = z.object({ targetId: z.string().uuid(), liked: z.boolean() }).parse(req.body);
      const room = await service.swipe(req.user, body.targetId, body.liked);
      res.status(201).json({ room: room ? roomDto(room, req.user.id, await service.publicProfile(room.partnerId)) : null });
    }),
  );

  app.delete(
    '/api/swipes/passed',
    authed,
    wrap(async (req, res) => {
      await service.store.resetPassed(req.user.id);
      res.status(204).end();
    }),
  );

  // -------------------------------------------------------------- rooms
  const partnerOf = (room: { initiatorId: string; partnerId: string }, viewer: string) =>
    service.publicProfile(room.initiatorId === viewer ? room.partnerId : room.initiatorId);

  app.get(
    '/api/rooms',
    authed,
    wrap(async (req, res) => {
      const rooms = await service.listRooms(req.user);
      const items = await Promise.all(
        rooms.map(async (r) => {
          // 상대 프로필이 없는 방(토키를 만들지 않은 계정 등) 하나 때문에 목록 전체가 막히지 않게 건너뛴다
          const partner = await partnerOf(r, req.user.id).catch((err) => {
            if (err instanceof HttpError && err.code === 'not_found') return null;
            throw err;
          });
          if (!partner) return null;
          const last = (await service.store.visibleMessages(r.id, req.user.id)).filter((m) => m.senderType !== 'system').at(-1);
          return {
            ...roomDto(r, req.user.id, partner),
            lastMessage: last ? messageDto(last, req.user.id) : null,
          };
        }),
      );
      res.json({ items: items.filter((x) => x !== null) });
    }),
  );

  app.get(
    '/api/rooms/:id',
    authed,
    wrap(async (req, res) => {
      const { room, messages } = await service.messages(req.user, String(req.params.id));
      res.json({
        room: roomDto(room, req.user.id, await partnerOf(room, req.user.id)),
        messages: messages.map((m) => messageDto(m, req.user.id)),
      });
    }),
  );

  app.post(
    '/api/rooms/:id/messages',
    authed,
    wrap(async (req, res) => {
      // phase: 보내는 화면이 알고 있던 단계 (토키 대화 / 실제 대화). 그사이 단계가 바뀌었으면 409 phase_changed
      const body = z.object({ text: z.string(), phase: z.enum(['persona', 'real']).optional() }).parse(req.body);
      const created = await service.sendMessage(req.user, String(req.params.id), body.text, body.phase);
      const room = await service.requireRoom(req.user, String(req.params.id));
      res.status(201).json({
        room: roomDto(room, req.user.id, await partnerOf(room, req.user.id)),
        messages: created.map((m) => messageDto(m, req.user.id)),
      });
    }),
  );

  app.post(
    '/api/rooms/:id/switch',
    authed,
    wrap(async (req, res) => {
      // '대화하기': 실제 대화 요청. 상대가 수락해야 실제 대화가 시작된다 (가상 프로필도 잠시 뒤 수락)
      const { room, messages } = await service.requestRealChat(req.user, String(req.params.id));
      res.json({
        room: roomDto(room, req.user.id, await partnerOf(room, req.user.id)),
        messages: messages.map((m) => messageDto(m, req.user.id)),
        safetyTips: SAFETY_TIPS,
      });
    }),
  );

  app.post(
    '/api/rooms/:id/accept',
    authed,
    wrap(async (req, res) => {
      const { room, messages } = await service.acceptRealChat(req.user, String(req.params.id));
      res.json({
        room: roomDto(room, req.user.id, await partnerOf(room, req.user.id)),
        messages: messages.map((m) => messageDto(m, req.user.id)),
        safetyTips: SAFETY_TIPS,
      });
    }),
  );

  app.post(
    '/api/rooms/:id/decline',
    authed,
    wrap(async (req, res) => {
      await service.declineRealChat(req.user, String(req.params.id));
      res.status(204).end();
    }),
  );

  app.post(
    '/api/rooms/:id/leave',
    authed,
    wrap(async (req, res) => {
      await service.leave(req.user, String(req.params.id));
      res.status(204).end();
    }),
  );

  // -------------------------------------------------------------- 설문 (불확실성 감소 이론, A/B 실험)
  // 이 매칭(대화방)에서 지금 띄울 설문 단계
  app.get(
    '/api/rooms/:id/survey',
    authed,
    wrap(async (req, res) => {
      res.json(await service.surveyStatus(req.user, String(req.params.id)));
    }),
  );

  // 설문 응답 또는 건너뛰기. 그 단계에 없는 문항은 무시하고 null로 저장한다
  const score = z.number().int().min(SCALE_MIN).max(SCALE_MAX).nullish();
  app.post(
    '/api/rooms/:id/survey',
    authed,
    wrap(async (req, res) => {
      const body = z
        .object({
          phase: z.enum(SURVEY_PHASES as unknown as [string, ...string[]]),
          skipped: z.boolean().default(false),
          q1: score,
          q2: score,
          q3: score,
          q4: score,
        })
        .parse(req.body);
      const status = await service.submitSurvey(req.user, String(req.params.id), {
        ...body,
        phase: body.phase as (typeof SURVEY_PHASES)[number],
      });
      res.status(201).json(status);
    }),
  );

  // 관리자 모드: 설문 결과 집계 (로그인 + 관리자 비밀번호). role: 요청한 사람(initiator, 기본) / 요청을 받은 사람(partner)
  app.get(
    '/api/admin/survey/summary',
    authed,
    adminOnly,
    wrap(async (req, res) => {
      const range = z.enum(SURVEY_RANGES as unknown as [string, ...string[]]).default('all').parse(req.query.range ?? undefined);
      const role = z.enum(SURVEY_ROLES as unknown as [string, ...string[]]).default('initiator').parse(req.query.role ?? undefined);
      res.json(await service.surveySummary(range as SurveyRange, role as SurveyRole));
    }),
  );

  // -------------------------------------------------------------- 신고 · 차단
  app.post(
    '/api/blocks',
    authed,
    wrap(async (req, res) => {
      const body = z.object({ targetId: z.string().uuid() }).parse(req.body);
      await service.block(req.user, body.targetId);
      res.status(204).end();
    }),
  );

  app.get(
    '/api/blocks',
    authed,
    wrap(async (req, res) => {
      res.json({ items: await service.listBlocks(req.user) });
    }),
  );

  app.delete(
    '/api/blocks/:targetId',
    authed,
    wrap(async (req, res) => {
      await service.unblock(req.user, String(req.params.targetId));
      res.status(204).end();
    }),
  );

  app.post(
    '/api/reports',
    authed,
    wrap(async (req, res) => {
      const body = z
        .object({
          targetId: z.string().uuid(),
          roomId: z.string().uuid().nullish(),
          reason: z.string(),
          detail: z.string().optional(),
        })
        .parse(req.body);
      await service.report(req.user, body);
      res.status(201).json({ blocked: true });
    }),
  );

  // -------------------------------------------------------------- errors
  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: '없는 경로예요.' } });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      return void res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err instanceof z.ZodError) {
      return void res.status(400).json({ error: { code: 'bad_request', message: '요청 형식을 확인해 주세요.', details: err.issues } });
    }
    if (err instanceof RuleError) {
      const status = err.code === 'not_member' ? 404 : err.code === 'room_closed' ? 410 : 409;
      return void res.status(status).json({ error: { code: err.code, message: RULE_MESSAGES[err.code] } });
    }
    if ((err as { type?: string })?.type === 'entity.parse.failed') {
      return void res.status(400).json({ error: { code: 'bad_request', message: 'JSON 형식이 아니에요.' } });
    }
    console.error(err);
    res.status(500).json({ error: { code: 'internal', message: '잠시 후 다시 시도해 주세요.' } });
  });

  return app;
}
