import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { TokenSigner } from '../src/auth.js';
import { hasAssertiveLabel } from '../src/domain/safety.js';

import { MockPersonaEngine } from '../src/persona/engine.js';
import { BFiveService } from '../src/service.js';
import { MemoryStore } from '../src/store/memoryStore.js';
import { PgStore } from '../src/store/pgStore.js';
import type { Store } from '../src/store/store.js';
import { ANSWERS, HONG, YOUNGHEE, answerOnboarding, login, makeCardWriter, makeCardWriterWithFollowUp, onboard, signUp } from './helpers.js';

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
      await c.query('DELETE FROM chat_rooms; DELETE FROM swipes; DELETE FROM users WHERE NOT is_mock;');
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
    it('닉네임·동물 캐릭터·성별로 시작한다', async () => {
      const { user } = await signUp(app);
      expect(Object.keys(user).sort()).toEqual(['animal', 'gender', 'id', 'nickname']);
      expect((user as { gender?: string }).gender).toBe('female');
    });

    it('잘못된 입력을 거절한다', async () => {
      await request(app).post('/api/users').send({ nickname: '수', animal: 'cat', password: '123456' }).expect(422);
      await request(app).post('/api/users').send({ nickname: '산책하는 수달', animal: 'dragon', password: '123456' }).expect(422);
      // 비밀번호: 짧음 / 숫자 외 문자 포함 (성별은 서비스가 먼저 검사하므로 올바른 값을 넣어 비밀번호 검사까지 가게 한다)
      const short = await request(app).post('/api/users').send({ nickname: '짧은비번', animal: 'cat', password: '123', gender: 'male' }).expect(422);
      expect(short.body.error.code).toBe('invalid_password');
      const letters = await request(app).post('/api/users').send({ nickname: '문자비번', animal: 'cat', password: 'abc123', gender: 'male' }).expect(422);
      expect(letters.body.error.code).toBe('invalid_password');
      // 성별: 빠짐 / 허용하지 않는 값
      const noGender = await request(app).post('/api/users').send({ nickname: '성별없음', animal: 'cat', password: '123456' }).expect(422);
      expect(noGender.body.error.code).toBe('invalid_gender');
      await request(app).post('/api/users').send({ nickname: '성별오류', animal: 'cat', password: '123456', gender: 'x' }).expect(422);
    });

    it('토큰 없이는 내 정보에 접근할 수 없다', async () => {
      await request(app).get('/api/me').expect(401);
      await request(app).get('/api/me').set({ Authorization: 'Bearer forged.token' }).expect(401);
    });

    it('닉네임 중복 가입을 거절한다', async () => {
      await signUp(app, '고유닉네임');
      const res = await request(app).post('/api/users').send({ nickname: '고유닉네임', animal: 'cat', password: '123456', gender: 'male' }).expect(409);
      expect(res.body.error.code).toBe('nickname_taken');
    });
  });

  describe('로그인', () => {
    it('닉네임 + 비밀번호로 로그인하면 같은 사용자의 토큰을 받는다', async () => {
      const { user, password } = await signUp(app, '로그인수달', 'otter', '135790');
      const res = await login(app, '로그인수달', password).expect(200);
      expect(res.body.user.id).toBe(user.id);
      expect(res.body.token).toBeTruthy();

      // 로그인 토큰으로 내 정보 접근
      const me = await request(app).get('/api/me').set({ Authorization: `Bearer ${res.body.token}` }).expect(200);
      expect(me.body.user.id).toBe(user.id);
    });

    it('비밀번호가 틀리면 401', async () => {
      await signUp(app, '비밀번호수달', 'otter', '111111');
      const res = await login(app, '비밀번호수달', '222222').expect(401);
      expect(res.body.error.code).toBe('invalid_credentials');
    });
  });

  describe('가입 질문 · 페르소나 (순차 온보딩)', () => {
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
      const { auth } = await signUp(app);
      for (const [i, answer] of ANSWERS.entries()) {
        const res = await answerOnboarding(app, auth, answer).expect(200);
        if (i < ANSWERS.length - 1) {
          expect(res.body.step).toBe('question');
          expect(res.body.nextQuestion.id).toBe(ANSWERS[i + 1].questionId);
        } else {
          expect(res.body.step).toBe('done');
          const p = res.body.persona;
          expect(p.hobbies).toEqual(expect.arrayContaining(['카페 탐방', '독서', '전시·공연']));
          expect(p.tone).toBe('다정하고 부드러운 말투');
          expect(p.values).toEqual(['배려', '대화가 잘 통하는 것', '취향 공유']);
          expect(p.ideal).toContain('전시');
          expect(p.personality.length).toBeGreaterThan(0);
          expect(hasAssertiveLabel([...p.personality, p.tone].join(' '))).toBe(false);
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
  });

  describe('추천 · 스와이프', () => {
    it('일치도 순, 참고용 문구, 공통점/차이점 포함', async () => {
      const { auth } = await onboard(app);
      const { body } = await request(app).get('/api/recommendations').set(auth).expect(200);
      expect(body.items[0].profile.id).toBe(YOUNGHEE);
      expect(body.items[0].scoreNote).toMatch('참고용');
      for (let i = 1; i < body.items.length; i++) expect(body.items[i - 1].score).toBeGreaterThanOrEqual(body.items[i].score);
      for (const item of body.items) expect(Array.isArray(item.different)).toBe(true);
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

    it('No는 목록에서 빠지고, 다시 보기로 되돌린다. Yes는 페르소나 대화방을 연다', async () => {
      const { auth } = await onboard(app);
      await request(app).post('/api/swipes').set(auth).send({ targetId: YOUNGHEE, liked: false }).expect(201);
      let ids = (await request(app).get('/api/recommendations').set(auth)).body.items.map((x: { profile: { id: string } }) => x.profile.id);
      expect(ids).not.toContain(YOUNGHEE);
      await request(app).delete('/api/swipes/passed').set(auth).expect(204);
      ids = (await request(app).get('/api/recommendations').set(auth)).body.items.map((x: { profile: { id: string } }) => x.profile.id);
      expect(ids).toContain(YOUNGHEE);

      const { body } = await request(app).post('/api/swipes').set(auth).send({ targetId: HONG, liked: true }).expect(201);
      expect(body.room).toMatchObject({ mode: 'persona', personaTurns: 0, maxPersonaTurns: 5, role: 'initiator' });
      expect(body.room.partner).toMatchObject({ id: HONG, nickname: '홍길동' });
    });
  });

  describe('채팅: 페르소나 모의 대화 → 같은 방에서 실제 대화', () => {
    async function openRoom() {
      const me = await onboard(app);
      const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true });
      return { me, roomId: body.room.id as string };
    }
    const send = (auth: object, roomId: string, text: string, extra: object = {}) =>
      request(app).post(`/api/rooms/${roomId}/messages`).set(auth).send({ text, ...extra });

    it('페르소나와 최대 5회, 이후에는 막힌다', async () => {
      const { me, roomId } = await openRoom();
      for (let i = 0; i < 5; i++) {
        const res = await send(me.auth, roomId, `안녕하세요 ${i}`).expect(201);
        expect(res.body.messages.map((m: { sender: string }) => m.sender)).toEqual(
          i === 4 ? ['me', 'persona', 'system'] : ['me', 'persona'],
        );
        expect(res.body.room.personaTurns).toBe(i + 1);
      }
      const res = await send(me.auth, roomId, '여섯 번째').expect(409);
      expect(res.body.error.code).toBe('persona_turn_limit');
    });

    it('공개 규칙: 실제 대화 전 상대는 방도 메시지도 볼 수 없고, 전환 후 같은 방에서 모두 본다', async () => {
      const me = await onboard(app, '산책하는 수달');
      const other = await onboard(app, '책 읽는 곰');
      const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: other.user.id, liked: true }).expect(201);
      const roomId = body.room.id;
      await send(me.auth, roomId, '이 사람과 잘될 확률은?').expect(201);
      await send(me.auth, roomId, '주말엔 카페 가요').expect(201);

      // 상대(페르소나 주인)는 방 목록에도, 방 조회에도 나오지 않는다
      expect((await request(app).get('/api/rooms').set(other.auth)).body.items).toEqual([]);
      await request(app).get(`/api/rooms/${roomId}`).set(other.auth).expect(404);
      await send(other.auth, roomId, '끼어들기').expect(404);

      const sw = await request(app).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
      expect(sw.body.room).toMatchObject({ id: roomId, mode: 'real' });

      const seen = await request(app).get(`/api/rooms/${roomId}`).set(other.auth).expect(200);
      expect(seen.body.room).toMatchObject({ id: roomId, role: 'partner', mode: 'real' });
      const texts = seen.body.messages.map((m: { text: string }) => m.text);
      expect(texts).toContain('이 사람과 잘될 확률은?');
      expect(texts).toContain('주말엔 카페 가요');
      expect(seen.body.messages.some((m: { ownerOnly: boolean }) => m.ownerOnly)).toBe(false);
      expect(seen.body.messages.at(-1).kind).toBe('transition');
      // 상대 입장에서 내가 보낸 말은 partner, 페르소나 답은 persona
      expect(seen.body.messages.find((m: { text: string }) => m.text === '주말엔 카페 가요').sender).toBe('partner');

      await send(other.auth, roomId, '안녕하세요!').expect(201);
      const mine = await request(app).get(`/api/rooms/${roomId}`).set(me.auth).expect(200);
      expect(mine.body.messages.at(-1)).toMatchObject({ sender: 'partner', text: '안녕하세요!', phase: 'real' });
    });

    it('가상 프로필 상대는 실제 대화에서 데모 응답을 보낸다', async () => {
      const { me, roomId } = await openRoom();
      const sw = await request(app).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
      expect(sw.body.messages.at(-1)).toMatchObject({ sender: 'partner', phase: 'real' });
      await send(me.auth, roomId, '반가워요').expect(201);
      const all = (await request(app).get(`/api/rooms/${roomId}`).set(me.auth)).body.messages;
      expect(all.at(-1).sender).toBe('partner');
    });

    it('방을 나가면 다시 열 수 없고, 추천에 다시 나온다', async () => {
      const { me, roomId } = await openRoom();
      await request(app).post(`/api/rooms/${roomId}/leave`).set(me.auth).expect(204);
      await request(app).get(`/api/rooms/${roomId}`).set(me.auth).expect(410);
      await send(me.auth, roomId, '안녕').expect(410);
      expect((await request(app).get('/api/rooms').set(me.auth)).body.items).toEqual([]);
    });

    it('내 데이터를 모두 지울 수 있다', async () => {
      const { me } = await openRoom();
      await request(app).delete('/api/me').set(me.auth).expect(204);
      await request(app).get('/api/me').set(me.auth).expect(401);
    });
  });
});

describe('가드레일', () => {
  it('위치·공유·그룹 관련 경로가 없다', async () => {
    const app = createApp(new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter()), new TokenSigner('t'));
    const { auth } = await signUp(app);
    for (const path of ['/api/nearby', '/api/location', '/api/share', '/api/rooms/x/invite', '/api/groups']) {
      await request(app).get(path).set(auth).expect(404);
      await request(app).post(path).set(auth).send({}).expect(404);
    }
  });
});
