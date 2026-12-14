import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { TokenSigner } from '../src/auth.js';
import { assignStudyGroup, dueSurveyPhases, pearson, reverseScore, summarizeSurvey, type StudyGroup } from '../src/domain/survey.js';
import { MockPersonaEngine } from '../src/persona/engine.js';
import { BFiveService } from '../src/service.js';
import { MemoryStore } from '../src/store/memoryStore.js';
import { PgStore } from '../src/store/pgStore.js';
import type { Store } from '../src/store/store.js';
import { makeCardWriter, onboard } from './helpers.js';

/** 가상 프로필 (여성) — 테스트 사용자는 남성으로 가입한다 */
const MOCK = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const FEMALE_MOCKS = [3, 4, 6, 8].map(MOCK);
const ADMIN_PASSWORD = '0820';

describe('설문 도메인 규칙', () => {
  it('그룹은 50:50 무작위 배정한다 (0이면 A, 1이면 B)', () => {
    expect(assignStudyGroup(() => 0)).toBe('A');
    expect(assignStudyGroup(() => 1)).toBe('B');
    const counts = { A: 0, B: 0 };
    for (let i = 0; i < 2000; i++) counts[assignStudyGroup()] += 1;
    // 2000번 중 한쪽이 40% 아래로 떨어질 확률은 사실상 0
    expect(counts.A).toBeGreaterThan(800);
    expect(counts.B).toBeGreaterThan(800);
  });

  it('Q1은 6 - 점수로 역코딩한다', () => {
    expect([1, 2, 3, 4, 5].map(reverseScore)).toEqual([5, 4, 3, 2, 1]);
  });

  it('띄울 단계: A는 사전(토키 대화 전)·사후·후속(메시지 10개 이상), B는 사후만, 처음 3번의 매칭만', () => {
    const base = { matchIndex: 0, isInitiator: true, recorded: [], room: { mode: 'persona' as const, personaTurns: 0 }, realMessageCount: 0 };
    expect(dueSurveyPhases({ ...base, group: 'A' })).toEqual(['pre', 'post']);
    expect(dueSurveyPhases({ ...base, group: 'A', room: { mode: 'persona', personaTurns: 1 } })).toEqual(['post']);
    expect(dueSurveyPhases({ ...base, group: 'A', recorded: ['pre', 'post'], room: { mode: 'real', personaTurns: 3 }, realMessageCount: 9 })).toEqual([]);
    expect(dueSurveyPhases({ ...base, group: 'A', recorded: ['pre', 'post'], room: { mode: 'real', personaTurns: 3 }, realMessageCount: 10 })).toEqual(['followup']);
    expect(dueSurveyPhases({ ...base, group: 'B', room: { mode: 'real', personaTurns: 0 }, realMessageCount: 30 })).toEqual(['post']);
    expect(dueSurveyPhases({ ...base, group: 'B', matchIndex: 3 })).toEqual([]);
    expect(dueSurveyPhases({ ...base, group: null })).toEqual([]);
    expect(dueSurveyPhases({ ...base, group: 'A', isInitiator: false })).toEqual([]);
  });

  it('집계: 건너뛴 응답은 평균에서 빼고, 건너뛰기 비율은 단계별로 낸다', () => {
    const at = new Date();
    const row = (group: StudyGroup, phase: 'pre' | 'post' | 'followup', q: Partial<Record<'q1' | 'q2' | 'q3' | 'q4', number>>, skipped = false) => ({
      userId: 'u',
      matchId: 'm',
      group,
      phase,
      q1: q.q1 ?? null,
      q2: q.q2 ?? null,
      q3: q.q3 ?? null,
      q4: q.q4 ?? null,
      skipped,
      createdAt: at,
    });
    const s = summarizeSurvey(
      'all',
      null,
      [
        row('A', 'pre', { q1: 5, q2: 1 }),
        row('A', 'pre', { q1: 4, q2: 2 }),
        row('A', 'pre', {}, true),
        row('A', 'post', { q1: 2, q2: 4, q3: 4 }),
        row('B', 'post', { q1: 4, q2: 2, q3: 3 }),
        row('A', 'followup', { q4: 5 }),
      ],
      [
        { matchId: '1', group: 'A', realStarted: true, realMessageCount: 12, personaTurns: 0, createdAt: at },
        { matchId: '2', group: 'A', realStarted: true, realMessageCount: 4, personaTurns: 0, createdAt: at },
        { matchId: '3', group: 'A', realStarted: false, realMessageCount: 0, personaTurns: 0, createdAt: at },
        { matchId: '4', group: 'B', realStarted: true, realMessageCount: 3, personaTurns: 0, createdAt: at },
      ],
    );
    // 사전 Q1 원점수 5, 4 → 역코딩 1, 2 → 평균 1.5
    expect(s.prePost.pre).toEqual({ q1r: { mean: 1.5, n: 2 }, q2: { mean: 1.5, n: 2 } });
    expect(s.prePost.post).toEqual({ q1r: { mean: 4, n: 1 }, q2: { mean: 4, n: 1 } });
    expect(s.postByGroup.B).toEqual({ q1r: { mean: 2, n: 1 }, q2: { mean: 2, n: 1 }, q3: { mean: 3, n: 1 } });
    expect(s.followupQ4).toEqual({ mean: 5, n: 1 });
    // 실제 대화를 시작한 매칭만 평균에 넣는다
    expect(s.messages).toEqual({ A: { matches: 2, mean: 8 }, B: { matches: 1, mean: 3 } });
    expect(s.responses.find((r) => r.group === 'A' && r.phase === 'pre')).toEqual({ group: 'A', phase: 'pre', total: 3, skipped: 1, skipRate: 0.333 });
    expect(s.responses.find((r) => r.group === 'B' && r.phase === 'pre')).toBeUndefined();
  });

  it('토키 대화 횟수별 점수: A그룹 post를 그 매치의 대화 횟수로 묶고, 상관계수를 낸다', () => {
    const at = new Date();
    const post = (matchId: string, q1: number, q2: number, q3: number, group: StudyGroup = 'A', skipped = false) => ({
      userId: 'u', matchId, group, phase: 'post' as const, q1: skipped ? null : q1, q2: skipped ? null : q2, q3: skipped ? null : q3, q4: null, skipped, createdAt: at,
    });
    const match = (matchId: string, personaTurns: number, group: StudyGroup = 'A') => ({ matchId, group, realStarted: true, realMessageCount: 0, personaTurns, createdAt: at });
    const s = summarizeSurvey(
      'all',
      null,
      [
        post('m0', 5, 1, 2), // 0회: Q1 역코딩 1, Q2 1, Q3 2
        post('m1', 4, 2, 3), // 1회
        post('m3', 3, 3, 3), // 3회
        post('m5a', 1, 5, 5), // 5회
        post('m5b', 2, 4, 5), // 5회
        post('m5c', 1, 1, 1, 'A', true), // 건너뜀: 빠진다
        post('b1', 1, 5, 5, 'B'), // B그룹: 빠진다
        post('gone', 1, 5, 5), // 기간 밖 매치(목록에 없음): 빠진다
      ],
      [match('m0', 0), match('m1', 1), match('m3', 3), match('m5a', 5), match('m5b', 5), match('m5c', 5), match('b1', 0, 'B')],
    );
    const { buckets, trend } = s.turnsEffect;
    expect(buckets.map((b) => b.turns)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(buckets[0]).toEqual({ turns: 0, q1r: { mean: 1, n: 1 }, q2: { mean: 1, n: 1 }, q3: { mean: 2, n: 1 } });
    expect(buckets[2].q2).toEqual({ mean: null, n: 0 });
    expect(buckets[5]).toEqual({ turns: 5, q1r: { mean: 4.5, n: 2 }, q2: { mean: 4.5, n: 2 }, q3: { mean: 5, n: 2 } });
    expect(trend.n).toBe(5);
    expect(trend.r).toBeGreaterThan(0.9); // 많이 대화할수록 점수가 높다
  });

  it('피어슨 상관계수: 완전히 같은 방향 1, 반대 -1, 값이 모자라거나 변화가 없으면 null', () => {
    expect(pearson([1, 2, 3], [2, 4, 6])).toBe(1);
    expect(pearson([1, 2, 3], [3, 2, 1])).toBe(-1);
    expect(pearson([1, 2], [1, 2])).toBeNull();
    expect(pearson([2, 2, 2], [1, 2, 3])).toBeNull();
  });
});

/** 같은 시나리오를 두 저장소에서 돌린다 (PostgreSQL은 TEST_DATABASE_URL이 있을 때만) */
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

describe.each(stores)('설문 API (%s store)', (_name, makeStore, reset) => {
  let store: Store;
  let app: ReturnType<typeof createApp>;
  /** 다음 가입자의 그룹 */
  let nextGroup: StudyGroup = 'A';

  beforeEach(async () => {
    await reset?.();
    await store?.close();
    store = makeStore();
    const service = new BFiveService(store, new MockPersonaEngine(), makeCardWriter(), {
      mockReplyDelayMs: 0,
      assignGroup: () => nextGroup,
    });
    app = createApp(service, new TokenSigner('test-secret'), { adminPassword: ADMIN_PASSWORD });
  });

  afterAll(async () => {
    await store?.close();
  });

  async function member(group: StudyGroup, nickname: string) {
    nextGroup = group;
    return onboard(app, nickname);
  }
  const yes = (auth: Record<string, string>, targetId: string) =>
    request(app).post('/api/swipes').set(auth).send({ targetId, liked: true }).expect(201);
  const status = (auth: Record<string, string>, roomId: string) => request(app).get(`/api/rooms/${roomId}/survey`).set(auth);
  const answer = (auth: Record<string, string>, roomId: string, body: object) =>
    request(app).post(`/api/rooms/${roomId}/survey`).set(auth).send(body);
  const send = (auth: Record<string, string>, roomId: string, text: string) =>
    request(app).post(`/api/rooms/${roomId}/messages`).set(auth).send({ text }).expect(201);

  it('가입하면 그룹이 정해지고, 본인 응답에만 담긴다', async () => {
    const a = await member('A', '설문 수달');
    expect(a.user).toMatchObject({ group: 'A' });
    const me = await request(app).get('/api/me').set(a.auth).expect(200);
    expect(me.body.user.group).toBe('A');
  });

  it('A그룹: 사전 설문 → 토키 대화 → 사후 설문 → 실제 대화 → 메시지 10개 이후 후속 설문 (한 번만)', async () => {
    const a = await member('A', '실험 수달');
    const { body } = await yes(a.auth, FEMALE_MOCKS[0]);
    const roomId = body.room.id as string;
    expect(body.room.mode).toBe('persona');
    expect((await status(a.auth, roomId)).body).toMatchObject({ group: 'A', eligible: true, due: ['pre', 'post'] });

    // 문항을 빠뜨리면 완료할 수 없다
    await answer(a.auth, roomId, { phase: 'pre', q1: 4 }).expect(422);
    // 그 단계에 없는 문항(Q3)은 무시하고 null로 저장한다
    const pre = await answer(a.auth, roomId, { phase: 'pre', q1: 4, q2: 2, q3: 5 }).expect(201);
    expect(pre.body.due).toEqual(['post']);
    await answer(a.auth, roomId, { phase: 'pre', q1: 1, q2: 1 }).expect(409);

    await send(a.auth, roomId, '주말에 뭐 하세요?');
    await answer(a.auth, roomId, { phase: 'post', q1: 2, q2: 4, q3: 5 }).expect(201);
    await request(app).post(`/api/rooms/${roomId}/switch`).set(a.auth).expect(200);

    // 후속 설문은 실제 대화 메시지가 10개 이상 오가야 (가상 프로필은 바로 답장한다)
    await answer(a.auth, roomId, { phase: 'followup', q4: 4 }).expect(409);
    for (let i = 0; i < 4; i++) await send(a.auth, roomId, `실제 메시지 ${i + 1}`);
    let s = (await status(a.auth, roomId)).body;
    expect(s.realMessageCount).toBeLessThan(10);
    expect(s.due).toEqual([]);
    await send(a.auth, roomId, '실제 메시지 5');
    s = (await status(a.auth, roomId)).body;
    expect(s.realMessageCount).toBeGreaterThanOrEqual(10);
    expect(s.due).toEqual(['followup']);
    await answer(a.auth, roomId, { phase: 'followup', q4: 5 }).expect(201);
    expect((await status(a.auth, roomId)).body.due).toEqual([]);
    await answer(a.auth, roomId, { phase: 'followup', q4: 5 }).expect(409);
  });

  it('A그룹: 토키와 먼저 이야기하면 사전 설문은 더 이상 받지 않는다', async () => {
    const a = await member('A', '늦은 수달');
    const { body } = await yes(a.auth, FEMALE_MOCKS[0]);
    await send(a.auth, body.room.id, '안녕하세요');
    expect((await status(a.auth, body.room.id)).body.due).toEqual(['post']);
    await answer(a.auth, body.room.id, { phase: 'pre', q1: 3, q2: 3 }).expect(409);
  });

  it('B그룹: 토키 없이 Yes 하면 바로 실제 대화를 요청하고, 사후 설문만 받는다', async () => {
    const b = await member('B', '비교 수달');
    const { body } = await yes(b.auth, FEMALE_MOCKS[0]);
    const roomId = body.room.id as string;
    // 이 테스트는 응답 지연이 0이라 가상 프로필이 요청 안에서 바로 수락한다 (기본값에서는 잠시 뒤 수락)
    expect(body.room.mode).toBe('real');
    const room = await request(app).get(`/api/rooms/${roomId}`).set(b.auth).expect(200);
    // 토키 첫마디가 없다 (토키를 만나지 않는다)
    expect(room.body.messages.some((m: { sender: string }) => m.sender === 'persona')).toBe(false);
    expect((await status(b.auth, roomId)).body).toMatchObject({ group: 'B', eligible: true, due: ['post'] });
    await answer(b.auth, roomId, { phase: 'pre', q1: 3, q2: 3 }).expect(409);
    // 건너뛰어도 기록은 남고 다음 화면으로 간다 (점수는 null)
    await answer(b.auth, roomId, { phase: 'post', skipped: true, q1: 5 }).expect(201);
    for (let i = 0; i < 6; i++) await send(b.auth, roomId, `실제 메시지 ${i + 1}`);
    // 후속 설문은 B그룹에 띄우지 않는다
    expect((await status(b.auth, roomId)).body.due).toEqual([]);
  });

  it('B그룹은 실제 사람에게도 바로 요청이 가고, 토키와는 대화할 수 없다', async () => {
    nextGroup = 'A';
    const owner = await onboard(app, '받는 곰', 'female');
    const b = await member('B', '보내는 수달');
    const { body } = await yes(b.auth, owner.user.id);
    expect(body.room).toMatchObject({ mode: 'persona' });
    expect(body.room.realRequestedAt).not.toBeNull();
    const sent = await request(app).post(`/api/rooms/${body.room.id}/messages`).set(b.auth).send({ text: '안녕하세요' });
    expect(sent.status).toBe(403);
    expect(sent.body.error.code).toBe('toki_unavailable');
    // 받는 사람은 요청을 보고 수락한다. 받는 사람에게는 설문이 없다
    const list = await request(app).get('/api/rooms').set(owner.auth).expect(200);
    expect(list.body.items.map((r: { id: string }) => r.id)).toContain(body.room.id);
    expect((await status(owner.auth, body.room.id)).body).toMatchObject({ eligible: false, due: [] });
    await request(app).post(`/api/rooms/${body.room.id}/accept`).set(owner.auth).expect(200);
  });

  it('B그룹이 연 방은 바로 요청한 방으로 표시되고, 전환 알림에 토키 이야기가 없다', async () => {
    nextGroup = 'A';
    const owner = await onboard(app, '받는 곰', 'female');
    const kind = (res: { body: { messages: { kind?: string; text: string }[] } }) => res.body.messages.find((m) => m.kind === 'transition')?.text ?? '';

    const b = await member('B', '보내는 수달');
    const direct = (await yes(b.auth, owner.user.id)).body.room;
    expect(direct.direct).toBe(true);
    const list = await request(app).get('/api/rooms').set(owner.auth).expect(200);
    expect(list.body.items[0]).toMatchObject({ id: direct.id, direct: true, role: 'partner' });
    // 받는 사람에게 보이는 메시지가 없다 (토키 대화가 없으므로): 화면은 direct를 보고 안내를 바꾼다
    const preview = await request(app).get(`/api/rooms/${direct.id}`).set(owner.auth).expect(200);
    expect(preview.body.messages).toEqual([]);
    const started = await request(app).post(`/api/rooms/${direct.id}/accept`).set(owner.auth).expect(200);
    expect(kind(started)).toContain('실제 상대와의 대화');
    expect(kind(started)).not.toContain('토키');

    // A그룹이 연 방은 토키 대화가 있고, 전환 알림도 그대로다
    const a = await member('A', '토키 수달');
    const toki = (await yes(a.auth, owner.user.id)).body.room;
    expect(toki.direct).toBe(false);
    await request(app).post(`/api/rooms/${toki.id}/switch`).set(a.auth).expect(200);
    const startedA = await request(app).post(`/api/rooms/${toki.id}/accept`).set(owner.auth).expect(200);
    expect(kind(startedA)).toContain('AI 토키 대화');
  });

  it('탈퇴해도 설문 응답과 매칭 순번은 그대로다', async () => {
    nextGroup = 'A';
    const owner = await onboard(app, '받는 곰', 'female');
    const b = await member('B', '세번 수달');
    const first = (await yes(b.auth, owner.user.id)).body.room.id as string;
    await answer(b.auth, first, { phase: 'post', q1: 2, q2: 4, q3: 4 }).expect(201);
    await yes(b.auth, FEMALE_MOCKS[0]);
    await yes(b.auth, FEMALE_MOCKS[1]);

    // 첫 상대가 탈퇴한다: 응답은 남고, 방이 남아 있으니 네 번째 매칭은 여전히 설문 대상이 아니다
    await request(app).delete('/api/me').set(owner.auth).expect(204);
    expect((await store.listSurveyResponses(null)).map((r) => r.matchId)).toEqual([first]);
    const fourth = (await yes(b.auth, FEMALE_MOCKS[2])).body.room.id as string;
    expect((await status(b.auth, fourth)).body).toMatchObject({ eligible: false, due: [] });

    // 응답한 사람이 탈퇴해도 응답은 남는다 (집계에 그대로 들어간다)
    await request(app).delete('/api/me').set(b.auth).expect(204);
    expect((await store.listSurveyResponses(null)).map((r) => r.matchId)).toEqual([first]);
    expect((await store.listMatchMessageCounts(null)).length).toBe(4);
  });

  it('설문은 처음 3번의 매칭에서만 (나간 방도 센다)', async () => {
    const b = await member('B', '세번 수달');
    const rooms: string[] = [];
    for (const target of FEMALE_MOCKS) {
      const { body } = await yes(b.auth, target);
      rooms.push(body.room.id);
    }
    await request(app).post(`/api/rooms/${rooms[0]}/leave`).set(b.auth).expect(204);
    for (const id of rooms.slice(1, 3)) expect((await status(b.auth, id)).body.eligible).toBe(true);
    const fourth = (await status(b.auth, rooms[3])).body;
    expect(fourth).toMatchObject({ eligible: false, due: [] });
    await answer(b.auth, rooms[3], { phase: 'post', q1: 3, q2: 3, q3: 3 }).expect(409);
  });

  it('관리자 집계: 로그인 + 비밀번호가 맞을 때만, 기간 필터와 그룹·단계별 결과', async () => {
    const a = await member('A', '집계 수달');
    const b = await member('B', '집계 토끼');
    const ra = (await yes(a.auth, FEMALE_MOCKS[0])).body.room.id;
    await answer(a.auth, ra, { phase: 'pre', q1: 5, q2: 1 }).expect(201);
    await answer(a.auth, ra, { phase: 'post', q1: 1, q2: 5, q3: 4 }).expect(201);
    await request(app).post(`/api/rooms/${ra}/switch`).set(a.auth).expect(200);
    const rb = (await yes(b.auth, FEMALE_MOCKS[1])).body.room.id;
    await answer(b.auth, rb, { phase: 'post', skipped: true }).expect(201);

    // 로그인하지 않으면 비밀번호가 맞아도 401
    await request(app).get('/api/admin/survey/summary').set('X-Admin-Password', ADMIN_PASSWORD).expect(401);
    // 로그인했어도 비밀번호가 없거나 틀리면 403 (로그아웃시키지 않게 401과 구분)
    await request(app).get('/api/admin/survey/summary').set(a.auth).expect(403);
    const wrong = await request(app).get('/api/admin/survey/summary').set(a.auth).set('X-Admin-Password', '0000').expect(403);
    expect(wrong.body.error.code).toBe('wrong_admin_password');
    const { body } = await request(app).get('/api/admin/survey/summary?range=7d').set(a.auth).set('X-Admin-Password', ADMIN_PASSWORD).expect(200);
    expect(body.range).toBe('7d');
    expect(body.prePost.pre).toEqual({ q1r: { mean: 1, n: 1 }, q2: { mean: 1, n: 1 } });
    expect(body.prePost.post).toEqual({ q1r: { mean: 5, n: 1 }, q2: { mean: 5, n: 1 } });
    expect(body.postByGroup.B.q1r).toEqual({ mean: null, n: 0 });
    expect(body.messages.A.matches).toBe(1);
    expect(body.messages.B.matches).toBe(1);
    expect(body.responses).toContainEqual({ group: 'B', phase: 'post', total: 1, skipped: 1, skipRate: 1 });
    await request(app).get('/api/admin/survey/summary?range=1y').set(a.auth).set('X-Admin-Password', ADMIN_PASSWORD).expect(400);
  });

  it('관리자 비밀번호를 5번 틀리면 15분 동안 맞는 비밀번호도 막는다', async () => {
    const a = await member('A', '잠금 수달');
    for (let i = 0; i < 5; i++) await request(app).get('/api/admin/survey/summary').set(a.auth).set('X-Admin-Password', `000${i}`).expect(403);
    const blocked = await request(app).get('/api/admin/survey/summary').set(a.auth).set('X-Admin-Password', ADMIN_PASSWORD).expect(429);
    expect(blocked.body.error.code).toBe('too_many_attempts');
    expect(blocked.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    // 다른 사람은 그대로 시도할 수 있다
    const b = await member('B', '잠금 토끼');
    await request(app).get('/api/admin/survey/summary').set(b.auth).set('X-Admin-Password', ADMIN_PASSWORD).expect(200);
  });

  it('관리자 비밀번호를 넘기지 않으면 관리자 API는 없다', async () => {
    const closed = createApp(new BFiveService(store, new MockPersonaEngine(), makeCardWriter()), new TokenSigner('test-secret'));
    const a = await member('A', '닫힘 수달');
    await request(closed).get('/api/admin/survey/summary').set(a.auth).set('X-Admin-Password', ADMIN_PASSWORD).expect(404);
  });
});
