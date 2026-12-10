import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { TokenSigner } from './auth.js';
import { ANIMALS } from './domain/animals.js';
import { PHOTO_COUNT } from './domain/photos.js';
import { RuleError, type User } from './domain/model.js';
import { MAX_PERSONA_TURNS } from './domain/personaChat.js';
import { MAX_FOLLOW_UPS, QUESTIONS } from './domain/questions.js';
import { REPORT_REASONS } from './domain/report.js';
import { SAFETY_TIPS } from './domain/safety.js';
import type { Question } from './domain/types.js';
import { messageDto, recommendationDto, roomDto, userDto } from './serialize.js';
import { HttpError, OPENER_MAX, type BFiveService } from './service.js';

type Authed = Request & { user: User };
/** 질문 직렬화: 꼬리 질문은 LLM(cardWriter)이 답변마다 판단하므로 어떤 질문이든 나올 수 있다 */
function questionDto(q: Question) {
  return { ...q, hasFollowUp: true };
}


const answerSchema = z.object({
  questionId: z.string().max(40),
  text: z.string().max(200).default(''),
});

export function createApp(
  service: BFiveService,
  signer: TokenSigner,
  { corsOrigins = (process.env.CORS_ORIGIN ?? '*').split(',').map((o) => o.trim()) }: { corsOrigins?: string[] } = {},
) {
  const allowAll = corsOrigins.includes('*');
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));

  app.use((req, res, next) => {
    // 허용한 주소에서 온 요청에만 그 주소를 돌려준다 (개발용 *는 모두 허용)
    const origin = req.headers.origin;
    if (allowAll) res.setHeader('Access-Control-Allow-Origin', '*');
    else if (origin && corsOrigins.includes(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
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

  // -------------------------------------------------------------- public
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/meta', (_req, res) => {
    res.json({
      animals: ANIMALS,
      photoCount: PHOTO_COUNT,
      questions: QUESTIONS.map(questionDto),
      maxFollowUps: MAX_FOLLOW_UPS,
      maxPersonaTurns: MAX_PERSONA_TURNS,
      maxOpenerLength: OPENER_MAX,
      safetyTips: SAFETY_TIPS,
      reportReasons: REPORT_REASONS,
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
      const user = await service.login(body.nickname, body.password);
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
      await service.store.deleteUser(req.user.id);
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
      const body = z.object({ text: z.string() }).parse(req.body);
      const created = await service.sendMessage(req.user, String(req.params.id), body.text);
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
      return void res.status(status).json({ error: { code: err.code, message: err.message } });
    }
    if ((err as { type?: string })?.type === 'entity.parse.failed') {
      return void res.status(400).json({ error: { code: 'bad_request', message: 'JSON 형식이 아니에요.' } });
    }
    console.error(err);
    res.status(500).json({ error: { code: 'internal', message: '잠시 후 다시 시도해 주세요.' } });
  });

  return app;
}
