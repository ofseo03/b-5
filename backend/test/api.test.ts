import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { TokenSigner } from '../src/auth.js';

import { MockPersonaEngine, type PersonaEngine, type PersonaReplyInput } from '../src/persona/engine.js';
import { BFiveService } from '../src/service.js';
import { MemoryStore } from '../src/store/memoryStore.js';
import { PgStore } from '../src/store/pgStore.js';
import type { Store } from '../src/store/store.js';
import { ANSWERS, CARD, GYEWOL, HONG, INTRO_SUGGESTIONS, REFINE_QUESTION, SEONDAL, YOUNGHEE, answerOnboarding, login, makeCardWriter, makeCardWriterAlwaysFollowUp, makeCardWriterWithFollowUp, onboard, signUp } from './helpers.js';

/**
 * 같은 API 시나리오를 두 저장소에서 돌린다.
 * PostgreSQL은 TEST_DATABASE_URL이 있을 때만 (database/ 마이그레이션과 시드가 적용된 테스트 DB).
 */
const stores: [string, () => Store, (() => Promise<void>)?][] = [['memory', () => new MemoryStore()]];
const pgUrl = process.env.TEST_DATABASE_URL;
if (pgUrl) {
  stores.push([
    'postgres',
    () => new PgStore(pgUrl),
    async () => {
      const c = new pg.Client({ connectionString: pgUrl });
      await c.connect();
      await c.query('DELETE FROM moderation_flags; DELETE FROM chat_rooms; DELETE FROM swipes; DELETE FROM users WHERE NOT is_mock;');
      await c.end();
    },
  ]);
}

