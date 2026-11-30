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
import { ANSWERS, HONG, YOUNGHEE, onboard, signUp } from './helpers.js';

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
    app = createApp(new BFiveService(store, new MockPersonaEngine(), { mockReplyDelayMs: 0 }), new TokenSigner('test-secret'));
  });

  afterAll(async () => {
    await store?.close();
  });

  describe('익명 온보딩', () => {
    it('닉네임과 동물 캐릭터만으로 시작한다', async () => {
      const { user } = await signUp(app);
      expect(Object.keys(user).sort()).toEqual(['animal', 'id', 'nickname']);
    });

    it('개인정보로 보이는 닉네임·잘못된 입력을 거절한다', async () => {
      await request(app).post('/api/users').send({ nickname: 'a@b.co', animal: 'cat' }).expect(422);
      await request(app).post('/api/users').send({ nickname: '수', animal: 'cat' }).expect(422);
      await request(app).post('/api/users').send({ nickname: '산책하는 수달', animal: 'dragon' }).expect(422);
    });

    it('토큰 없이는 내 정보에 접근할 수 없다', async () => {
      await request(app).get('/api/me').expect(401);
      await request(app).get('/api/me').set({ Authorization: 'Bearer forged.token' }).expect(401);
    });
  });

  describe('가입 질문 · 페르소나', () => {
    it('고정 형식 카드를 완화 표현으로 만든다', async () => {
      const { auth } = await signUp(app);
      const res = await request(app).put('/api/me/persona').set(auth).send({ answers: ANSWERS }).expect(200);
      const p = res.body.persona;
      expect(p.hobbies).toEqual(expect.arrayContaining(['카페 탐방', '독서', '전시·공연']));
      expect(p.toneStyle).toBe('warm');
      expect(hasAssertiveLabel([...p.personality, p.tone].join(' '))).toBe(false);
    });

    it('꼬리 질문 3개 이상, 개인정보 답변, 빠진 질문은 거절한다', async () => {
      const { auth } = await signUp(app);
      const tooMany = [...ANSWERS, { questionId: 'ideal_more', choiceIds: [], text: '편한 분위기' }, { questionId: 'values_more', choiceIds: [], text: 'x' }];
      await request(app).put('/api/me/persona').set(auth).send({ answers: tooMany }).expect(422);
      const pii = ANSWERS.map((a) => (a.questionId === 'ideal' ? { ...a, text: '010-1234-5678로 연락 주세요' } : a));
      const res = await request(app).put('/api/me/persona').set(auth).send({ answers: pii }).expect(422);
      expect(res.body.error.code).toBe('personal_info');
      await request(app).put('/api/me/persona').set(auth).send({ answers: ANSWERS.slice(0, 3) }).expect(422);
    });
  });

  describe('추천 · 스와이프', () => {
    it('일치도 순, 참고용 문구, 공통점/차이점 포함', async () => {
      const { auth } = await onboard(app);
      const { body } = await request(app).get('/api/recommendations').set(auth).expect(200);
      expect(body.items[0].profile.id).toBe(YOUNGHEE);
      expect(body.items[0].scoreNote).toMatch('참고용');
      for (let i = 1; i < body.items.length; i++) expect(body.items[i - 1].score).toBeGreaterThanOrEqual(body.items[i].score);
      const hong = body.items.find((x: { profile: { id: string } }) => x.profile.id === HONG);
      expect(hong.different).toEqual(expect.arrayContaining(['운동', '여행']));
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

    it('평가·상담성 질문에는 본인에게만 보이는 역할 안내를 붙인다', async () => {
      const { me, roomId } = await openRoom();
      const res = await send(me.auth, roomId, '이 사람과 잘될 확률은 어느 정도야?').expect(201);
      const role = res.body.messages.find((m: { kind?: string }) => m.kind === 'role');
      expect(role).toMatchObject({ sender: 'system', ownerOnly: true });
      expect(role.text).toMatch('상담사가 아니');
      expect(res.body.messages.find((m: { sender: string }) => m.sender === 'persona').text).toMatch('판단은 드릴 수 없어요');
    });

    it('페르소나에게는 개인정보를 보낼 수 없다', async () => {
      const { me, roomId } = await openRoom();
      const res = await send(me.auth, roomId, '제 번호는 010-1234-5678이에요').expect(422);
      expect(res.body.error.code).toBe('personal_info');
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
      expect(sw.body.safetyTips.length).toBeGreaterThan(3);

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

    it('실제 대화에서 연락처는 확인을 거쳐야 보낼 수 있다', async () => {
      const { me, roomId } = await openRoom();
      await request(app).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
      const res = await send(me.auth, roomId, '제 번호 010-2222-3333').expect(409);
      expect(res.body.error.code).toBe('personal_info_confirm');
      await send(me.auth, roomId, '제 번호 010-2222-3333', { confirmPersonalInfo: true }).expect(201);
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
    const app = createApp(new BFiveService(new MemoryStore(), new MockPersonaEngine()), new TokenSigner('t'));
    const { auth } = await signUp(app);
    for (const path of ['/api/nearby', '/api/location', '/api/share', '/api/rooms/x/invite', '/api/groups']) {
      await request(app).get(path).set(auth).expect(404);
      await request(app).post(path).set(auth).send({}).expect(404);
    }
  });
});