describe.each(stores)('API (%s store)', (_name, makeStore, reset) => {
  let store: Store;
  let app: ReturnType<typeof createApp>;

  beforeEach(async () => {
    await reset?.();
    await store?.close();
    store = makeStore();
    app = createApp(new BFiveService(store, new MockPersonaEngine(), makeCardWriter(), { mockReplyDelayMs: 0 }), new TokenSigner('test-secret'));
  });

  afterAll(async () => {
    await store?.close();
  });

  describe('익명 온보딩', () => {
    it('닉네임·성별·사람 캐릭터 사진으로 시작한다 (동물 캐릭터는 고르지 않는다)', async () => {
      const { user } = await signUp(app, '사진고른수달', '/profiles/F12.webp');
      // 설문 실험 그룹은 가입할 때 정하지 않으므로 응답에도 없다 (매칭마다 행동으로 정해진다)
      expect(Object.keys(user).sort()).toEqual(['animal', 'gender', 'id', 'nickname', 'photo']);
      expect(user).toMatchObject({ photo: '/profiles/F12.webp', animal: null, gender: 'female' });
      // 다시 로그인해도 같은 사진이다
      const me = await login(app, '사진고른수달', '123456').expect(200);
      expect(me.body.user.photo).toBe('/profiles/F12.webp');
    });

    it('사진은 고른 성별의 M01~M30·F01~F30 중에서만 받는다', async () => {
      const send = (nickname: string, photo: unknown, gender: string) =>
        request(app).post('/api/users').send({ nickname, photo, password: '123456', gender });
      for (const [photo, gender] of [
        [undefined, 'male'], // 빠짐
        ['/profiles/F01.webp', 'male'], // 다른 성별의 사진
        ['/profiles/M01.webp', 'female'],
        ['/profiles/M31.webp', 'male'], // 없는 번호
        ['https://example.com/M01.webp', 'male'], // 바깥 주소
      ] as const) {
        const res = await send('사진오류', photo, gender).expect(422);
        expect(res.body.error.code).toBe('invalid_photo');
      }
      // 예전처럼 동물 캐릭터만 보내면 사진을 고르라고 안내한다
      const animalOnly = await request(app).post('/api/users').send({ nickname: '동물만', animal: 'cat', password: '123456', gender: 'male' }).expect(422);
      expect(animalOnly.body.error.code).toBe('invalid_photo');
      await send('남성사진', '/profiles/M30.webp', 'male').expect(201);
    });

    it('잘못된 입력을 거절한다', async () => {
      await request(app).post('/api/users').send({ nickname: '수', photo: '/profiles/F01.webp', password: '123456', gender: 'female' }).expect(422);
      // 비밀번호: 짧음 / 숫자 외 문자 포함 (성별은 서비스가 먼저 검사하므로 올바른 값을 넣어 비밀번호 검사까지 가게 한다)
      const short = await request(app).post('/api/users').send({ nickname: '짧은비번', photo: '/profiles/M05.webp', password: '123', gender: 'male' }).expect(422);
      expect(short.body.error.code).toBe('invalid_password');
      const letters = await request(app).post('/api/users').send({ nickname: '문자비번', photo: '/profiles/M05.webp', password: 'abc123', gender: 'male' }).expect(422);
      expect(letters.body.error.code).toBe('invalid_password');
      // 성별: 빠짐 / 허용하지 않는 값
      const noGender = await request(app).post('/api/users').send({ nickname: '성별없음', photo: '/profiles/F01.webp', password: '123456' }).expect(422);
      expect(noGender.body.error.code).toBe('invalid_gender');
      await request(app).post('/api/users').send({ nickname: '성별오류', photo: '/profiles/F01.webp', password: '123456', gender: 'x' }).expect(422);
    });

    it('토큰 없이는 내 정보에 접근할 수 없다', async () => {
      await request(app).get('/api/me').expect(401);
      await request(app).get('/api/me').set({ Authorization: 'Bearer forged.token' }).expect(401);
    });

    it('닉네임 중복 가입을 거절한다', async () => {
      await signUp(app, '고유닉네임');
      const res = await request(app).post('/api/users').send({ nickname: '고유닉네임', photo: '/profiles/M05.webp', password: '123456', gender: 'male' }).expect(409);
      expect(res.body.error.code).toBe('nickname_taken');
    });

    it('가상 프로필이 쓰는 닉네임으로 가입해도 같은 안내가 나온다 (DB 오류 원문을 내보내지 않는다)', async () => {
      const res = await request(app).post('/api/users').send({ nickname: '홍길동', photo: '/profiles/M05.webp', password: '123456', gender: 'male' }).expect(409);
      expect(res.body.error).toEqual({ code: 'nickname_taken', message: '이미 사용 중인 닉네임이에요. 다른 별명으로 가입해 주세요.' });
    });
  });

  describe('로그인', () => {
    it('닉네임 + 비밀번호로 로그인하면 같은 사용자의 토큰을 받는다', async () => {
      const { user, password } = await signUp(app, '로그인수달', undefined, '135790');
      const res = await login(app, '로그인수달', password).expect(200);
      expect(res.body.user.id).toBe(user.id);
      expect(res.body.token).toBeTruthy();

      // 로그인 토큰으로 내 정보 접근
      const me = await request(app).get('/api/me').set({ Authorization: `Bearer ${res.body.token}` }).expect(200);
      expect(me.body.user.id).toBe(user.id);
    });

    it('비밀번호가 틀리면 401', async () => {
      await signUp(app, '비밀번호수달', undefined, '111111');
      const res = await login(app, '비밀번호수달', '222222').expect(401);
      expect(res.body.error.code).toBe('invalid_credentials');
    });
  });

  describe('로그인 시도 제한', () => {
    it('같은 닉네임으로 5번 틀리면 맞는 비밀번호도 잠시 막히고, 성공하면 다시 센다', async () => {
      await signUp(app, '잠금수달');
      for (let i = 0; i < 4; i++) await login(app, '잠금수달', '000000').expect(401);
      await login(app, '잠금수달', '123456').expect(200); // 성공하면 초기화
      for (let i = 0; i < 5; i++) await login(app, '잠금수달', '000000').expect(401);
      const locked = await login(app, '잠금수달', '123456').expect(429);
      expect(locked.body.error).toMatchObject({ code: 'too_many_attempts', details: { retryAfterSeconds: expect.any(Number) } });
      // 다른 닉네임에는 영향이 없다
      await signUp(app, '다른수달');
      await login(app, '다른수달', '123456').expect(200);
    });
  });

  describe('비밀번호 바꾸기', () => {
    const change = (auth: object, currentPassword: string, newPassword: string) =>
      request(app).put('/api/me/password').set(auth).send({ currentPassword, newPassword });

    it('지금 비밀번호가 맞으면 바뀌고, 새 비밀번호로만 로그인된다', async () => {
      const { auth } = await signUp(app, '비번수달');
      await change(auth, '123456', '24681357').expect(200);
      await login(app, '비번수달', '123456').expect(401);
      await login(app, '비번수달', '24681357').expect(200);
    });

    it('비밀번호를 바꾸면 다른 기기는 로그아웃되고, 지금 기기는 새 토큰으로 이어진다', async () => {
      const { auth } = await signUp(app, '두기기수달');
      const other = { Authorization: `Bearer ${(await login(app, '두기기수달', '123456').expect(200)).body.token}` };
      const res = await change(auth, '123456', '24681357').expect(200);
      const expired = await request(app).get('/api/me').set(other).expect(401);
      expect(expired.body.error.code).toBe('session_expired');
      await request(app).get('/api/me').set(auth).expect(401);
      await request(app).get('/api/me').set({ Authorization: `Bearer ${res.body.token}` }).expect(200);
    });

    it('지금 비밀번호가 틀리거나, 정책에 안 맞거나, 같은 비밀번호면 거절한다', async () => {
      const { auth } = await signUp(app, '비번곰');
      expect((await change(auth, '999999', '24681357').expect(403)).body.error.code).toBe('wrong_password');
      expect((await change(auth, '123456', '12ab').expect(422)).body.error.code).toBe('invalid_password');
      expect((await change(auth, '123456', '123456').expect(422)).body.error.code).toBe('same_password');
      await login(app, '비번곰', '123456').expect(200);
    });
  });

  describe('가입 질문 · 토키 (순차 온보딩)', () => {
    it('질문은 자유 서술 전용이고, 텍스트 없는 답변은 거절한다', async () => {
      // 질문 DTO에 선택지 관련 필드가 없다
      const meta = await request(app).get('/api/meta').expect(200);
      for (const q of meta.body.questions) {
        expect(q.choices).toBeUndefined();
        expect(q.select).toBeUndefined();
        expect(typeof q.textPlaceholder).toBe('string');
      }

      // 빈 텍스트 → 422, 예전 선택지 필드를 얹어도 무시된다
      const { auth } = await signUp(app, '자유서술수달');
      const empty = await request(app).post('/api/me/onboarding/answer').set(auth).send({ answer: { questionId: 'weekend', text: '' } }).expect(422);
      expect(empty.body.error.code).toBe('invalid_answer');
      const legacy = await request(app)
        .post('/api/me/onboarding/answer')
        .set(auth)
        .send({ answer: { questionId: 'weekend', choiceIds: ['movie'], text: '주말엔 카페에서 책을 읽어요' } });
      // 카드 작성기가 없으면 card_writer_failed(503), 있으면 200 — 어느 쪽이든 검증은 통과해야 한다
      expect([200, 503]).toContain(legacy.status);
    });

    it('정해진 질문을 순서대로 하나씩 받아 다섯 섹션 카드를 완성한다', async () => {
      const { auth, user } = await signUp(app);
      for (const [i, answer] of ANSWERS.entries()) {
        const res = await answerOnboarding(app, auth, answer).expect(200);
        if (i < ANSWERS.length - 1) {
          expect(res.body.step).toBe('question');
          expect(res.body.nextQuestion.id).toBe(ANSWERS[i + 1].questionId);
        } else {
          // 완성된 카드는 본인에게 돌려주지 않는다
          expect(res.body).toEqual({ step: 'done' });
          const p = (await store.getPersona(user.id))!;
          expect(p.hobbies).toEqual(CARD.hobbies);
          expect(p.tone).toBe(CARD.tone);
          expect(p.values).toEqual(CARD.values);
          expect(p.ideal).toContain('전시');
          expect(p.personality.length).toBeGreaterThan(0);
        }
      }
    });

    it('질문 순서를 어기거나 이미 답한 질문은 거절한다', async () => {
      const { auth } = await signUp(app);
      // 순서 위반: 첫 질문(weekend)을 건너뛰고 social로 답함
      const wrongOrder = await answerOnboarding(app, auth, ANSWERS[1]).expect(422);
      expect(wrongOrder.body.error.code).toBe('invalid_answer');
      // 정상 진행 후 중복 답변
      await answerOnboarding(app, auth, ANSWERS[0]).expect(200);
      const dup = await answerOnboarding(app, auth, ANSWERS[0]).expect(422);
      expect(dup.body.error.code).toBe('invalid_answer');
    });

    it('답변이 불명확하면 꼬리 질문이 끼어들고, 답하면 다음 질문으로 진행한다', async () => {
      const followUpApp = createApp(
        new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriterWithFollowUp()),
        new TokenSigner('t'),
      );
      const { auth } = await signUp(followUpApp);
      const first = await answerOnboarding(followUpApp, auth, ANSWERS[0]).expect(200);
      expect(first.body.step).toBe('followUp');
      expect(first.body.followUp).toMatchObject({ questionId: 'weekend_more' });

      // 꼬리 질문에 답하면 다음 정해진 질문(social)이 온다
      const second = await answerOnboarding(followUpApp, auth, { questionId: 'weekend_more', text: '요즘은 소설을 많이 읽어요' }).expect(200);
      expect(second.body.step).toBe('question');
      expect(second.body.nextQuestion.id).toBe('social');

      // 나머지 질문 진행 → 완성
      for (const answer of ANSWERS.slice(1)) {
        const res = await answerOnboarding(followUpApp, auth, answer).expect(200);
        if (answer.questionId === 'ideal') expect(res.body.step).toBe('done');
      }
    });

    it('꼬리 질문은 질문마다 1개씩, 전체 개수 제한 없이 모든 질문에 붙을 수 있다', async () => {
      const followUpApp = createApp(
        new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriterAlwaysFollowUp()),
        new TokenSigner('t'),
      );
      const { auth } = await signUp(followUpApp);
      for (const answer of ANSWERS) {
        const first = await answerOnboarding(followUpApp, auth, answer).expect(200);
        expect(first.body.step).toBe('followUp');
        expect(first.body.followUp.questionId).toBe(`${answer.questionId}_more`);
        // 꼬리 질문에 답하면 또 꼬리 질문을 하지 않고 다음 질문(또는 완료)으로 간다
        const second = await answerOnboarding(followUpApp, auth, { questionId: `${answer.questionId}_more`, text: '조금 더 말해 볼게요' }).expect(200);
        expect(second.body.step).toBe(answer.questionId === 'ideal' ? 'done' : 'question');
      }
    });

    it('꼬리 질문에 답하면 처음 답변도 함께 카드 작성기에 넘어간다 (처음 답변의 내용이 카드에서 빠지지 않게)', async () => {
      const requests: Array<{ system?: string; messages?: Array<{ content: string }> }> = [];
      const followUpApp = createApp(
        new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriterWithFollowUp(requests)),
        new TokenSigner('t'),
      );
      const { auth } = await signUp(followUpApp);
      await answerOnboarding(followUpApp, auth, { questionId: 'weekend', text: '클라이밍이랑… 또 하나 있는데 설명하기 어려워요' }).expect(200);
      await answerOnboarding(followUpApp, auth, { questionId: 'weekend_more', text: '도자기 공방에 다녀요' }).expect(200);

      const [first, second] = requests;
      // 처음 답변 차례에는 앞선 답변이 없다
      expect(first.messages![0].content).not.toContain('## 앞선 답변');
      // 꼬리 질문 답변 차례: 원래 질문·처음 답변 + 꼬리 질문·이번 답변이 모두 들어간다
      const prompt = second.messages![0].content;
      expect(prompt).toContain('## 앞선 질문\n요즘 시간 가는 줄 모르고 하는 게 있어요? 어떤 점이 좋은지도 알려 주세요.');
      expect(prompt).toContain('## 앞선 답변\n클라이밍이랑… 또 하나 있는데 설명하기 어려워요');
      expect(prompt).toContain('## 꼬리 질문 (weekend_more)\n그중 요즘 가장 빠져 있는 건 뭐예요?');
      expect(prompt).toContain('## 사용자의 답변\n도자기 공방에 다녀요');
      expect(second.system).toContain('앞선 답변과 이번 답변을 함께 보고');
      expect(first.system).not.toContain('앞선 답변과 이번 답변을 함께 보고');
    });
  });

  describe('토키 구체화 대화', () => {
    const refine = (auth: Record<string, string>) => request(app).get('/api/me/refine').set(auth);
    const ask = (auth: Record<string, string>) => request(app).post('/api/me/refine/question').set(auth);
    const reply = (auth: Record<string, string>, text: string) => request(app).post('/api/me/refine/answer').set(auth).send({ text });
    /**
     * 토키를 만든 뒤, 백그라운드로 저장되는 상태 메시지 기본값(AI 추천)까지 들어갈 때까지 기다린다.
     * 카드 전체를 전후로 비교하는 테스트가 그사이 바뀐 intro 때문에 가끔 깨지지 않게 한다.
     */
    const onboardSettled = async () => {
      const me = await onboard(app);
      await vi.waitFor(async () => {
        expect((await request(app).get('/api/me/intro').set(me.auth).expect(200)).body.saved).toBe(true);
      }, { timeout: 2000, interval: 10 });
      return me;
    };

    it('카드를 만든 뒤에만 할 수 있다', async () => {
      const { auth } = await signUp(app);
      expect((await refine(auth).expect(409)).body.error.code).toBe('persona_required');
      expect((await ask(auth).expect(409)).body.error.code).toBe('persona_required');
    });

    it('질문을 받고 답하면 새 내용이 카드에 덧붙고, 응답에는 카드가 없다', async () => {
      const { auth, user } = await onboardSettled();
      const before = (await store.getPersona(user.id))!;
      expect((await refine(auth).expect(200)).body).toEqual({ turns: 0, maxTurns: 5, question: null });

      const asked = await ask(auth).expect(200);
      expect(asked.body).toEqual({ turns: 0, maxTurns: 5, question: { text: REFINE_QUESTION.text } });
      // 답하지 않은 질문이 있으면 같은 질문을 다시 준다
      expect((await ask(auth).expect(200)).body).toEqual(asked.body);

      const answered = await reply(auth, '등산 요즘 주말마다 가요').expect(200);
      expect(answered.body).toEqual({ turns: 1, maxTurns: 5, question: null });

      const after = (await store.getPersona(user.id))!;
      // 기존 취미는 그대로 앞에 남고, 새 취미가 뒤에 붙는다. 다른 섹션은 바뀌지 않는다
      expect(after.hobbies).toEqual([...before.hobbies, '등산 요즘 주말마다 가요']);
      expect({ ...after, hobbies: before.hobbies }).toEqual(before);
    });

    it('5번까지만 할 수 있다', async () => {
      const { auth, user } = await onboard(app);
      for (const hobby of ['등산', '요리', '러닝', '보드게임', '여행']) {
        await ask(auth).expect(200);
        await reply(auth, `${hobby} 좋아해요`).expect(200);
      }
      expect((await refine(auth).expect(200)).body).toEqual({ turns: 5, maxTurns: 5, question: null });
      expect((await ask(auth).expect(409)).body.error.code).toBe('refine_limit');
      // 다섯 번의 답변이 모두 기존 취미 뒤에 붙는다 (취미 한도 480자 안)
      const hobbies = (await store.getPersona(user.id))!.hobbies;
      expect(hobbies).toEqual([...CARD.hobbies, '등산 좋아해요', '요리 좋아해요', '러닝 좋아해요', '보드게임 좋아해요', '여행 좋아해요']);
      expect(hobbies.join('').length).toBeLessThanOrEqual(480);
    });

    it('질문 없이 답하거나 빈 답변은 거절하고 카드도 그대로다', async () => {
      const { auth, user } = await onboardSettled();
      expect((await reply(auth, '등산 좋아해요').expect(409)).body.error.code).toBe('refine_no_question');
      await ask(auth).expect(200);
      const before = await store.getPersona(user.id);
      expect((await reply(auth, '   ').expect(422)).body.error.code).toBe('invalid_answer');
      expect(await store.getPersona(user.id)).toEqual(before);
      // 거절된 뒤에도 같은 질문에 다시 답할 수 있다
      expect((await refine(auth).expect(200)).body).toMatchObject({ turns: 0, question: { text: REFINE_QUESTION.text } });
    });

    it('내 카드는 내 정보에 담기지 않는다', async () => {
      const { auth } = await onboard(app);
      const me = await request(app).get('/api/me').set(auth).expect(200);
      expect(Object.keys(me.body).sort()).toEqual(['hasOpener', 'hasPersona', 'user']);
      expect(me.body.hasPersona).toBe(true);
    });
  });

  describe('상태 메시지 (한 줄 소개)', () => {
    const getIntro = (auth: object) => request(app).get('/api/me/intro').set(auth);
    const putIntro = (auth: object, text: string) => request(app).put('/api/me/intro').set(auth).send({ text });
    /** b가 받은 추천 목록에서 a의 프로필 카드에 보이는 상태 메시지 */
    const introSeenBy = async (viewer: object, targetId: string, on = app) => {
      const list = await request(on).get('/api/recommendations').set(viewer).expect(200);
      return list.body.items.find((r: { profile: { id: string } }) => r.profile.id === targetId)?.profile.intro as string | undefined;
    };

    it('토키를 만들면 AI가 추천한 첫 문장이 기본값으로 들어가 다른 사람에게 보인다', async () => {
      const a = await onboard(app, '소개하는 수달');
      const b = await onboard(app, '구경하는 여우', 'female');
      await vi.waitFor(async () => {
        expect((await getIntro(a.auth).expect(200)).body).toEqual({ intro: INTRO_SUGGESTIONS[0], saved: true });
      }, { timeout: 2000, interval: 20 });
      expect(await introSeenBy(b.auth, a.user.id)).toBe(INTRO_SUGGESTIONS[0]);
    });

    it('AI 추천을 못 만들면 취미 문장이 보이고, 추천 요청은 503이며 직접 쓰기는 된다', async () => {
      const writer = makeCardWriter();
      writer.suggestIntros = () => Promise.reject(new Error('AI down'));
      const service = new BFiveService(store, new MockPersonaEngine(), writer, { mockReplyDelayMs: 0 });
      const failing = createApp(service, new TokenSigner('test-secret'));
      const a = await onboard(failing, '소개하는 수달');
      const b = await onboard(failing, '구경하는 여우', 'female');
      await service.backgroundIdle();
      // 저장된 상태 메시지가 없으면 카드의 첫 번째 취미 문장이 대신 보인다
      expect((await request(failing).get('/api/me/intro').set(a.auth).expect(200)).body).toEqual({ intro: CARD.hobbies[0], saved: false });
      expect(await introSeenBy(b.auth, a.user.id, failing)).toBe(CARD.hobbies[0]);
      const res = await request(failing).post('/api/me/intro/suggestions').set(a.auth).expect(503);
      expect(res.body.error.code).toBe('intro_suggest_unavailable');
      await request(failing).put('/api/me/intro').set(a.auth).send({ text: '직접 쓴 상태 메시지예요' }).expect(200);
      expect(await introSeenBy(b.auth, a.user.id, failing)).toBe('직접 쓴 상태 메시지예요');
    });

    it('AI 추천 후보를 받고, 직접 고쳐 저장하면 한 줄로 정리돼 다른 사람에게 보인다', async () => {
      const a = await onboard(app, '소개하는 수달');
      const b = await onboard(app, '구경하는 여우', 'female');
      const { body } = await request(app).post('/api/me/intro/suggestions').set(a.auth).expect(200);
      expect(body).toEqual({ suggestions: INTRO_SUGGESTIONS });
      // 후보는 저장하지 않는다 (고른 뒤 PUT으로 저장)
      const saved = (await putIntro(a.auth, `  ${INTRO_SUGGESTIONS[1]}\n  주말엔   산책해요 `).expect(200)).body;
      expect(saved).toEqual({ intro: `${INTRO_SUGGESTIONS[1]} 주말엔 산책해요` });
      expect(await introSeenBy(b.auth, a.user.id)).toBe(saved.intro);
      // AI 기본값이 늦게 도착해도 직접 쓴 글을 덮어쓰지 않는다
      expect(await store.setIntro(a.user.id, '늦게 온 AI 기본값', { onlyIfEmpty: true })).toBe(false);
      expect((await getIntro(a.auth).expect(200)).body).toEqual({ intro: saved.intro, saved: true });
    });

    it('1~60자, 단정 표현 금지, 토키를 만든 뒤에만', async () => {
      const fresh = await signUp(app, '아직인 수달');
      await putIntro(fresh.auth, '안녕하세요').expect(409);
      await request(app).post('/api/me/intro/suggestions').set(fresh.auth).expect(409);
      await getIntro(fresh.auth).expect(409);
      const a = await onboard(app, '소개하는 수달');
      for (const bad of ['', '   ', '가'.repeat(61), '당신은 외향형입니다']) {
        const res = await putIntro(a.auth, bad).expect(422);
        expect(res.body.error.code).toBe('invalid_intro');
      }
      await putIntro(a.auth, '가'.repeat(60)).expect(200);
    });
  });

  describe('토키 첫마디', () => {
    const setOpener = (auth: object, text: string) => request(app).put('/api/me/opener').set(auth).send({ text });

    it('카드를 만든 뒤에 1~80자로 쓴다', async () => {
      const fresh = await signUp(app, '아직인 수달');
      expect((await setOpener(fresh.auth, '안녕하세요').expect(409)).body.error.code).toBe('persona_required');
      const { auth } = await onboard(app);
      expect((await request(app).get('/api/me').set(auth)).body.hasOpener).toBe(false);
      expect((await setOpener(auth, '   ').expect(422)).body.error.code).toBe('invalid_opener');
      expect((await setOpener(auth, '가'.repeat(81)).expect(422)).body.error.code).toBe('invalid_opener');
      expect((await setOpener(auth, '  안녕하세요! 요즘 어떤 영화 보세요?  ').expect(200)).body).toEqual({ hasOpener: true });
      expect((await request(app).get('/api/me').set(auth)).body.hasOpener).toBe(true);
    });

    it('상대가 Yes를 누르면 내 토키가 내가 쓴 첫마디로 대화를 시작한다 (횟수에 들어가지 않는다)', async () => {
      const owner = await onboard(app, '첫마디 쓴 곰', 'female');
      await setOpener(owner.auth, '안녕하세요! 요즘 어떤 영화 보세요?').expect(200);
      const me = await onboard(app, '말 거는 수달');
      const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: owner.user.id, liked: true }).expect(201);
      expect(body.room.personaTurns).toBe(0);
      const room = await request(app).get(`/api/rooms/${body.room.id}`).set(me.auth).expect(200);
      expect(room.body.messages.map((m: { sender: string }) => m.sender)).toEqual(['system', 'persona']);
      expect(room.body.messages[1]).toMatchObject({ sender: 'persona', phase: 'persona', text: '안녕하세요! 요즘 어떤 영화 보세요?' });
      // 여덟 번은 그대로 쓸 수 있다
      for (let i = 0; i < 8; i++) await request(app).post(`/api/rooms/${body.room.id}/messages`).set(me.auth).send({ text: `한마디 ${i}` }).expect(201);
    });

    it('첫마디를 아직 쓰지 않은 사람은 기본 인사, 가상 프로필은 시드의 첫마디로 시작한다', async () => {
      const owner = await onboard(app, '안 쓴 곰', 'female');
      const me = await onboard(app, '말 거는 수달');
      const first = async (targetId: string) => {
        const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId, liked: true }).expect(201);
        const room = await request(app).get(`/api/rooms/${body.room.id}`).set(me.auth).expect(200);
        return room.body.messages.find((m: { sender: string }) => m.sender === 'persona').text as string;
      };
      expect(await first(owner.user.id)).toBe('안녕하세요! 만나서 반가워요 🙂');
      expect(await first(YOUNGHEE)).toMatch('요즘 자주 듣는 노래'); // 여성 가상 프로필은 모두 홍계월의 첫마디
    });
  });

  describe('위험·욕설 표현 플래그 (저장소)', () => {
    it('플래그를 기록하면 토키에 표시된다', async () => {
      const me = await onboard(app);
      const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true });
      const sent = await request(app).post(`/api/rooms/${body.room.id}/messages`).set(me.auth).send({ text: '안녕하세요' }).expect(201);
      expect((await store.getPersona(me.user.id))?.flagCount).toBe(0);
      await store.addModerationFlag({ userId: me.user.id, roomId: body.room.id, messageId: sent.body.messages[0].id, source: 'message', categories: ['harassment'] });
      await store.addModerationFlag({ userId: me.user.id, source: 'opener', categories: ['hate', 'violence'] });
      expect((await store.getPersona(me.user.id))?.flagCount).toBe(2);
    });
  });

  describe('추천 · 스와이프', () => {
    it('일치도 순, 참고용 문구 포함. 상대 카드 문장은 담지 않는다', async () => {
      const { auth } = await onboard(app);
      const { body } = await request(app).get('/api/recommendations').set(auth).expect(200);
      expect(body.items[0].profile.id).toBe(YOUNGHEE);
      expect(body.items[0].scoreNote).toMatch('참고용');
      for (let i = 1; i < body.items.length; i++) expect(body.items[i - 1].score).toBeGreaterThanOrEqual(body.items[i].score);
      // 카드는 아무에게도 보여 주지 않는다: 추천 응답에는 프로필·점수·참고용 문구만 있다
      for (const item of body.items) expect(Object.keys(item).sort()).toEqual(['profile', 'score', 'scoreNote']);
    });

    it('추천·대화방에 상대의 사람 캐릭터 사진 경로가 담긴다 (가상 프로필은 모두 사진이 있다)', async () => {
      const { auth } = await onboard(app);
      const items = (await request(app).get('/api/recommendations').set(auth)).body.items as { profile: { id: string; photo: string | null } }[];
      const younghee = items.find((x) => x.profile.id === YOUNGHEE);
      expect(younghee?.profile.photo).toBe('/profiles/F01.webp');
      for (const item of items) expect(item.profile.photo).toMatch(/^\/profiles\/[MF]\d\d\.webp$/);
      const { body } = await request(app).post('/api/swipes').set(auth).send({ targetId: YOUNGHEE, liked: true }).expect(201);
      expect(body.room.partner.photo).toBe('/profiles/F01.webp');
    });

    it('가입한 사람이 고른 사진이 상대의 추천에 그대로 보인다', async () => {
      const me = await onboard(app, '사진남성', 'male');
      await request(app).put('/api/me/opener').set(me.auth).send({ opener: '안녕하세요!' });
      const other = await onboard(app, '사진여성', 'female');
      const items = (await request(app).get('/api/recommendations').set(other.auth)).body.items as { profile: { id: string; photo: string | null; animal: string | null } }[];
      expect(items.find((x) => x.profile.id === me.user.id)?.profile).toMatchObject({ photo: '/profiles/M01.webp', animal: null });
    });

    it('남성에게는 여성, 여성에게는 남성만 추천한다', async () => {
      const male = await onboard(app, '남성수달', 'male');
      const forMale = (await request(app).get('/api/recommendations').set(male.auth)).body.items;
      expect(forMale.length).toBeGreaterThan(0);
      expect(forMale.map((x: { profile: { id: string } }) => x.profile.id)).toContain(YOUNGHEE);
      expect(forMale.map((x: { profile: { id: string } }) => x.profile.id)).not.toContain(HONG);

      const female = await onboard(app, '여성수달', 'female');
      const forFemale = (await request(app).get('/api/recommendations').set(female.auth)).body.items;
      expect(forFemale.map((x: { profile: { id: string } }) => x.profile.id)).toContain(HONG);
      expect(forFemale.map((x: { profile: { id: string } }) => x.profile.id)).not.toContain(YOUNGHEE);
      // 실제 가입자끼리도 같은 규칙: 여성에게는 남성 가입자가 추천된다
      expect(forFemale.map((x: { profile: { id: string } }) => x.profile.id)).toContain(male.user.id);
    });

    it('No는 목록에서 빠지고, 다시 보기로 되돌린다. Yes는 토키 대화방을 연다', async () => {
      const { auth } = await onboard(app);
      await request(app).post('/api/swipes').set(auth).send({ targetId: YOUNGHEE, liked: false }).expect(201);
      let ids = (await request(app).get('/api/recommendations').set(auth)).body.items.map((x: { profile: { id: string } }) => x.profile.id);
      expect(ids).not.toContain(YOUNGHEE);
      await request(app).delete('/api/swipes/passed').set(auth).expect(204);
      ids = (await request(app).get('/api/recommendations').set(auth)).body.items.map((x: { profile: { id: string } }) => x.profile.id);
      expect(ids).toContain(YOUNGHEE);

      const { body } = await request(app).post('/api/swipes').set(auth).send({ targetId: HONG, liked: true }).expect(201);
      expect(body.room).toMatchObject({ mode: 'persona', personaTurns: 0, maxPersonaTurns: 8, role: 'initiator' });
      expect(body.room.partner).toMatchObject({ id: HONG, nickname: '홍길동' });
    });
  });

  describe('채팅: 토키 모의 대화 → 같은 방에서 실제 대화', () => {
    async function openRoom() {
      const me = await onboard(app);
      const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true });
      return { me, roomId: body.room.id as string };
    }
    const send = (auth: object, roomId: string, text: string, extra: object = {}) =>
      request(app).post(`/api/rooms/${roomId}/messages`).set(auth).send({ text, ...extra });

    it('상대 AI 토키에게는 한 번에 100자까지 보낼 수 있다 (막힌 메시지는 횟수에 들어가지 않는다)', async () => {
      const { me, roomId } = await openRoom();
      const tooLong = await send(me.auth, roomId, '가'.repeat(101)).expect(422);
      expect(tooLong.body.error.message).toContain('100자');
      const ok = await send(me.auth, roomId, '가'.repeat(100)).expect(201);
      expect(ok.body.room.personaTurns).toBe(1);
    });

    it('토키와 최대 8회, 이후에는 막힌다', async () => {
      const { me, roomId } = await openRoom();
      for (let i = 0; i < 8; i++) {
        const res = await send(me.auth, roomId, `안녕하세요 ${i}`).expect(201);
        expect(res.body.messages.map((m: { sender: string }) => m.sender)).toEqual(
          i === 7 ? ['me', 'persona', 'system'] : ['me', 'persona'],
        );
        expect(res.body.room.personaTurns).toBe(i + 1);
      }
      const res = await send(me.auth, roomId, '아홉 번째').expect(409);
      expect(res.body.error.code).toBe('persona_turn_limit');
    });

    it('개인정보·상담성 질문을 막거나 안내를 끼워 넣지 않는다 (정규식 필터 없음)', async () => {
      const { me, roomId } = await openRoom();
      for (const text of ['2024-01-15에 만났어요', '요즘 일이 힘들어요', '우리 잘될 확률은 어느 정도야?', '극단적으로 매운 걸 좋아해요']) {
        const res = await send(me.auth, roomId, text).expect(201);
        expect(res.body.messages.map((m: { sender: string }) => m.sender)).toEqual(['me', 'persona']);
      }
      await request(app).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
      const real = await send(me.auth, roomId, '2024-01-15에 봐요').expect(201);
      expect(real.body.messages.map((m: { sender: string }) => m.sender)).toEqual(['me']);
    });

    it('공개 규칙: 요청 전 상대는 방도 메시지도 볼 수 없고, 요청받은 뒤에는 대화를 보고 수락한다', async () => {
      const me = await onboard(app, '산책하는 수달');
      const other = await onboard(app, '책 읽는 곰');
      const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: other.user.id, liked: true }).expect(201);
      const roomId = body.room.id;
      await send(me.auth, roomId, '요즘 어떤 영화 보세요?').expect(201);
      await send(me.auth, roomId, '주말엔 카페 가요').expect(201);

      // 상대(토키 주인)는 방 목록에도, 방 조회에도 나오지 않는다
      expect((await request(app).get('/api/rooms').set(other.auth)).body.items).toEqual([]);
      await request(app).get(`/api/rooms/${roomId}`).set(other.auth).expect(404);
      await send(other.auth, roomId, '끼어들기').expect(404);

      // '대화하기' = 요청. 상대 목록에 요청이 나타나고, 그동안의 토키 대화를 볼 수 있다 (나만 보는 안내는 빼고)
      const sw = await request(app).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
      expect(sw.body.room).toMatchObject({ id: roomId, mode: 'persona' });
      expect(sw.body.room.realRequestedAt).toEqual(expect.any(Number));
      expect(sw.body.safetyTips.length).toBeGreaterThan(3);
      const pending = await request(app).get('/api/rooms').set(other.auth).expect(200);
      expect(pending.body.items).toMatchObject([{ id: roomId, role: 'partner', mode: 'persona' }]);
      const peek = await request(app).get(`/api/rooms/${roomId}`).set(other.auth).expect(200);
      expect(peek.body.room).toMatchObject({ role: 'partner', mode: 'persona' });
      // 그 뒤에는 요청을 받은 사람에게만 보이는 안내와, 요청한 사람의 AI 토키가 건네는 첫마디가 온다
      expect(peek.body.messages.map((m: { sender: string }) => m.sender)).toEqual(['persona', 'partner', 'persona', 'partner', 'persona', 'system', 'persona']);
      expect(peek.body.messages[1].text).toBe('요즘 어떤 영화 보세요?');
      // 요청한 사람만 보던 안내는 여전히 보이지 않고, 내게만 띄운 안내는 하나뿐이다
      expect(peek.body.messages.filter((m: { ownerOnly: boolean }) => m.ownerOnly).map((m: { text: string }) => m.text)).toEqual([
        expect.stringContaining('요청한 상대의 AI 토키와 이야기해 볼 수 있어요'),
      ]);
      expect(pending.body.items[0].lastMessage).toMatchObject({ sender: 'persona' });
      // 요청 중에도 initiator는 토키와 계속 대화할 수 있고, 그 대화도 상대에게 보인다
      await send(me.auth, roomId, '요청 보낸 뒤 한마디').expect(201);
      const again = await request(app).get(`/api/rooms/${roomId}`).set(other.auth).expect(200);
      expect(again.body.messages.map((m: { text: string }) => m.text)).toContain('요청 보낸 뒤 한마디');

      const acc = await request(app).post(`/api/rooms/${roomId}/accept`).set(other.auth).expect(200);
      expect(acc.body.room).toMatchObject({ id: roomId, mode: 'real', role: 'partner' });
      expect(acc.body.safetyTips.length).toBeGreaterThan(3);

      const seen = await request(app).get(`/api/rooms/${roomId}`).set(other.auth).expect(200);
      expect(seen.body.room).toMatchObject({ id: roomId, role: 'partner', mode: 'real' });
      const texts = seen.body.messages.map((m: { text: string }) => m.text);
      expect(texts).toContain('요즘 어떤 영화 보세요?');
      expect(texts).toContain('주말엔 카페 가요');
      expect(seen.body.messages.filter((m: { ownerOnly: boolean }) => m.ownerOnly)).toHaveLength(1);
      expect(seen.body.messages.at(-1).kind).toBe('transition');
      // 상대 입장에서 내가 보낸 말은 partner, 토키 답은 persona
      expect(seen.body.messages.find((m: { text: string }) => m.text === '주말엔 카페 가요').sender).toBe('partner');

      await send(other.auth, roomId, '안녕하세요!').expect(201);
      const mine = await request(app).get(`/api/rooms/${roomId}`).set(me.auth).expect(200);
      expect(mine.body.messages.at(-1)).toMatchObject({ sender: 'partner', text: '안녕하세요!', phase: 'real' });
    });

    describe('요청을 받은 사람도 요청한 사람의 AI 토키와 대화한다', () => {
      type Msg = { sender: string; personaOf?: string; text: string; ownerOnly: boolean; phase: string };
      /** 요청한 사람이 써 둔 토키 첫마디 */
      const OPENER = '산책 좋아하세요? 저는 한강을 자주 걸어요';
      async function requested(turnsBefore = 1) {
        const me = await onboard(app, '산책하는 수달');
        const other = await onboard(app, '책 읽는 곰');
        await request(app).put('/api/me/opener').set(me.auth).send({ text: OPENER }).expect(200);
        const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: other.user.id, liked: true }).expect(201);
        const roomId = body.room.id as string;
        for (let i = 0; i < turnsBefore; i++) await send(me.auth, roomId, `요청 전 한마디 ${i}`).expect(201);
        await request(app).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
        return { me, other, roomId };
      }
      const view = async (auth: object, roomId: string) => (await request(app).get(`/api/rooms/${roomId}`).set(auth).expect(200)).body as { room: Record<string, unknown>; messages: Msg[] };

      it('요청하면 요청한 사람의 토키가 그 사람의 첫마디로 먼저 말을 걸고, 받은 사람은 그 토키와 대화한다', async () => {
        const { me, other, roomId } = await requested();
        const before = await view(other.auth, roomId);
        // 요청한 사람의 토키(personaOf: partner)가 요청한 사람이 써 둔 첫마디로 말을 건다. 앞의 토키 대화는 내 토키(personaOf: me)가 한 말
        expect(before.messages.at(-1)).toMatchObject({ sender: 'persona', personaOf: 'partner', text: OPENER, phase: 'persona' });
        expect(before.messages[0]).toMatchObject({ sender: 'persona', personaOf: 'me' });
        expect(before.room).toMatchObject({ mode: 'persona', personaTurns: 1, partnerPersonaTurns: 0, maxPersonaTurns: 8 });

        const sent = await send(other.auth, roomId, '저도 산책 좋아해요').expect(201);
        expect(sent.body.messages.map((m: Msg) => [m.sender, m.personaOf, m.phase])).toEqual([
          ['me', undefined, 'persona'],
          ['persona', 'partner', 'persona'],
        ]);
        // 횟수는 따로 센다: 요청한 사람의 횟수는 그대로
        expect(sent.body.room).toMatchObject({ mode: 'persona', personaTurns: 1, partnerPersonaTurns: 1 });

        // 다시 눌러도 안내와 첫마디가 또 들어가지 않는다
        await request(app).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
        const after = await view(other.auth, roomId);
        expect(after.messages.filter((m) => m.text === OPENER && m.personaOf === 'partner')).toHaveLength(1);
        expect(after.messages.filter((m) => m.ownerOnly)).toHaveLength(1);
      });

      it('받은 사람의 토키 대화는 수락하기 전까지 요청한 사람에게 보이지 않고, 수락하면 둘 다 볼 수 있다', async () => {
        const { me, other, roomId } = await requested();
        await send(other.auth, roomId, '저도 산책 좋아해요').expect(201);

        const hidden = await view(me.auth, roomId);
        expect(hidden.messages.map((m) => m.text)).not.toContain('저도 산책 좋아해요');
        // 요청한 사람에게는 자기 토키가 한 말도, 상대가 몇 번 말했는지도 보이지 않는다
        expect(hidden.messages.some((m) => m.personaOf === 'me')).toBe(false);
        expect(hidden.room).toMatchObject({ personaTurns: 1, partnerPersonaTurns: 0 });
        const list = await request(app).get('/api/rooms').set(me.auth).expect(200);
        expect(list.body.items[0]).toMatchObject({ partnerPersonaTurns: 0 });
        expect(list.body.items[0].lastMessage.personaOf).toBe('partner');
        // 받은 사람에게만 띄운 안내는 요청한 사람에게 보이지 않는다
        expect(hidden.messages.some((m) => m.text.includes('요청한 상대의 AI 토키'))).toBe(false);

        // 요청한 사람은 수락을 기다리며 상대의 토키와 계속 대화할 수 있고, 두 대화는 섞이지 않는다
        const mine = await send(me.auth, roomId, '기다리는 동안 한마디').expect(201);
        expect(mine.body.messages.map((m: Msg) => [m.sender, m.personaOf])).toEqual([['me', undefined], ['persona', 'partner']]);
        expect(mine.body.room).toMatchObject({ personaTurns: 2, partnerPersonaTurns: 0 });

        await request(app).post(`/api/rooms/${roomId}/accept`).set(other.auth).expect(200);
        const shown = await view(me.auth, roomId);
        expect(shown.room).toMatchObject({ mode: 'real', personaTurns: 2, partnerPersonaTurns: 1 });
        // 수락한 뒤에는 상대가 내 토키와 나눈 대화가 보인다: 상대의 말은 partner, 내 토키의 답은 personaOf: me
        expect(shown.messages.find((m) => m.text === '저도 산책 좋아해요')).toMatchObject({ sender: 'partner', phase: 'persona' });
        expect(shown.messages.filter((m) => m.personaOf === 'me').map((m) => m.text)).toContain(OPENER);
        // 받은 사람에게만 띄운 안내는 수락한 뒤에도 요청한 사람에게 보이지 않는다
        expect(shown.messages.some((m) => m.text.includes('요청한 상대의 AI 토키'))).toBe(false);
      });

      it('받은 사람도 최대 8회, 한 번에 100자까지 (요청한 사람의 횟수와 따로 센다)', async () => {
        const { me, other, roomId } = await requested(8);
        const tooLong = await send(other.auth, roomId, '가'.repeat(101)).expect(422);
        expect(tooLong.body.error.message).toContain('100자');
        for (let i = 0; i < 8; i++) {
          const res = await send(other.auth, roomId, `안녕하세요 ${i}`).expect(201);
          expect(res.body.messages.map((m: Msg) => m.sender)).toEqual(i === 7 ? ['me', 'persona', 'system'] : ['me', 'persona']);
          expect(res.body.room).toMatchObject({ personaTurns: 8, partnerPersonaTurns: i + 1 });
          if (i === 7) expect(res.body.messages[2]).toMatchObject({ ownerOnly: true, text: expect.stringContaining('수락하면 실제 상대와 이어가고') });
        }
        const over = await send(other.auth, roomId, '아홉 번째').expect(409);
        expect(over.body.error.code).toBe('persona_turn_limit');
        expect(over.body.error.message).toContain('수락하면');
        // 요청한 사람도 이미 8회를 다 썼다
        expect((await send(me.auth, roomId, '아홉 번째').expect(409)).body.error.code).toBe('persona_turn_limit');
        // 다 쓴 뒤에도 수락할 수 있다
        await request(app).post(`/api/rooms/${roomId}/accept`).set(other.auth).expect(200);
      });

      it('토키에게는 그 대화의 기록만 넘긴다 (두 사람의 토키 대화가 섞이지 않는다)', async () => {
        const seen: PersonaReplyInput[] = [];
        const engine: PersonaEngine = {
          name: 'spy',
          async reply(input) {
            seen.push(input);
            return '그렇군요!';
          },
        };
        const spyApp = createApp(new BFiveService(store, engine, makeCardWriter(), { mockReplyDelayMs: 0 }), new TokenSigner('test-secret'));
        const me = await onboard(spyApp, '산책하는 수달');
        const other = await onboard(spyApp, '책 읽는 곰');
        await request(spyApp).put('/api/me/opener').set(me.auth).send({ text: OPENER }).expect(200);
        const { body } = await request(spyApp).post('/api/swipes').set(me.auth).send({ targetId: other.user.id, liked: true }).expect(201);
        const roomId = body.room.id as string;
        const say = (auth: object, text: string) => request(spyApp).post(`/api/rooms/${roomId}/messages`).set(auth).send({ text }).expect(201);
        await say(me.auth, '요청한 사람의 말');
        await request(spyApp).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
        await say(other.auth, '받은 사람의 첫 말');
        await say(me.auth, '요청한 사람의 둘째 말');
        await say(other.auth, '받은 사람의 둘째 말');

        const [first, second, mine, last] = seen;
        expect(first).toMatchObject({ requested: false, turn: 0 });
        // 받은 사람의 대화: 요청한 사람의 토키(카드)가 답하고, 요청한 사람의 첫마디로 시작한 기록만 본다
        expect(second).toMatchObject({ requested: true, turn: 0, userText: '받은 사람의 첫 말' });
        expect(second.profile.nickname).toBe('산책하는 수달');
        expect(second.history).toEqual([{ from: 'persona', text: OPENER }]);
        expect(last).toMatchObject({ requested: true, turn: 1 });
        expect(last.history.map((t) => t.text)).toEqual([OPENER, '받은 사람의 첫 말', '그렇군요!']);
        // 요청한 사람의 대화에는 받은 사람의 말이 들어가지 않는다
        expect(mine).toMatchObject({ requested: false, turn: 1 });
        expect(mine.profile.nickname).toBe('책 읽는 곰');
        expect(mine.history.map((t) => t.text)).not.toContain('받은 사람의 첫 말');
      });

      it('설문 실험 그룹은 두 사람이 따로다: 받은 사람이 토키와 대화해도 요청한 사람은 A, 받은 사람은 B', async () => {
        const { other, roomId } = await requested(0);
        expect(await store.getRoom(roomId)).toMatchObject({ studyGroup: 'A', partnerStudyGroup: null });
        await send(other.auth, roomId, '저도 산책 좋아해요').expect(201);
        const room = (await store.getRoom(roomId))!;
        expect(room).toMatchObject({ studyGroup: 'A', partnerStudyGroup: 'B', personaTurns: 0, partnerPersonaTurns: 1 });
        await request(app).post(`/api/rooms/${roomId}/accept`).set(other.auth).expect(200);
        expect(await store.getRoom(roomId)).toMatchObject({ studyGroup: 'A', partnerStudyGroup: 'B' });
      });

      it('가상 프로필에게 보낸 요청에는 안내도 첫마디도 넣지 않는다', async () => {
        const { me, roomId } = await openRoom();
        const sw = await request(app).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
        expect(sw.body.messages.some((m: Msg) => m.personaOf === 'me')).toBe(false);
        expect((await store.personaHistory(roomId, 'partner'))).toEqual([]);
      });
    });

    it('요청 규칙: initiator만 요청, partner만 수락·거절, 요청 없이는 수락 불가', async () => {
      const me = await onboard(app, '산책하는 수달');
      const other = await onboard(app, '책 읽는 곰');
      const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: other.user.id, liked: true }).expect(201);
      const roomId = body.room.id;
      // 요청 전에는 partner에게 방이 없는 것과 같다
      await request(app).post(`/api/rooms/${roomId}/accept`).set(other.auth).expect(404);
      await request(app).post(`/api/rooms/${roomId}/accept`).set(me.auth).expect(403);
      await request(app).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
      // 다시 눌러도 같은 요청
      await request(app).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
      await request(app).post(`/api/rooms/${roomId}/switch`).set(other.auth).expect(403);
      await request(app).post(`/api/rooms/${roomId}/decline`).set(me.auth).expect(403);
    });

    it('거절하면 방이 닫히고, 요청한 쪽에는 나간 방처럼 보인다', async () => {
      const me = await onboard(app, '산책하는 수달');
      const other = await onboard(app, '책 읽는 곰');
      const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: other.user.id, liked: true }).expect(201);
      const roomId = body.room.id;
      await request(app).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
      await request(app).post(`/api/rooms/${roomId}/decline`).set(other.auth).expect(204);
      for (const who of [me, other]) {
        await request(app).get(`/api/rooms/${roomId}`).set(who.auth).expect(410);
        expect((await request(app).get('/api/rooms').set(who.auth)).body.items).toEqual([]);
      }
    });

    it('가상 프로필 상대는 실제 대화에서 데모 응답을 보낸다', async () => {
      const { me, roomId } = await openRoom();
      const sw = await request(app).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
      expect(sw.body.messages.at(-1)).toMatchObject({ sender: 'partner', phase: 'real' });
      await send(me.auth, roomId, '반가워요').expect(201);
      const all = (await request(app).get(`/api/rooms/${roomId}`).set(me.auth)).body.messages;
      expect(all.at(-1).sender).toBe('partner');
    });

    it("AI 페르소나의 답장을 기다리는 중에 '대화하기'를 눌러도, 답장이 저장된 뒤에 실제 대화로 넘어간다", async () => {
      // 답장을 늦게 주는 엔진: release를 부를 때까지 답하지 않는다
      let release: ((text: string) => void) | undefined;
      const slow = { name: 'slow', reply: () => new Promise<string>((resolve) => (release = resolve)) };
      const slowApp = createApp(new BFiveService(store, slow, makeCardWriter(), { mockReplyDelayMs: 0 }), new TokenSigner('test-secret'));
      const me = await onboard(slowApp);
      const roomId = (await request(slowApp).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true })).body.room.id as string;

      const sending = request(slowApp).post(`/api/rooms/${roomId}/messages`).set(me.auth).send({ text: '주말엔 뭐 하세요?' }).then((r) => r);
      await vi.waitFor(() => expect(release).toBeDefined());
      const switching = request(slowApp).post(`/api/rooms/${roomId}/switch`).set(me.auth).then((r) => r);
      await new Promise((resolve) => setTimeout(resolve, 50));
      release!('저는 주말에 한강을 걸어요');

      const [sent, sw] = await Promise.all([sending, switching]);
      expect(sent.status).toBe(201);
      expect(sent.body.messages.map((m: { sender: string }) => m.sender)).toEqual(['me', 'persona']);
      expect(sw.status).toBe(200);
      expect(sw.body.room.mode).toBe('real');

      // 내 메시지 → 페르소나 답장 → 전환 알림 순서로 남는다
      const all = (await request(slowApp).get(`/api/rooms/${roomId}`).set(me.auth)).body.messages as { sender: string; text: string; kind?: string; phase: string }[];
      const mine = all.findIndex((m) => m.text === '주말엔 뭐 하세요?');
      expect(all[mine + 1]).toMatchObject({ sender: 'persona', phase: 'persona', text: '저는 주말에 한강을 걸어요' });
      expect(all.findIndex((m) => m.kind === 'transition')).toBeGreaterThan(mine + 1);
    });

    it('가상 프로필의 첫 인사가 나가기 전에 메시지를 보내도 첫 인사는 한 번만 한다', async () => {
      const delayedApp = createApp(new BFiveService(store, new MockPersonaEngine(), makeCardWriter(), { mockReplyDelayMs: 40, mockAcceptDelayMs: 0 }), new TokenSigner('test-secret'));
      const me = await onboard(delayedApp);
      const roomId = (await request(delayedApp).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true })).body.room.id as string;
      // 토키와 먼저 이야기한 방(A)이라 첫 인사에서 토키 이야기를 꺼낸다
      await request(delayedApp).post(`/api/rooms/${roomId}/messages`).set(me.auth).send({ text: '안녕하세요' }).expect(201);
      // 수락은 바로 하고(mockAcceptDelayMs: 0), 첫 인사만 늦게 오게 한다
      await request(delayedApp).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
      // 수락은 타이머로 처리되므로(0ms라도 비동기), 실제 대화로 바뀐 것을 확인한 뒤에 보낸다
      await vi.waitFor(async () => {
        expect((await request(delayedApp).get(`/api/rooms/${roomId}`).set(me.auth)).body.room.mode).toBe('real');
      }, { timeout: 2000, interval: 5 });
      await request(delayedApp).post(`/api/rooms/${roomId}/messages`).set(me.auth).send({ text: '반가워요' }).expect(201);

      await vi.waitFor(async () => {
        const all = (await request(delayedApp).get(`/api/rooms/${roomId}`).set(me.auth)).body.messages as { sender: string; text: string; phase: string }[];
        const replies = all.filter((m) => m.sender === 'partner' && m.phase === 'real').map((m) => m.text);
        expect(replies).toHaveLength(2);
        expect(replies[0]).toContain('제 AI 토키랑 나눈 이야기');
        expect(replies[1]).not.toContain('제 AI 토키랑 나눈 이야기');
      }, { timeout: 2000, interval: 30 });
    });

    it("'대화하기'는 요청만 보내고, 상대(가상 프로필)가 수락한 뒤에야 실제 대화가 시작된다", async () => {
      const consentApp = createApp(new BFiveService(store, new MockPersonaEngine(), makeCardWriter(), { mockReplyDelayMs: 0, mockAcceptDelayMs: 60 }), new TokenSigner('test-secret'));
      const me = await onboard(consentApp);
      const roomId = (await request(consentApp).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true })).body.room.id as string;
      const sw = (await request(consentApp).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200)).body;
      // 수락 전: 아직 토키 대화 상태이고, 요청 시각만 남는다
      expect(sw.room.mode).toBe('persona');
      expect(sw.room.realRequestedAt).toBeTruthy();
      expect(sw.messages.some((m: { kind?: string }) => m.kind === 'transition')).toBe(false);
      // 수락 전에 보낸 말은 실제 상대가 아니라 토키에게 간다
      const sent = (await request(consentApp).post(`/api/rooms/${roomId}/messages`).set(me.auth).send({ text: '아직 수락 전이에요' }).expect(201)).body;
      expect(JSON.stringify(sent)).toContain('"phase":"persona"');
      // 수락 후: 같은 방이 실제 대화로 바뀌고 전환 알림이 붙는다
      await vi.waitFor(async () => {
        const after = (await request(consentApp).get(`/api/rooms/${roomId}`).set(me.auth)).body;
        expect(after.room.mode).toBe('real');
        expect(after.room.id).toBe(roomId);
        expect(after.messages.some((m: { kind?: string }) => m.kind === 'transition')).toBe(true);
      }, { timeout: 2000, interval: 30 });
    });

    it('수락 전에 방을 나가면, 늦게 온 수락이 실제 대화를 시작하지 않는다', async () => {
      const consentApp = createApp(new BFiveService(store, new MockPersonaEngine(), makeCardWriter(), { mockReplyDelayMs: 0, mockAcceptDelayMs: 40 }), new TokenSigner('test-secret'));
      const me = await onboard(consentApp);
      const roomId = (await request(consentApp).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true })).body.room.id as string;
      await request(consentApp).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
      await request(consentApp).post(`/api/rooms/${roomId}/leave`).set(me.auth).expect(204);
      await new Promise((resolve) => setTimeout(resolve, 150));
      const room = await store.getRoom(roomId);
      expect(room?.closedAt).toBeTruthy();
      expect(room?.mode).toBe('persona');
    });

    it('상대 AI 토키에게는 한 번에 100자까지, 실제 대화는 300자까지 보낼 수 있다', async () => {
      const me = await onboard(app);
      const roomId = (await request(app).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true })).body.room.id as string;
      // 토키 대화: 101자는 막고 100자는 보낸다 (막힌 메시지는 모의 대화 횟수에 들어가지 않는다)
      const tooLong = await request(app).post(`/api/rooms/${roomId}/messages`).set(me.auth).send({ text: '가'.repeat(101) }).expect(422);
      expect(tooLong.body.error.message).toContain('100자');
      await request(app).post(`/api/rooms/${roomId}/messages`).set(me.auth).send({ text: '가'.repeat(100) }).expect(201);
      expect((await request(app).get(`/api/rooms/${roomId}`).set(me.auth)).body.room.personaTurns).toBe(1);
      // 실제 대화로 넘어가면 300자까지
      await request(app).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
      await vi.waitFor(async () => {
        expect((await request(app).get(`/api/rooms/${roomId}`).set(me.auth)).body.room.mode).toBe('real');
      }, { timeout: 2000, interval: 30 });
      await request(app).post(`/api/rooms/${roomId}/messages`).set(me.auth).send({ text: '나'.repeat(300) }).expect(201);
      await request(app).post(`/api/rooms/${roomId}/messages`).set(me.auth).send({ text: '나'.repeat(301) }).expect(422);
    });

    it('토키를 만들지 않은 계정은 Yes/No를 보낼 수 없다', async () => {
      const noPersona = await signUp(app, '카드 없는 곰');
      const res = await request(app).post('/api/swipes').set(noPersona.auth).send({ targetId: HONG, liked: true }).expect(409);
      expect(res.body.error.code).toBe('persona_required');
    });

    it('프로필 없는 상대의 방이 하나 있어도 대화방 목록은 열린다', async () => {
      const me = await onboard(app, '산책하는 수달');
      const other = await onboard(app, '책 읽는 곰', 'female');
      const ok = (await request(app).post('/api/swipes').set(other.auth).send({ targetId: me.user.id, liked: true })).body.room;
      await request(app).post(`/api/rooms/${ok.id}/switch`).set(other.auth).expect(200);
      // 예전 데이터처럼 토키 없는 계정이 연 방을 저장소에 직접 만든다
      const noPersona = await signUp(app, '카드 없는 곰');
      const broken = await store.createRoom(noPersona.user.id, me.user.id);
      await store.requestRealChat(broken.id, noPersona.user.id);
      const list = await request(app).get('/api/rooms').set(me.auth).expect(200);
      expect(list.body.items.map((r: { id: string }) => r.id)).toEqual([ok.id]);
    });

    it('방을 나가면 다시 열 수 없고, 추천에 다시 나온다', async () => {
      const { me, roomId } = await openRoom();
      await request(app).post(`/api/rooms/${roomId}/leave`).set(me.auth).expect(204);
      const closed = await request(app).get(`/api/rooms/${roomId}`).set(me.auth).expect(410);
      // 거절당한 사람에게도 같은 문구가 보이므로 '나간'이라고 하지 않는다
      expect(closed.body.error.message).toBe('이 대화방은 닫혔어요.');
      await send(me.auth, roomId, '안녕').expect(410);
      expect((await request(app).get('/api/rooms').set(me.auth)).body.items).toEqual([]);
    });

    it('내 데이터를 모두 지울 수 있다', async () => {
      const { me } = await openRoom();
      await request(app).delete('/api/me').set(me.auth).expect(204);
      await request(app).get('/api/me').set(me.auth).expect(401);
    });
  });

  describe('신고 · 차단', () => {
    const recIds = async (auth: object) =>
      (await request(app).get('/api/recommendations').set(auth)).body.items.map((x: { profile: { id: string } }) => x.profile.id);

    /** 두 실제 사용자가 실제 대화 중인 방 */
    async function realRoom() {
      const me = await onboard(app, '산책하는 수달');
      const other = await onboard(app, '책 읽는 곰');
      const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: other.user.id, liked: true }).expect(201);
      await request(app).post(`/api/rooms/${body.room.id}/switch`).set(me.auth).expect(200);
      await request(app).post(`/api/rooms/${body.room.id}/accept`).set(other.auth).expect(200);
      return { me, other, roomId: body.room.id as string };
    }

    it('차단하면 방이 닫히고, 서로 추천에 나오지 않으며, 다시 이어질 수 없다', async () => {
      const { me, other, roomId } = await realRoom();
      // 토키 주인(partner)도 실제 대화가 시작된 방에서 상대를 차단할 수 있다
      await request(app).post('/api/blocks').set(other.auth).send({ targetId: me.user.id }).expect(204);

      for (const who of [me, other]) {
        await request(app).get(`/api/rooms/${roomId}`).set(who.auth).expect(410);
        expect((await request(app).get('/api/rooms').set(who.auth)).body.items).toEqual([]);
      }
      expect(await recIds(me.auth)).not.toContain(other.user.id);
      expect(await recIds(other.auth)).not.toContain(me.user.id);
      // 차단당한 쪽에는 차단 사실을 알리지 않는다 (없는 프로필처럼 404)
      const sw = await request(app).post('/api/swipes').set(me.auth).send({ targetId: other.user.id, liked: true }).expect(404);
      expect(sw.body.error.code).toBe('not_found');
      // 같은 차단을 다시 해도 괜찮다
      await request(app).post('/api/blocks').set(other.auth).send({ targetId: me.user.id }).expect(204);
    });

    it('가상 프로필도 차단할 수 있고, 자기 자신은 차단할 수 없다', async () => {
      const { me, roomId } = await openRoom();
      await request(app).post('/api/blocks').set(me.auth).send({ targetId: HONG }).expect(204);
      await request(app).get(`/api/rooms/${roomId}`).set(me.auth).expect(410);
      expect(await recIds(me.auth)).not.toContain(HONG);
      await request(app).post('/api/blocks').set(me.auth).send({ targetId: me.user.id }).expect(404);
    });

    it('차단 목록을 보고 풀 수 있다: 다시 추천에 나오지만 닫힌 방은 그대로', async () => {
      const { me, roomId } = await openRoom();
      await request(app).post('/api/blocks').set(me.auth).send({ targetId: HONG }).expect(204);
      const list = await request(app).get('/api/blocks').set(me.auth).expect(200);
      expect(list.body.items).toMatchObject([{ profile: { id: HONG, nickname: '홍길동' }, blockedAt: expect.any(Number) }]);
      expect(Object.keys(list.body.items[0].profile).sort()).toEqual(['animal', 'id', 'intro', 'isMock', 'nickname', 'photo']);

      // 차단 중에는 다시 이어질 수 없다
      await request(app).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true }).expect(404);

      await request(app).delete(`/api/blocks/${HONG}`).set(me.auth).expect(204);
      expect((await request(app).get('/api/blocks').set(me.auth)).body.items).toEqual([]);
      // 닫힌 방은 그대로, 다시 Yes를 누르면 새 방이 열린다
      await request(app).get(`/api/rooms/${roomId}`).set(me.auth).expect(410);
      const again = await request(app).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true }).expect(201);
      expect(again.body.room.id).not.toBe(roomId);
    });

    it('내가 풀어도 상대가 나를 차단했다면 여전히 서로 보이지 않는다', async () => {
      const me = await onboard(app, '산책하는 수달');
      const other = await onboard(app, '책 읽는 곰');
      await request(app).post('/api/blocks').set(me.auth).send({ targetId: other.user.id }).expect(204);
      await request(app).post('/api/blocks').set(other.auth).send({ targetId: me.user.id }).expect(204);
      await request(app).delete(`/api/blocks/${other.user.id}`).set(me.auth).expect(204);
      expect(await recIds(me.auth)).not.toContain(other.user.id);
      await request(app).post('/api/swipes').set(me.auth).send({ targetId: other.user.id, liked: true }).expect(404);
      // 남의 차단 목록에는 영향을 주지 않는다
      expect((await request(app).get('/api/blocks').set(other.auth)).body.items).toHaveLength(1);
    });

    it('신고하면 기록이 남고 차단도 된다', async () => {
      const { me, other, roomId } = await realRoom();
      const res = await request(app)
        .post('/api/reports')
        .set(me.auth)
        .send({ targetId: other.user.id, roomId, reason: 'money', detail: '외부 링크로 송금을 요구했어요' })
        .expect(201);
      expect(res.body).toEqual({ blocked: true });
      await request(app).get(`/api/rooms/${roomId}`).set(me.auth).expect(410);
      expect(await recIds(me.auth)).not.toContain(other.user.id);
      if (store instanceof MemoryStore) {
        expect(store.reports).toEqual([
          { reporterId: me.user.id, targetId: other.user.id, roomId, reason: 'money', detail: '외부 링크로 송금을 요구했어요' },
        ]);
      }
      // 이미 나간(닫힌) 방이어도 근거로 다시 신고할 수 있다
      await request(app).post('/api/reports').set(me.auth).send({ targetId: other.user.id, roomId, reason: 'abuse' }).expect(201);
    });

    it('신고 사유·내용 길이·방을 검사한다', async () => {
      const { me, other, roomId } = await realRoom();
      const send = (body: object) => request(app).post('/api/reports').set(me.auth).send({ targetId: other.user.id, ...body });
      expect((await send({ reason: 'weird' }).expect(422)).body.error.code).toBe('invalid_reason');
      expect((await send({ reason: 'abuse', detail: 'x'.repeat(301) }).expect(422)).body.error.code).toBe('invalid_detail');
      // 다른 사람의 방을 근거로 댈 수 없다
      const third = await onboard(app, '노래하는 새');
      await request(app).post('/api/reports').set(third.auth).send({ targetId: other.user.id, roomId, reason: 'abuse' }).expect(404);
      // 방 없이도 신고할 수 있다
      await send({ reason: 'fake' }).expect(201);
    });

    it('메타 정보에 신고 사유 목록이 있다', async () => {
      const { body } = await request(app).get('/api/meta').expect(200);
      expect(body.reportReasons.map((r: { id: string }) => r.id)).toEqual(['abuse', 'sexual', 'personal_info', 'money', 'fake', 'other']);
    });
  });

  describe('페르소나 문서 원문이 있는 가상 프로필 (김선달·홍계월)', () => {
    it('문서가 엔진까지 전달되고, 줄을 바꿔 쓴 답은 말풍선 여러 개로 온다. 문서는 응답에 담기지 않는다', async () => {
      const seen: PersonaReplyInput[] = [];
      const engine: PersonaEngine = {
        name: 'lines',
        async reply(input) {
          seen.push(input);
          return '엥?\n저도 그거 써 봤는데\n좋긴함 ㅋㅋㅋㅋ';
        },
      };
      const linesApp = createApp(new BFiveService(store, engine, makeCardWriter(), { mockReplyDelayMs: 0 }), new TokenSigner('test-secret'));
      const me = await onboard(linesApp, '문서보는수달', 'female');

      const recs = await request(linesApp).get('/api/recommendations').set(me.auth).expect(200);
      expect(recs.body.items.map((r: { profile: { nickname: string } }) => r.profile.nickname)).toContain('김선달');

      const opened = await request(linesApp).post('/api/swipes').set(me.auth).send({ targetId: SEONDAL, liked: true }).expect(201);
      const roomId = opened.body.room.id as string;
      const sent = await request(linesApp).post(`/api/rooms/${roomId}/messages`).set(me.auth).send({ text: '요즘 새로 나온 앱 써 봤어요' }).expect(201);
      expect(sent.body.messages.map((m: { sender: string; text: string }) => [m.sender, m.text])).toEqual([
        ['me', '요즘 새로 나온 앱 써 봤어요'],
        ['persona', '엥?'],
        ['persona', '저도 그거 써 봤는데'],
        ['persona', '좋긴함 ㅋㅋㅋㅋ'],
      ]);
      // 말풍선이 여러 개여도 모의 대화 횟수는 내가 보낸 만큼만 센다
      expect(sent.body.room.personaTurns).toBe(1);
      expect(seen[0].profile.doc).toContain('자주 사용하는 표현');

      // 다음 차례의 기록에는 나눠 보낸 말풍선이 모두 들어 있다
      await request(linesApp).post(`/api/rooms/${roomId}/messages`).set(me.auth).send({ text: 'ㅋㅋㅋ 뭐가 좋았어요?' }).expect(201);
      expect(seen[1].history.filter((t) => t.from === 'persona').map((t) => t.text).slice(-3)).toEqual(['엥?', '저도 그거 써 봤는데', '좋긴함 ㅋㅋㅋㅋ']);

      // 문서 원문은 카드처럼 어떤 응답에도 담기지 않는다
      const room = await request(linesApp).get(`/api/rooms/${roomId}`).set(me.auth).expect(200);
      for (const body of [recs.body, opened.body, sent.body, room.body]) expect(JSON.stringify(body)).not.toContain('AI Persona v2.0');
    });

    it('홍계월: 남성 가입자에게 추천되고, 문서가 엔진까지 전달된다. 한 줄 답은 말풍선 하나로 온다', async () => {
      const seen: PersonaReplyInput[] = [];
      const engine: PersonaEngine = {
        name: 'one-line',
        async reply(input) {
          seen.push(input);
          return '별일 아닌 얘기가 제일 별일이더라고요.';
        },
      };
      const oneApp = createApp(new BFiveService(store, engine, makeCardWriter(), { mockReplyDelayMs: 0 }), new TokenSigner('test-secret'));
      const me = await onboard(oneApp, '계월보는수달', 'male');
      const recs = await request(oneApp).get('/api/recommendations').set(me.auth).expect(200);
      expect(recs.body.items.map((r: { profile: { nickname: string } }) => r.profile.nickname)).toContain('홍계월');
      const opened = await request(oneApp).post('/api/swipes').set(me.auth).send({ targetId: GYEWOL, liked: true }).expect(201);
      const sent = await request(oneApp).post(`/api/rooms/${opened.body.room.id}/messages`).set(me.auth).send({ text: '안녕하세요' }).expect(201);
      expect(sent.body.messages.map((m: { sender: string }) => m.sender)).toEqual(['me', 'persona']);
      expect(seen[0].profile.doc).toContain('관찰형 + 능청형 + 자조형 유머');
      expect(JSON.stringify([recs.body, opened.body, sent.body])).not.toContain('AI Persona v1.0');
    });

    it('문서가 없는 프로필(가입자의 토키)의 답은 줄을 바꿔도 말풍선 하나로 온다', async () => {
      const engine: PersonaEngine = { name: 'lines', reply: async () => '반가워요!\n저는 산책을 좋아해요' };
      const linesApp = createApp(new BFiveService(store, engine, makeCardWriter(), { mockReplyDelayMs: 0 }), new TokenSigner('test-secret'));
      // 가상 프로필은 모두 문서가 있으므로, 문서가 없는 가입자를 상대로 연다
      const owner = await onboard(linesApp, '문서없는곰', 'male');
      const me = await onboard(linesApp, '한줄보는수달', 'female');
      const opened = await request(linesApp).post('/api/swipes').set(me.auth).send({ targetId: owner.user.id, liked: true }).expect(201);
      const sent = await request(linesApp).post(`/api/rooms/${opened.body.room.id}/messages`).set(me.auth).send({ text: '안녕하세요' }).expect(201);
      expect(sent.body.messages.filter((m: { sender: string }) => m.sender === 'persona').map((m: { text: string }) => m.text)).toEqual(['반가워요!\n저는 산책을 좋아해요']);
    });
  });

  async function openRoom() {
    const me = await onboard(app);
    const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true });
    return { me, roomId: body.room.id as string };
  }
  describe('탈퇴', () => {
    it('계정과 토키는 지워지지만, 상대와 나눈 대화·신고 기록은 남고 상대에게는 닫힌 방으로 보인다', async () => {
      const me = await onboard(app, '산책하는 수달');
      const other = await onboard(app, '책 읽는 곰', 'female');
      const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: other.user.id, liked: true }).expect(201);
      const roomId = body.room.id as string;
      await request(app).post(`/api/rooms/${roomId}/messages`).set(me.auth).send({ text: '안녕하세요' }).expect(201);
      await request(app).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
      await request(app).post(`/api/rooms/${roomId}/accept`).set(other.auth).expect(200);
      await request(app).post(`/api/rooms/${roomId}/messages`).set(other.auth).send({ text: '반가워요' }).expect(201);
      // 다른 방에서는 내가 신고를 당했다
      const reporter = await onboard(app, '달리는 여우', 'female');
      await request(app).post('/api/reports').set(reporter.auth).send({ targetId: me.user.id, reason: 'abuse' }).expect(201);

      await request(app).delete('/api/me').set(me.auth).expect(204);

      // 탈퇴한 계정: 로그인 정보가 더는 통하지 않고, 같은 비밀번호로 로그인할 수 없다
      await request(app).get('/api/me').set(me.auth).expect(401);
      await login(app, '산책하는 수달', me.password).expect(401);
      expect(await store.getUser(me.user.id)).toBeNull();
      expect(await store.getPersona(me.user.id)).toBeNull();

      // 상대: 방은 닫힌 방으로 보이고(없는 방이 아니다), 목록·추천에서 빠진다
      await request(app).get(`/api/rooms/${roomId}`).set(other.auth).expect(410);
      expect((await request(app).get('/api/rooms').set(other.auth)).body.items).toEqual([]);
      const recs = await request(app).get('/api/recommendations').set(other.auth).expect(200);
      expect(recs.body.items.map((x: { profile: { id: string } }) => x.profile.id)).not.toContain(me.user.id);

      // 기록은 남는다: 방과 두 사람의 메시지
      const room = await store.getRoom(roomId);
      expect(room?.closedAt).not.toBeNull();
      const kept = (await store.visibleMessages(roomId, other.user.id)).map((m) => m.body);
      expect(kept).toEqual(expect.arrayContaining(['안녕하세요', '반가워요']));

      // 같은 닉네임으로 새로 가입할 수 있고, 새 계정은 이전 기록과 이어지지 않는다
      const fresh = await signUp(app, '산책하는 수달');
      expect(fresh.user.id).not.toBe(me.user.id);
      // 두 번 지워도 괜찮다 (이미 로그인 정보가 막혀 401)
      await request(app).delete('/api/me').set(me.auth).expect(401);
    });

    it('가상 프로필과의 방만 있어도 지울 수 있다', async () => {
      const me = await onboard(app);
      await request(app).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true }).expect(201);
      await request(app).delete('/api/me').set(me.auth).expect(204);
      await request(app).get('/api/me').set(me.auth).expect(401);
    });
  });

  describe('스와이프 규칙 보강', () => {
    const swipe = (auth: object, targetId: string, liked = true) => request(app).post('/api/swipes').set(auth).send({ targetId, liked });
    const recIds = async (auth: object) =>
      (await request(app).get('/api/recommendations').set(auth)).body.items.map((x: { profile: { id: string } }) => x.profile.id);

    it('이미 Yes 한 사람: 열린 방이 있으면 그 방으로, 방이 닫혔으면 다시 열지 않는다', async () => {
      const me = await onboard(app);
      const first = await swipe(me.auth, HONG).expect(201);
      const again = await swipe(me.auth, HONG).expect(201);
      expect(again.body.room.id).toBe(first.body.room.id);
      await request(app).post(`/api/rooms/${first.body.room.id}/leave`).set(me.auth).expect(204);
      const closed = await swipe(me.auth, HONG).expect(409);
      expect(closed.body.error.code).toBe('already_swiped');
      expect((await request(app).get('/api/rooms').set(me.auth)).body.items).toEqual([]);
    });

    it('상대가 먼저 나를 Yes 해서 토키와 대화 중이면, 내 Yes는 그 방을 드러내지도 새 방을 열지도 않는다', async () => {
      const a = await onboard(app, '산책하는 수달', 'male');
      const b = await onboard(app, '책 읽는 곰', 'female');
      const opened = await swipe(a.auth, b.user.id).expect(201);
      const res = await swipe(b.auth, a.user.id).expect(409);
      expect(res.body.error.code).toBe('not_available');
      expect(JSON.stringify(res.body)).not.toContain(opened.body.room.id);
      expect((await request(app).get('/api/rooms').set(b.auth)).body.items).toEqual([]);
      // 기록을 남기지 않았으므로, 그 방이 닫히면 추천에 다시 나오고 그때는 방을 열 수 있다
      await request(app).post(`/api/rooms/${opened.body.room.id}/leave`).set(a.auth).expect(204);
      expect(await recIds(b.auth)).toContain(a.user.id);
      const mine = await swipe(b.auth, a.user.id).expect(201);
      expect(mine.body.room).toMatchObject({ role: 'initiator', mode: 'persona' });
    });

    it('상대가 보낸 요청이 있는 사람에게 Yes 하면 그 방으로 간다', async () => {
      const a = await onboard(app, '산책하는 수달', 'male');
      const b = await onboard(app, '책 읽는 곰', 'female');
      const opened = await swipe(a.auth, b.user.id).expect(201);
      await request(app).post(`/api/rooms/${opened.body.room.id}/switch`).set(a.auth).expect(200);
      const res = await swipe(b.auth, a.user.id).expect(201);
      expect(res.body.room).toMatchObject({ id: opened.body.room.id, role: 'partner' });
    });

    it('토키를 만들지 않은 사람에게는 Yes를 보낼 수 없다', async () => {
      const me = await onboard(app);
      const nobody = await signUp(app, '토키없는곰');
      await swipe(me.auth, nobody.user.id).expect(404);
      expect((await request(app).get('/api/rooms').set(me.auth)).body.items).toEqual([]);
    });

    it('대화방 응답에는 상대가 가상 프로필인지가 담긴다', async () => {
      const me = await onboard(app, '산책하는 수달', 'male');
      const other = await onboard(app, '책 읽는 곰', 'female');
      const mock = await swipe(me.auth, HONG).expect(201);
      expect(mock.body.room).toMatchObject({ partner: { id: HONG, isMock: true } });
      const real = await swipe(me.auth, other.user.id).expect(201);
      expect(real.body.room).toMatchObject({ partner: { id: other.user.id, isMock: false } });
      const list = await request(app).get('/api/rooms').set(me.auth).expect(200);
      expect(list.body.items.map((r: { partner: { isMock: boolean } }) => r.partner.isMock).sort()).toEqual([false, true]);
    });
  });

  describe('메시지 단계 확인', () => {
    it('화면이 알고 있던 단계와 다르면 보내지 않는다 (토키에게 쓴 글이 실제 상대에게 가지 않게)', async () => {
      const me = await onboard(app);
      const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true }).expect(201);
      const roomId = body.room.id as string;
      const send = (text: string, phase?: string) => request(app).post(`/api/rooms/${roomId}/messages`).set(me.auth).send({ text, phase });
      await send('안녕하세요', 'persona').expect(201);
      // 가상 프로필은 이 테스트에서 요청 안에서 바로 수락한다 → 실제 대화
      await request(app).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
      const stale = await send('토키야, 이건 비밀인데', 'persona').expect(409);
      expect(stale.body.error.code).toBe('phase_changed');
      const room = await request(app).get(`/api/rooms/${roomId}`).set(me.auth).expect(200);
      expect(room.body.messages.some((m: { text: string }) => m.text === '토키야, 이건 비밀인데')).toBe(false);
      await send('이제 직접 이야기해요', 'real').expect(201);
      // 단계를 보내지 않는 예전 화면은 그대로 보낼 수 있다
      await send('반가워요').expect(201);
      await send('잘못된 단계', 'group').expect(400);
    });
  });

  describe('가입 질문 보강', () => {
    it('토키를 만든 뒤에는 가입 질문에 다시 답할 수 없다 (완성된 카드를 덮어쓰지 않는다)', async () => {
      const { auth, user } = await onboard(app);
      const before = await store.getPersona(user.id);
      const res = await answerOnboarding(app, auth, { questionId: 'weekend', text: '처음부터 다시 답해요' }).expect(409);
      expect(res.body.error.code).toBe('persona_exists');
      expect(await store.getPersona(user.id)).toEqual(before);
    });
  });
});

describe('로그인 시도 제한 (시간)', () => {
  it('15분이 지나면 다시 시도할 수 있다', async () => {
    let now = new Date('2026-12-01T00:00:00Z');
    const app = createApp(
      new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter(), { now: () => now }),
      new TokenSigner('t'),
    );
    await signUp(app, '시간수달');
    for (let i = 0; i < 5; i++) await login(app, '시간수달', '000000').expect(401);
    await login(app, '시간수달', '123456').expect(429);
    now = new Date('2026-12-01T00:14:00Z');
    await login(app, '시간수달', '123456').expect(429);
    now = new Date('2026-12-01T00:15:01Z');
    await login(app, '시간수달', '123456').expect(200);
  });
  it('다른 곳에서 틀린 횟수로는 잠기지 않는다 (실패는 닉네임 + 접속한 곳으로 센다)', async () => {
    const app = createApp(new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter()), new TokenSigner('t'), {
      trustProxy: 1,
    });
    await signUp(app, '잠금수달');
    const from = (ip: string, password: string) => login(app, '잠금수달', password).set('X-Forwarded-For', ip);
    for (let i = 0; i < 5; i++) await from('203.0.113.9', '000000').expect(401);
    await from('203.0.113.9', '123456').expect(429);
    // 주인은 다른 곳에서 그대로 로그인할 수 있다
    await from('198.51.100.7', '123456').expect(200);
    // 접속한 곳을 바꿔 가며 계속 틀리면(모두 50번) 그 닉네임은 어디서든 잠시 막힌다
    for (let n = 0; n < 9; n++) for (let i = 0; i < 5; i++) await from(`203.0.113.${20 + n}`, '000000').expect(401);
    await from('198.51.100.7', '123456').expect(429);
  });
});

describe('가입 질문: 꼬리 질문 id', () => {
  it('작성기가 다른 id를 줘도 서버가 "<질문 id>_more"로 정해서, 그 꼬리 질문에 답할 수 있다', async () => {
    const app = createApp(
      new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriterWithFollowUp(undefined, 'social')),
      new TokenSigner('t'),
    );
    const { auth } = await signUp(app);
    const first = await answerOnboarding(app, auth, ANSWERS[0]).expect(200);
    expect(first.body.followUp).toMatchObject({ questionId: 'weekend_more' });
    const second = await answerOnboarding(app, auth, { questionId: 'weekend_more', text: '요즘은 소설을 많이 읽어요' }).expect(200);
    // 다른 가입 질문(social)이 답한 것으로 처리되지 않고, 그대로 다음 질문으로 나온다
    expect(second.body.nextQuestion.id).toBe('social');
  });
});

describe('실제 대화 도배 방지', () => {
  it('짧은 시간에 너무 많이 보내면 잠시 막고, 시간이 지나면 다시 보낼 수 있다', async () => {
    let now = new Date('2026-12-01T00:00:00Z');
    const app = createApp(
      new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter(), { mockReplyDelayMs: 0, messageBurstMax: 3, now: () => now }),
      new TokenSigner('t'),
    );
    const me = await onboard(app);
    const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true }).expect(201);
    await request(app).post(`/api/rooms/${body.room.id}/switch`).set(me.auth).expect(200);
    const send = (text: string) => request(app).post(`/api/rooms/${body.room.id}/messages`).set(me.auth).send({ text });
    for (let i = 0; i < 3; i++) await send(`메시지 ${i + 1}`).expect(201);
    const blocked = await send('네 번째').expect(429);
    expect(blocked.body.error.code).toBe('too_fast');
    now = new Date('2026-12-01T00:00:11Z');
    await send('다시 보내요').expect(201);
  });
});

describe('하루 프로필 제한', () => {
  it('하루 한도만큼만 넘길 수 있고, 다시 보기로는 늘지 않으며, 다음 날(KST) 다시 채워진다', async () => {
    let now = new Date('2026-12-01T14:00:00Z'); // KST 23:00
    const service = new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter(), {
      mockReplyDelayMs: 0,
      dailySwipeLimit: 3,
      now: () => now,
    });
    const app = createApp(service, new TokenSigner('t'));
    const { auth } = await onboard(app);
    const recs = async () => (await request(app).get('/api/recommendations').set(auth).expect(200)).body;

    const first = await recs();
    expect(first.daily).toEqual({ limit: 3, used: 0, remaining: 3 });
    expect(first.items).toHaveLength(3);
    for (const item of first.items) {
      await request(app).post('/api/swipes').set(auth).send({ targetId: item.profile.id, liked: false }).expect(201);
    }
    const done = await recs();
    expect(done).toEqual({ items: [], daily: { limit: 3, used: 3, remaining: 0 } });
    const blocked = await request(app).post('/api/swipes').set(auth).send({ targetId: HONG, liked: true }).expect(429);
    expect(blocked.body.error.code).toBe('daily_limit');

    // 넘긴 프로필 다시 보기는 오늘 횟수를 되돌리지 않는다
    await request(app).delete('/api/swipes/passed').set(auth).expect(204);
    expect((await recs()).daily.remaining).toBe(0);

    now = new Date('2026-12-01T15:00:00Z'); // KST 다음 날 00:00
    const next = await recs();
    expect(next.daily).toEqual({ limit: 3, used: 0, remaining: 3 });
    expect(next.items).toHaveLength(3);
  });

  it('이미 넘긴 프로필을 다시 보내도 또 세지 않고, 동시에 여러 장을 넘겨도 한도를 넘지 않는다', async () => {
    const app = createApp(
      new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter(), { dailySwipeLimit: 3 }),
      new TokenSigner('t'),
    );
    const { auth } = await onboard(app);
    const swipe = (targetId: string) => request(app).post('/api/swipes').set(auth).send({ targetId, liked: false });
    const mock = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    await swipe(mock(3)).expect(201);
    await swipe(mock(3)).expect(201);
    expect((await request(app).get('/api/recommendations').set(auth)).body.daily).toMatchObject({ used: 1, remaining: 2 });
    const results = await Promise.all([4, 6, 8, 10].map((n) => swipe(mock(n))));
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 429, 429]);
    expect((await request(app).get('/api/recommendations').set(auth)).body.daily).toMatchObject({ used: 3, remaining: 0 });
  });

  it('한도가 0이면 제한이 없다 (daily: null)', async () => {
    const app = createApp(new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter()), new TokenSigner('t'));
    const { auth } = await onboard(app);
    const { body } = await request(app).get('/api/recommendations').set(auth).expect(200);
    expect(body.daily).toBeNull();
    expect(body.items.length).toBeGreaterThan(3);
  });
});

describe('가드레일', () => {
  it('직접 쓴 상태 메시지도 조정 검사를 거친다 (막지 않고 플래그만, AI 기본값은 검사하지 않는다)', async () => {
    const store = new MemoryStore();
    const checked: string[] = [];
    const moderator = {
      name: 'fake',
      check: async (text: string) => {
        checked.push(text);
        return text.includes('나쁜말') ? { flagged: true, categories: ['harassment'] } : { flagged: false, categories: [] };
      },
    };
    const service = new BFiveService(store, new MockPersonaEngine(), makeCardWriter(), { mockReplyDelayMs: 0, moderator });
    const app = createApp(service, new TokenSigner('t'));
    const me = await onboard(app);
    await service.backgroundIdle();
    expect(await store.getPersona(me.user.id)).toMatchObject({ intro: INTRO_SUGGESTIONS[0] });
    await request(app).put('/api/me/intro').set(me.auth).send({ text: '나쁜말 상태 메시지' }).expect(200);
    await service.backgroundIdle();
    expect(checked).toEqual(['나쁜말 상태 메시지']);
    expect(store.moderationFlags.map((f) => [f.source, f.categories])).toEqual([['intro', ['harassment']]]);
    expect((await store.getPersona(me.user.id))?.flagCount).toBe(1);
  });

  it('위험·욕설 표현으로 판정된 글은 막지 않고 플래그만 남기며, 토키에 표시된다', async () => {
    const store = new MemoryStore();
    const checked: string[] = [];
    const moderator = {
      name: 'fake',
      check: async (text: string) => {
        checked.push(text);
        if (text.includes('고장')) throw new Error('moderation down');
        return text.includes('나쁜말') ? { flagged: true, categories: ['harassment'] } : { flagged: false, categories: [] };
      },
    };
    const llmRequests: unknown[] = [];
    const service = new BFiveService(store, new MockPersonaEngine(), makeCardWriter(llmRequests), { mockReplyDelayMs: 0, moderator });
    const app = createApp(service, new TokenSigner('t'));
    const me = await onboard(app);
    await request(app).put('/api/me/opener').set(me.auth).send({ text: '나쁜말 첫마디' }).expect(200);
    const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true });
    const say = (text: string) => request(app).post(`/api/rooms/${body.room.id}/messages`).set(me.auth).send({ text });
    // 판정돼도, 검사가 실패해도 메시지는 그대로 전달된다
    expect((await say('나쁜말이에요').expect(201)).body.messages[0].text).toBe('나쁜말이에요');
    await say('주말엔 뭐 해요?').expect(201);
    await say('검사 고장').expect(201);
    await request(app).post(`/api/rooms/${body.room.id}/switch`).set(me.auth).expect(200);
    await say('실제 대화에서도 나쁜말').expect(201);
    await service.backgroundIdle();

    expect(checked).toEqual(['나쁜말 첫마디', '나쁜말이에요', '주말엔 뭐 해요?', '검사 고장', '실제 대화에서도 나쁜말']);
    expect(store.moderationFlags.map((f) => [f.source, f.categories])).toEqual([
      ['opener', ['harassment']],
      ['message', ['harassment']],
      ['message', ['harassment']],
    ]);
    expect(store.moderationFlags[1]).toMatchObject({ userId: me.user.id, roomId: body.room.id, messageId: expect.any(String) });
    expect((await store.getPersona(me.user.id))?.flagCount).toBe(3);
    // 표시는 본인에게도 상대에게도 응답으로 나가지 않는다
    expect(JSON.stringify((await request(app).get('/api/me').set(me.auth)).body)).not.toMatch(/flag/i);
    const other = await onboard(app, '책 읽는 곰', 'female');
    await request(app).post('/api/swipes').set(other.auth).send({ targetId: me.user.id, liked: true }).expect(201);
    for (const path of ['/api/rooms', '/api/recommendations']) {
      for (const auth of [me.auth, other.auth]) {
        expect(JSON.stringify((await request(app).get(path).set(auth).expect(200)).body)).not.toMatch(/flag|opener/i);
      }
    }

    // 구체화 대화: 카드 작성기(LLM)에는 카드만 가고, 첫마디·플래그는 가지 않는다. 답한 뒤에도 그대로 남는다
    llmRequests.length = 0;
    await request(app).post('/api/me/refine/question').set(me.auth).expect(200);
    await request(app).post('/api/me/refine/answer').set(me.auth).send({ text: '등산을 시작했어요' }).expect(200);
    expect(llmRequests).toHaveLength(2);
    expect(JSON.stringify(llmRequests)).not.toMatch(/flagCount|opener|나쁜말 첫마디/);
    expect(await store.getPersona(me.user.id)).toMatchObject({ opener: '나쁜말 첫마디', flagCount: 3 });
  });

  it('메타 정보에 안전 수칙이 있다', async () => {
    const app = createApp(new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter()), new TokenSigner('t'));
    const { body } = await request(app).get('/api/meta').expect(200);
    expect(body.safetyTips.length).toBeGreaterThan(3);
    expect(body.roleNotice).toBeUndefined();
  });

  it('위치·공유·그룹 관련 경로가 없다', async () => {
    const app = createApp(new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter()), new TokenSigner('t'));
    const { auth } = await signUp(app);
    for (const path of ['/api/nearby', '/api/location', '/api/share', '/api/rooms/x/invite', '/api/groups']) {
      await request(app).get(path).set(auth).expect(404);
      await request(app).post(path).set(auth).send({}).expect(404);
    }
  });
});
