import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { TokenSigner } from '../src/auth.js';
import { decidePartnerStudyGroup, decideStudyGroup, dueSurveyPhases, isSurveyEligible, pearson, POST_MESSAGE_THRESHOLD, reverseScore, summarizeSurvey, type StudyGroup } from '../src/domain/survey.js';
import { MockPersonaEngine } from '../src/persona/engine.js';
import { BFiveService } from '../src/service.js';
import { MemoryStore } from '../src/store/memoryStore.js';
import { PgStore } from '../src/store/pgStore.js';
import type { Store } from '../src/store/store.js';
import { makeCardWriter, onboard } from './helpers.js';

/** 가상 프로필 (여성) — 테스트 사용자는 남성으로 가입한다 */
const MOCK = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const FEMALE_MOCKS = [3, 4, 6, 8].map(MOCK);
/** 가상 프로필 (남성) — 여성으로 가입한 테스트 사용자용 */
const MALE_MOCKS = [1, 2, 5, 7].map(MOCK);
const ADMIN_PASSWORD = '0820';

describe('설문 도메인 규칙', () => {
  it('그룹은 매칭에서 한 행동으로 정해진다: AI 대화 없이 요청하면 A, 토키에게 말을 걸면 B, 그 전에는 미정', () => {
    const fresh = { studyGroup: null, personaTurns: 0, realRequestedAt: null };
    expect(decideStudyGroup(fresh)).toBeNull();
    expect(decideStudyGroup({ ...fresh, personaTurns: 1 })).toBe('B');
    expect(decideStudyGroup({ ...fresh, realRequestedAt: new Date() })).toBe('A');
    // 한 번 정해지면 바뀌지 않는다 (A로 요청한 뒤 토키와 이야기해도 A)
    expect(decideStudyGroup({ studyGroup: 'A', personaTurns: 2, realRequestedAt: new Date() })).toBe('A');
    expect(decideStudyGroup({ studyGroup: 'B', personaTurns: 1, realRequestedAt: new Date() })).toBe('B');
  });

  it('Q1은 6 - 점수로 역코딩한다', () => {
    expect([1, 2, 3, 4, 5].map(reverseScore)).toEqual([5, 4, 3, 2, 1]);
  });

  it('받은 사람의 그룹은 본인 행동으로: 토키와 대화하면 B, 대화 없이 수락하는 순간 A, 그 전에는 미정', () => {
    const fresh = { partnerStudyGroup: null, partnerPersonaTurns: 0 };
    expect(decidePartnerStudyGroup(fresh, false)).toBeNull();
    expect(decidePartnerStudyGroup({ ...fresh, partnerPersonaTurns: 1 }, false)).toBe('B');
    expect(decidePartnerStudyGroup(fresh, true)).toBe('A');
    expect(decidePartnerStudyGroup({ ...fresh, partnerPersonaTurns: 3 }, true)).toBe('B');
    // 한 번 정해지면 바뀌지 않는다
    expect(decidePartnerStudyGroup({ partnerStudyGroup: 'A', partnerPersonaTurns: 2 }, false)).toBe('A');
  });

  it('설문 대상: 내 역할의 처음 3번, 가상 프로필과 가상 프로필이 연 매칭은 제외', () => {
    const real = { isMock: false, initiatorIsMock: false };
    expect(isSurveyEligible({ ...real, matchIndex: 2 })).toBe(true);
    expect(isSurveyEligible({ ...real, matchIndex: 3 })).toBe(false);
    // 받은 사람: 아직 요청을 받지 않았으면 순번이 없다
    expect(isSurveyEligible({ ...real, matchIndex: null })).toBe(false);
    expect(isSurveyEligible({ isMock: true, initiatorIsMock: true, matchIndex: 0 })).toBe(false);
    expect(isSurveyEligible({ isMock: false, initiatorIsMock: true, matchIndex: 0 })).toBe(false);
  });

  it('띄울 단계: 사전은 대화하기를 누를 때(요청 전), 사후는 내가 보낸 실제 메시지 3개부터, 후속은 B 매칭에서 두 사람 합 10개부터', () => {
    const persona = { mode: 'persona' as const, group: null, requested: false };
    const base = { eligible: true, recorded: [], role: 'initiator' as const, room: persona, realMessageCount: 0, myRealMessageCount: 0 };
    expect(POST_MESSAGE_THRESHOLD).toBe(3);
    // 토키와 대화했든 안 했든, 요청 전에는 사전 설문만 띄운다
    expect(dueSurveyPhases(base)).toEqual(['pre']);
    expect(dueSurveyPhases({ ...base, room: { ...persona, group: 'B' } })).toEqual(['pre']);
    // 요청한 뒤에는 사전 설문을 받지 않는다 (상대가 수락하기 전이라도)
    expect(dueSurveyPhases({ ...base, room: { ...persona, group: 'A', requested: true } })).toEqual([]);
    const real = (group: StudyGroup) => ({ mode: 'real' as const, group, requested: true });
    // 사후 설문: 내가 보낸 메시지만 센다 (상대 메시지가 많아도 내 메시지가 2개면 아직)
    expect(dueSurveyPhases({ ...base, recorded: ['pre'], room: real('A'), realMessageCount: 8, myRealMessageCount: 2 })).toEqual([]);
    expect(dueSurveyPhases({ ...base, recorded: ['pre'], room: real('A'), realMessageCount: 3, myRealMessageCount: 3 })).toEqual(['post']);
    // 후속 설문: B 매칭에서만, 두 사람 합 10개부터
    expect(dueSurveyPhases({ ...base, recorded: ['pre', 'post'], room: real('B'), realMessageCount: 9, myRealMessageCount: 5 })).toEqual([]);
    expect(dueSurveyPhases({ ...base, recorded: ['pre', 'post'], room: real('B'), realMessageCount: 10, myRealMessageCount: 5 })).toEqual(['followup']);
    expect(dueSurveyPhases({ ...base, recorded: ['pre'], room: real('B'), realMessageCount: 10, myRealMessageCount: 5 })).toEqual(['post', 'followup']);
    // A 매칭은 토키 소재를 묻는 후속 설문이 없다
    expect(dueSurveyPhases({ ...base, recorded: ['pre', 'post'], room: real('A'), realMessageCount: 30, myRealMessageCount: 15 })).toEqual([]);
    expect(dueSurveyPhases({ ...base, eligible: false })).toEqual([]);
  });

  it('받은 사람이 띄울 단계: 사전은 요청을 받은 뒤 수락 전, 사후·후속은 요청한 사람과 같은 기준 (그룹은 본인 것)', () => {
    const pending = { mode: 'persona' as const, group: null, requested: true };
    const base = { eligible: true, recorded: [], role: 'partner' as const, room: pending, realMessageCount: 0, myRealMessageCount: 0 };
    // 요청을 받기 전에는 없다. 받은 뒤에는 토키와 대화했든 안 했든 수락 전까지 사전 설문
    expect(dueSurveyPhases({ ...base, room: { ...pending, requested: false } })).toEqual([]);
    expect(dueSurveyPhases(base)).toEqual(['pre']);
    expect(dueSurveyPhases({ ...base, room: { ...pending, group: 'B' } })).toEqual(['pre']);
    const real = (group: StudyGroup | null) => ({ mode: 'real' as const, group, requested: true });
    // 수락한 뒤에는 사전 설문을 받지 않는다
    expect(dueSurveyPhases({ ...base, room: real('A') })).toEqual([]);
    expect(dueSurveyPhases({ ...base, recorded: ['pre'], room: real('A'), realMessageCount: 9, myRealMessageCount: 3 })).toEqual(['post']);
    expect(dueSurveyPhases({ ...base, recorded: ['pre', 'post'], room: real('A'), realMessageCount: 30, myRealMessageCount: 15 })).toEqual([]);
    expect(dueSurveyPhases({ ...base, recorded: ['pre', 'post'], room: real('B'), realMessageCount: 10, myRealMessageCount: 5 })).toEqual(['followup']);
    // 이 기능 전에 수락된 방(받은 사람의 그룹이 없는 실제 대화)은 설문하지 않는다
    expect(dueSurveyPhases({ ...base, room: real(null), realMessageCount: 30, myRealMessageCount: 15 })).toEqual([]);
  });

  it('집계: 그룹은 매칭에서 가져오고, 건너뛴 응답은 평균에서 빼며, 건너뛰기 비율은 단계별로 낸다', () => {
    const at = new Date();
    const row = (group: StudyGroup | null, phase: 'pre' | 'post' | 'followup', q: Partial<Record<'q1' | 'q2' | 'q3' | 'q4', number>>, skipped = false) => ({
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
        row('B', 'pre', { q1: 5, q2: 1 }),
        row('B', 'pre', { q1: 4, q2: 2 }),
        row('B', 'pre', {}, true),
        row('B', 'post', { q1: 2, q2: 4, q3: 4 }),
        row('A', 'pre', { q1: 3, q2: 3 }),
        row('A', 'post', { q1: 4, q2: 2, q3: 3 }),
        row('B', 'followup', { q4: 5 }),
        row(null, 'pre', { q1: 1, q2: 5 }), // 사전 설문만 하고 나간 매칭: 그룹 통계에서 빠진다
      ],
      [
        { matchId: '1', group: 'B', realStarted: true, realMessageCount: 12, personaTurns: 2, createdAt: at },
        { matchId: '2', group: 'B', realStarted: true, realMessageCount: 4, personaTurns: 1, createdAt: at },
        { matchId: '3', group: 'B', realStarted: false, realMessageCount: 0, personaTurns: 1, createdAt: at },
        { matchId: '4', group: 'A', realStarted: true, realMessageCount: 3, personaTurns: 0, createdAt: at },
        { matchId: '5', group: null, realStarted: false, realMessageCount: 0, personaTurns: 0, createdAt: at },
      ],
    );
    expect(s.choice).toEqual({ A: 1, B: 3, undecided: 1 });
    // 사전 Q1 원점수 5, 4 → 역코딩 1, 2 → 평균 1.5
    expect(s.prePost.B.pre).toEqual({ q1r: { mean: 1.5, n: 2 }, q2: { mean: 1.5, n: 2 } });
    expect(s.prePost.B.post).toEqual({ q1r: { mean: 4, n: 1 }, q2: { mean: 4, n: 1 } });
    expect(s.prePost.A.pre).toEqual({ q1r: { mean: 3, n: 1 }, q2: { mean: 3, n: 1 } });
    expect(s.postByGroup.A).toEqual({ q1r: { mean: 2, n: 1 }, q2: { mean: 2, n: 1 }, q3: { mean: 3, n: 1 } });
    expect(s.followupQ4).toEqual({ mean: 5, n: 1 });
    // 실제 대화를 시작한 매칭만 평균에 넣는다
    expect(s.messages).toEqual({ A: { matches: 1, mean: 3 }, B: { matches: 2, mean: 8 } });
    expect(s.responses.find((r) => r.group === 'B' && r.phase === 'pre')).toEqual({ group: 'B', phase: 'pre', total: 3, skipped: 1, skipRate: 0.333 });
    expect(s.responses.find((r) => r.group === 'A' && r.phase === 'pre')).toMatchObject({ total: 1 });
    expect(s.responses.find((r) => r.group === 'A' && r.phase === 'followup')).toBeUndefined();
  });

  it('토키 대화 횟수별 점수: post를 그 매치의 대화 횟수로 묶고(A는 0회), 상관계수를 낸다', () => {
    const at = new Date();
    const post = (matchId: string, q1: number, q2: number, q3: number, group: StudyGroup | null = 'B', skipped = false) => ({
      userId: 'u', matchId, group, phase: 'post' as const, q1: skipped ? null : q1, q2: skipped ? null : q2, q3: skipped ? null : q3, q4: null, skipped, createdAt: at,
    });
    const match = (matchId: string, personaTurns: number, group: StudyGroup | null = 'B') => ({ matchId, group, realStarted: true, realMessageCount: 0, personaTurns, createdAt: at });
    const s = summarizeSurvey(
      'all',
      null,
      [
        post('a0', 5, 1, 2, 'A'), // A: 0회 묶음 (Q1 역코딩 1, Q2 1, Q3 2)
        post('a1', 5, 1, 2, 'A'), // A: 요청한 뒤 토키와 이야기했어도 0회로 본다
        post('m1', 4, 2, 3), // 1회
        post('m3', 3, 3, 3), // 3회
        post('m5a', 1, 5, 5), // 5회
        post('m5b', 2, 4, 5), // 5회
        post('m5c', 1, 1, 1, 'B', true), // 건너뜀: 빠진다
        post('u', 1, 5, 5, null), // 그룹 미정: 빠진다
        post('gone', 1, 5, 5), // 기간 밖 매치(목록에 없음): 빠진다
      ],
      [match('a0', 0, 'A'), match('a1', 2, 'A'), match('m1', 1), match('m3', 3), match('m5a', 5), match('m5b', 5), match('m5c', 5), match('u', 0, null)],
    );
    const { buckets, trend } = s.turnsEffect;
    expect(buckets.map((b) => b.turns)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(buckets[0]).toEqual({ turns: 0, q1r: { mean: 1, n: 2 }, q2: { mean: 1, n: 2 }, q3: { mean: 2, n: 2 } });
    expect(buckets[2].q2).toEqual({ mean: null, n: 0 });
    expect(buckets[5]).toEqual({ turns: 5, q1r: { mean: 4.5, n: 2 }, q2: { mean: 4.5, n: 2 }, q3: { mean: 5, n: 2 } });
    expect(trend.n).toBe(6);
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

  beforeEach(async () => {
    await reset?.();
    await store?.close();
    store = makeStore();
    const service = new BFiveService(store, new MockPersonaEngine(), makeCardWriter(), { mockReplyDelayMs: 0 });
    app = createApp(service, new TokenSigner('test-secret'), { adminPassword: ADMIN_PASSWORD });
  });

  afterAll(async () => {
    await store?.close();
  });

  const member = (nickname: string) => onboard(app, nickname);
  const yes = (auth: Record<string, string>, targetId: string) =>
    request(app).post('/api/swipes').set(auth).send({ targetId, liked: true }).expect(201);
  const status = (auth: Record<string, string>, roomId: string) => request(app).get(`/api/rooms/${roomId}/survey`).set(auth);
  const answer = (auth: Record<string, string>, roomId: string, body: object) =>
    request(app).post(`/api/rooms/${roomId}/survey`).set(auth).send(body);
  const send = (auth: Record<string, string>, roomId: string, text: string) =>
    request(app).post(`/api/rooms/${roomId}/messages`).set(auth).send({ text }).expect(201);
  const switchToReal = (auth: Record<string, string>, roomId: string) => request(app).post(`/api/rooms/${roomId}/switch`).set(auth).expect(200);

  it('가입할 때는 그룹을 정하지 않는다 (응답에도 없다)', async () => {
    const a = await member('설문 수달');
    expect(a.user).not.toHaveProperty('group');
    const me = await request(app).get('/api/me').set(a.auth).expect(200);
    expect(me.body.user).not.toHaveProperty('group');
  });

  it('Yes 하면 누구나 토키 방이 열리고, 설문은 아직 띄우지 않는다 (사전 설문은 대화하기를 누를 때)', async () => {
    const m = await member('처음 수달');
    const { body } = await yes(m.auth, FEMALE_MOCKS[0]);
    expect(body.room).toMatchObject({ mode: 'persona', realRequestedAt: null });
    // 토키 첫마디가 있다 (모두 토키와 대화할 수 있다)
    const room = await request(app).get(`/api/rooms/${body.room.id}`).set(m.auth).expect(200);
    expect(room.body.messages.some((x: { sender: string }) => x.sender === 'persona')).toBe(true);
    // 'pre'는 요청 전이면 언제든 받을 수 있다. 화면은 '대화하기'를 누를 때 띄운다
    expect((await status(m.auth, body.room.id)).body).toMatchObject({ group: null, eligible: true, due: ['pre'] });
  });

  it('B: 토키와 대화 → 대화하기에서 사전 설문 → 내 실제 메시지 3개 뒤 사후 설문 → 두 사람 합 10개 뒤 후속 설문 (한 번만)', async () => {
    const b = await member('실험 수달');
    const roomId = (await yes(b.auth, FEMALE_MOCKS[0])).body.room.id as string;
    await send(b.auth, roomId, '주말에 뭐 하세요?');
    expect((await status(b.auth, roomId)).body).toMatchObject({ group: 'B', due: ['pre'] });

    // 문항을 빠뜨리면 완료할 수 없다
    await answer(b.auth, roomId, { phase: 'pre', q1: 4 }).expect(422);
    // 그 단계에 없는 문항(Q3)은 무시하고 null로 저장한다
    const pre = await answer(b.auth, roomId, { phase: 'pre', q1: 4, q2: 2, q3: 5 }).expect(201);
    expect(pre.body).toMatchObject({ group: 'B', due: [] });
    await answer(b.auth, roomId, { phase: 'pre', q1: 1, q2: 1 }).expect(409);
    // 사후 설문은 아직 (실제 대화 전)
    await answer(b.auth, roomId, { phase: 'post', q1: 2, q2: 4, q3: 5 }).expect(409);
    await switchToReal(b.auth, roomId);

    // 사후 설문은 내가 실제 메시지를 3개 보내야 (가상 상대의 인사·답장은 세지 않는다)
    for (let i = 1; i <= 2; i++) {
      await send(b.auth, roomId, `실제 메시지 ${i}`);
      const s = (await status(b.auth, roomId)).body;
      expect(s.myRealMessageCount).toBe(i);
      expect(s.realMessageCount).toBeGreaterThan(i); // 상대 답장도 있지만 사후 설문 기준에는 들어가지 않는다
      expect(s.due).toEqual([]);
    }
    await answer(b.auth, roomId, { phase: 'post', q1: 2, q2: 4, q3: 5 }).expect(409);
    await send(b.auth, roomId, '실제 메시지 3');
    let s = (await status(b.auth, roomId)).body;
    expect(s.myRealMessageCount).toBe(POST_MESSAGE_THRESHOLD);
    expect(s.due).toEqual(['post']);
    await answer(b.auth, roomId, { phase: 'post', q1: 2, q2: 4, q3: 5 }).expect(201);

    // 후속 설문은 실제 대화 메시지가 10개 이상 오가야
    await answer(b.auth, roomId, { phase: 'followup', q4: 4 }).expect(409);
    for (let i = 4; ; i++) {
      s = (await status(b.auth, roomId)).body;
      if (s.realMessageCount >= 10) break;
      expect(s.due).toEqual([]);
      await send(b.auth, roomId, `실제 메시지 ${i}`);
    }
    expect(s).toMatchObject({ group: 'B', due: ['followup'] });
    await answer(b.auth, roomId, { phase: 'followup', q4: 5 }).expect(201);
    expect((await status(b.auth, roomId)).body.due).toEqual([]);
    await answer(b.auth, roomId, { phase: 'followup', q4: 5 }).expect(409);
  });

  it('A: 토키와 대화하지 않고 바로 대화하기를 누르면 A (사전·사후 설문, 후속 설문 없음)', async () => {
    const a = await member('비교 수달');
    const roomId = (await yes(a.auth, FEMALE_MOCKS[0])).body.room.id as string;
    // 사전 설문은 '대화하기' 직전에 받는다. 아직 그룹은 미정
    // 건너뛰어도 기록은 남고 다음 화면으로 간다 (점수는 null)
    const pre = await answer(a.auth, roomId, { phase: 'pre', skipped: true, q1: 5 }).expect(201);
    expect(pre.body.group).toBeNull();
    // 이 테스트는 응답 지연이 0이라 가상 프로필이 요청 안에서 바로 수락한다 (기본값에서는 잠시 뒤 수락)
    const switched = await switchToReal(a.auth, roomId);
    expect(switched.body.room.mode).toBe('real');
    expect((await status(a.auth, roomId)).body).toMatchObject({ group: 'A', due: [] });
    for (let i = 0; i < 6; i++) await send(a.auth, roomId, `실제 메시지 ${i + 1}`);
    // 토키와 대화하지 않은 방이라 가상 상대도 토키 이야기를 꺼내지 않는다
    const msgs = (await request(app).get(`/api/rooms/${roomId}`).set(a.auth).expect(200)).body.messages as { sender: string; text: string }[];
    const replies = msgs.filter((m) => m.sender === 'partner').map((m) => m.text);
    expect(replies[0]).toContain('프로필 보고 먼저 말 걸어 주셔서');
    expect(replies.some((t) => t.includes('토키'))).toBe(false);
    const s = (await status(a.auth, roomId)).body;
    expect(s.realMessageCount).toBeGreaterThanOrEqual(10);
    // 사후 설문은 A도 받는다. 후속 설문(토키 소재 활용)은 A 매칭에 띄우지 않는다
    expect(s).toMatchObject({ group: 'A', due: ['post'] });
    await answer(a.auth, roomId, { phase: 'post', q1: 3, q2: 3, q3: 3 }).expect(201);
    expect((await status(a.auth, roomId)).body.due).toEqual([]);
    await answer(a.auth, roomId, { phase: 'followup', q4: 3 }).expect(409);
  });

  it('성별과 상관없이 같은 규칙: 여성 회원도 토키 없이 요청하면 A, 토키와 대화하면 B', async () => {
    const she = await onboard(app, '여성 토끼', 'female');
    const direct = (await yes(she.auth, MALE_MOCKS[0])).body.room.id as string;
    const toki = (await yes(she.auth, MALE_MOCKS[1])).body.room.id as string;
    expect((await status(she.auth, direct)).body).toMatchObject({ group: null, eligible: true, due: ['pre'] });
    await answer(she.auth, direct, { phase: 'pre', q1: 3, q2: 3 }).expect(201);
    await switchToReal(she.auth, direct);
    expect((await status(she.auth, direct)).body.group).toBe('A');
    await send(she.auth, toki, '안녕하세요');
    expect((await status(she.auth, toki)).body).toMatchObject({ group: 'B', due: ['pre'] });
    await switchToReal(she.auth, toki);
    for (let i = 0; i < 5; i++) await send(she.auth, toki, `실제 메시지 ${i + 1}`);
    expect((await status(she.auth, toki)).body).toMatchObject({ group: 'B', due: ['post', 'followup'] });
  });

  it('A로 정해진 뒤 수락을 기다리며 토키와 이야기해도 A로 남는다 (실제 사람에게 요청)', async () => {
    const owner = await onboard(app, '받는 곰', 'female');
    const a = await member('보내는 수달');
    const roomId = (await yes(a.auth, owner.user.id)).body.room.id as string;
    const switched = await switchToReal(a.auth, roomId);
    expect(switched.body.room).toMatchObject({ mode: 'persona' });
    expect(switched.body.room.realRequestedAt).not.toBeNull();
    // 토키와의 대화는 막지 않는다 ('대화하기' 뒤에도 모의 대화 가능)
    await send(a.auth, roomId, '기다리는 동안 토키에게');
    // 요청한 뒤에는 사전 설문을 받지 않는다
    expect((await status(a.auth, roomId)).body).toMatchObject({ group: 'A', due: [] });
    await answer(a.auth, roomId, { phase: 'pre', q1: 3, q2: 3 }).expect(409);
    // 받은 사람의 그룹은 따로다: 아직 미정이고, 수락하기 전에 사전 설문을 받는다
    expect((await status(owner.auth, roomId)).body).toMatchObject({ group: null, eligible: true, due: ['pre'] });
    await request(app).post(`/api/rooms/${roomId}/accept`).set(owner.auth).expect(200);
    expect((await status(a.auth, roomId)).body.group).toBe('A');
  });

  describe('요청을 받은 사람의 설문', () => {
    const accept = (auth: Record<string, string>, roomId: string) => request(app).post(`/api/rooms/${roomId}/accept`).set(auth).expect(200);
    /** 여성 회원 owner에게 남성 회원이 Yes → (토키와 대화) → 대화하기로 요청 */
    async function requestFrom(nickname: string, ownerId: string, talkFirst = false) {
      const m = await member(nickname);
      const roomId = (await yes(m.auth, ownerId)).body.room.id as string;
      if (talkFirst) await send(m.auth, roomId, '주말에 뭐 하세요?');
      await switchToReal(m.auth, roomId);
      return { ...m, roomId };
    }

    it('B: 요청한 사람의 토키와 대화 → 수락할 때 사전 → 내 실제 메시지 3개 뒤 사후 → 두 사람 합 10개 뒤 후속', async () => {
      const owner = await onboard(app, '받는 곰', 'female');
      // 요청하기 전에는 받은 사람에게 방이 보이지 않으므로 설문도 없다
      const sender = await member('보내는 수달');
      const roomId = (await yes(sender.auth, owner.user.id)).body.room.id as string;
      await answer(owner.auth, roomId, { phase: 'pre', q1: 3, q2: 3 }).expect(404);
      await switchToReal(sender.auth, roomId);
      expect((await status(owner.auth, roomId)).body).toMatchObject({ role: 'partner', group: null, eligible: true, due: ['pre'] });
      expect((await status(sender.auth, roomId)).body.role).toBe('initiator');

      // 요청한 사람의 토키와 대화하면 받은 사람의 그룹은 B. 요청한 사람의 그룹(A)은 그대로
      await send(owner.auth, roomId, '어떤 분인지 궁금해요');
      expect((await status(owner.auth, roomId)).body).toMatchObject({ group: 'B', due: ['pre'] });
      expect((await status(sender.auth, roomId)).body).toMatchObject({ group: 'A', due: [] });
      await answer(owner.auth, roomId, { phase: 'pre', q1: 4 }).expect(422);
      await answer(owner.auth, roomId, { phase: 'pre', q1: 4, q2: 2 }).expect(201);
      await answer(owner.auth, roomId, { phase: 'pre', q1: 1, q2: 1 }).expect(409);
      await accept(owner.auth, roomId);

      // 사후 설문: 상대가 많이 보내도 내 메시지가 3개여야 한다
      for (let i = 0; i < 5; i++) await send(sender.auth, roomId, `보낸 사람 메시지 ${i + 1}`);
      await send(owner.auth, roomId, '내 메시지 1');
      await send(owner.auth, roomId, '내 메시지 2');
      expect((await status(owner.auth, roomId)).body).toMatchObject({ myRealMessageCount: 2, due: [] });
      await send(owner.auth, roomId, '내 메시지 3');
      expect((await status(owner.auth, roomId)).body.due).toEqual(['post']);
      await answer(owner.auth, roomId, { phase: 'post', q1: 2, q2: 4, q3: 5 }).expect(201);
      // 두 사람 합 8개: 후속은 아직
      await answer(owner.auth, roomId, { phase: 'followup', q4: 4 }).expect(409);
      await send(sender.auth, roomId, '보낸 사람 메시지 6');
      await send(owner.auth, roomId, '내 메시지 4');
      expect((await status(owner.auth, roomId)).body).toMatchObject({ group: 'B', realMessageCount: 10, due: ['followup'] });
      await answer(owner.auth, roomId, { phase: 'followup', q4: 5 }).expect(201);
      expect((await status(owner.auth, roomId)).body.due).toEqual([]);
      // 요청한 사람은 A라서 후속 설문이 없다 (사후는 자기 메시지 3개가 넘었으니 받는다)
      expect((await status(sender.auth, roomId)).body).toMatchObject({ group: 'A', due: ['post'] });
    });

    it('A: 토키와 대화하지 않고 수락하면 A (요청한 사람이 토키와 대화했어도), 후속 설문 없음', async () => {
      const owner = await onboard(app, '받는 곰', 'female');
      const sender = await requestFrom('보내는 수달', owner.user.id, true);
      await answer(owner.auth, sender.roomId, { phase: 'pre', q1: 5, q2: 1 }).expect(201);
      expect((await status(owner.auth, sender.roomId)).body.group).toBeNull();
      await accept(owner.auth, sender.roomId);
      expect((await status(owner.auth, sender.roomId)).body).toMatchObject({ group: 'A', due: [] });
      expect((await status(sender.auth, sender.roomId)).body.group).toBe('B');
      for (let i = 0; i < 5; i++) {
        await send(owner.auth, sender.roomId, `내 메시지 ${i + 1}`);
        await send(sender.auth, sender.roomId, `보낸 사람 메시지 ${i + 1}`);
      }
      expect((await status(owner.auth, sender.roomId)).body).toMatchObject({ group: 'A', realMessageCount: 10, due: ['post'] });
      await answer(owner.auth, sender.roomId, { phase: 'followup', q4: 3 }).expect(409);
      // 요청한 사람은 B라서 사후와 후속을 모두 받는다
      expect((await status(sender.auth, sender.roomId)).body.due).toEqual(['post', 'followup']);
    });

    it('처음 3번의 받은 요청에서만: 내가 연 매칭과 따로 세고, 거절한 요청도 센다', async () => {
      const owner = await onboard(app, '받는 곰', 'female');
      // 내가 연 매칭 3개를 다 썼어도 받은 요청은 따로 센다
      const opened: string[] = [];
      for (const target of MALE_MOCKS) opened.push((await yes(owner.auth, target)).body.room.id);
      expect((await status(owner.auth, opened[2])).body.eligible).toBe(true);
      expect((await status(owner.auth, opened[3])).body.eligible).toBe(false);

      const senders = [];
      for (let i = 0; i < 4; i++) senders.push(await requestFrom(`보내는 수달 ${i + 1}`, owner.user.id));
      await request(app).post(`/api/rooms/${senders[0].roomId}/decline`).set(owner.auth).expect(204);
      for (const s of senders.slice(1, 3)) expect((await status(owner.auth, s.roomId)).body).toMatchObject({ eligible: true, due: ['pre'] });
      expect((await status(owner.auth, senders[3].roomId)).body).toMatchObject({ eligible: false, due: [] });
      await answer(owner.auth, senders[3].roomId, { phase: 'pre', q1: 3, q2: 3 }).expect(409);
    });

    it('관리자 집계는 역할별로 따로: 받은 사람의 응답·그룹·토키 대화 횟수', async () => {
      const owner = await onboard(app, '받는 곰', 'female');
      const other = await onboard(app, '받는 토끼', 'female');
      // 받은 사람 B: 토키와 2번 대화 → 사전 → 수락 → 내 메시지 3개 → 사후
      const s1 = await requestFrom('보내는 수달 1', owner.user.id);
      await send(owner.auth, s1.roomId, '어떤 분인지 궁금해요');
      await send(owner.auth, s1.roomId, '주말엔 뭐 하세요?');
      await answer(owner.auth, s1.roomId, { phase: 'pre', q1: 5, q2: 1 }).expect(201);
      await accept(owner.auth, s1.roomId);
      for (let i = 0; i < 3; i++) await send(owner.auth, s1.roomId, `내 메시지 ${i + 1}`);
      await answer(owner.auth, s1.roomId, { phase: 'post', q1: 1, q2: 5, q3: 4 }).expect(201);
      // 받은 사람 A: 사전 → 토키 없이 수락. 요청한 사람은 토키와 대화하고(B) 사전 설문에 답했다
      const m2 = await member('보내는 수달 2');
      const r2 = (await yes(m2.auth, other.user.id)).body.room.id as string;
      await send(m2.auth, r2, '안녕하세요');
      await answer(m2.auth, r2, { phase: 'pre', q1: 2, q2: 2 }).expect(201);
      await switchToReal(m2.auth, r2);
      await answer(other.auth, r2, { phase: 'pre', q1: 4, q2: 2 }).expect(201);
      await accept(other.auth, r2);
      // 아직 정하지 않은 요청(미정), 요청 전인 매칭(받은 사람 통계에 없다), 가상 프로필이 받은 요청(없다)
      await requestFrom('보내는 수달 3', owner.user.id);
      const m4 = await member('보내는 수달 4');
      await yes(m4.auth, other.user.id);
      const rm = (await yes(m4.auth, FEMALE_MOCKS[0])).body.room.id as string;
      await switchToReal(m4.auth, rm);

      const summary = (role?: string) =>
        request(app)
          .get(`/api/admin/survey/summary?range=7d${role ? `&role=${role}` : ''}`)
          .set(owner.auth)
          .set('X-Admin-Password', ADMIN_PASSWORD);
      const partner = (await summary('partner').expect(200)).body;
      expect(partner.choice).toEqual({ A: 1, B: 1, undecided: 1 });
      expect(partner.prePost.B.pre).toEqual({ q1r: { mean: 1, n: 1 }, q2: { mean: 1, n: 1 } });
      expect(partner.prePost.B.post).toEqual({ q1r: { mean: 5, n: 1 }, q2: { mean: 5, n: 1 } });
      expect(partner.prePost.A.pre).toEqual({ q1r: { mean: 2, n: 1 }, q2: { mean: 2, n: 1 } });
      expect(partner.messages).toEqual({ A: { matches: 1, mean: 0 }, B: { matches: 1, mean: 3 } });
      // 토키 대화 횟수는 받은 사람이 한 횟수(2회)로 묶는다
      expect(partner.turnsEffect.buckets[2].q2).toEqual({ mean: 5, n: 1 });
      expect(partner.turnsEffect.buckets[0].q2.n).toBe(0);

      // 요청한 사람 집계(기본값)에는 받은 사람의 응답이 섞이지 않는다
      const initiator = (await summary().expect(200)).body;
      expect({ ...initiator, since: null }).toEqual({ ...(await summary('initiator').expect(200)).body, since: null });
      expect(initiator.choice).toEqual({ A: 3, B: 1, undecided: 1 });
      expect(initiator.prePost.B.pre).toEqual({ q1r: { mean: 4, n: 1 }, q2: { mean: 2, n: 1 } });
      expect(initiator.prePost.A.pre.q2.n).toBe(0);
      expect(initiator.responses.reduce((n: number, r: { total: number }) => n + r.total, 0)).toBe(1);
      await summary('everyone').expect(400);
    });
  });

  it('같은 사람도 매칭마다 다른 그룹이 될 수 있다', async () => {
    const m = await member('두갈래 수달');
    const first = (await yes(m.auth, FEMALE_MOCKS[0])).body.room.id as string;
    const second = (await yes(m.auth, FEMALE_MOCKS[1])).body.room.id as string;
    await send(m.auth, first, '안녕하세요');
    await switchToReal(m.auth, second);
    expect((await status(m.auth, first)).body.group).toBe('B');
    expect((await status(m.auth, second)).body.group).toBe('A');
  });

  it('탈퇴해도 설문 응답과 매칭 순번은 그대로다', async () => {
    const owner = await onboard(app, '받는 곰', 'female');
    const b = await member('세번 수달');
    const first = (await yes(b.auth, owner.user.id)).body.room.id as string;
    await answer(b.auth, first, { phase: 'pre', q1: 2, q2: 4 }).expect(201);
    await yes(b.auth, FEMALE_MOCKS[0]);
    await yes(b.auth, FEMALE_MOCKS[1]);

    // 첫 상대가 탈퇴한다: 응답은 남고, 방이 남아 있으니 네 번째 매칭은 여전히 설문 대상이 아니다
    await request(app).delete('/api/me').set(owner.auth).expect(204);
    expect((await store.listSurveyResponses(null, 'initiator')).map((r) => r.matchId)).toEqual([first]);
    const fourth = (await yes(b.auth, FEMALE_MOCKS[2])).body.room.id as string;
    expect((await status(b.auth, fourth)).body).toMatchObject({ eligible: false, due: [] });

    // 응답한 사람이 탈퇴해도 응답은 남는다 (집계에 그대로 들어간다)
    await request(app).delete('/api/me').set(b.auth).expect(204);
    expect((await store.listSurveyResponses(null, 'initiator')).map((r) => r.matchId)).toEqual([first]);
    expect((await store.listMatchMessageCounts(null, 'initiator')).length).toBe(4);
  });

  it('설문은 처음 3번의 매칭에서만 (나간 방도 센다)', async () => {
    const m = await member('세번 수달');
    const rooms: string[] = [];
    for (const target of FEMALE_MOCKS) {
      const { body } = await yes(m.auth, target);
      rooms.push(body.room.id);
    }
    await request(app).post(`/api/rooms/${rooms[0]}/leave`).set(m.auth).expect(204);
    for (const id of rooms.slice(1, 3)) expect((await status(m.auth, id)).body.eligible).toBe(true);
    const fourth = (await status(m.auth, rooms[3])).body;
    expect(fourth).toMatchObject({ eligible: false, due: [] });
    await answer(m.auth, rooms[3], { phase: 'pre', q1: 3, q2: 3 }).expect(409);
  });

  it('관리자 집계: 로그인 + 비밀번호가 맞을 때만, 기간 필터와 매칭 그룹·단계별 결과', async () => {
    const a = await member('집계 수달');
    const b = await member('집계 토끼');
    // B 매칭: 토키와 대화 → 대화하기에서 사전 → 내 실제 메시지 3개 → 사후
    const rb = (await yes(a.auth, FEMALE_MOCKS[0])).body.room.id;
    await send(a.auth, rb, '취미가 뭐예요?');
    await answer(a.auth, rb, { phase: 'pre', q1: 5, q2: 1 }).expect(201);
    await switchToReal(a.auth, rb);
    for (let i = 0; i < 3; i++) await send(a.auth, rb, `실제 메시지 ${i + 1}`);
    await answer(a.auth, rb, { phase: 'post', q1: 1, q2: 5, q3: 4 }).expect(201);
    // A 매칭: 토키 없이 대화하기에서 사전 → 내 실제 메시지 3개 → 사후 건너뜀
    const ra = (await yes(b.auth, FEMALE_MOCKS[1])).body.room.id;
    await answer(b.auth, ra, { phase: 'pre', q1: 4, q2: 2 }).expect(201);
    await switchToReal(b.auth, ra);
    for (let i = 0; i < 3; i++) await send(b.auth, ra, `실제 메시지 ${i + 1}`);
    await answer(b.auth, ra, { phase: 'post', skipped: true }).expect(201);
    // 사전 설문 창을 닫고 아직 아무것도 하지 않은 매칭 (미정)
    const ru = (await yes(b.auth, FEMALE_MOCKS[2])).body.room.id;
    await answer(b.auth, ru, { phase: 'pre', q1: 1, q2: 5 }).expect(201);

    // 로그인하지 않으면 비밀번호가 맞아도 401
    await request(app).get('/api/admin/survey/summary').set('X-Admin-Password', ADMIN_PASSWORD).expect(401);
    // 로그인했어도 비밀번호가 없거나 틀리면 403 (로그아웃시키지 않게 401과 구분)
    await request(app).get('/api/admin/survey/summary').set(a.auth).expect(403);
    const wrong = await request(app).get('/api/admin/survey/summary').set(a.auth).set('X-Admin-Password', '0000').expect(403);
    expect(wrong.body.error.code).toBe('wrong_admin_password');
    const { body } = await request(app).get('/api/admin/survey/summary?range=7d').set(a.auth).set('X-Admin-Password', ADMIN_PASSWORD).expect(200);
    expect(body.range).toBe('7d');
    expect(body.choice).toEqual({ A: 1, B: 1, undecided: 1 });
    expect(body.prePost.B.pre).toEqual({ q1r: { mean: 1, n: 1 }, q2: { mean: 1, n: 1 } });
    expect(body.prePost.B.post).toEqual({ q1r: { mean: 5, n: 1 }, q2: { mean: 5, n: 1 } });
    expect(body.prePost.A.pre).toEqual({ q1r: { mean: 2, n: 1 }, q2: { mean: 2, n: 1 } });
    expect(body.postByGroup.A.q1r).toEqual({ mean: null, n: 0 });
    expect(body.messages.A.matches).toBe(1);
    expect(body.messages.B.matches).toBe(1);
    expect(body.responses).toContainEqual({ group: 'A', phase: 'post', total: 1, skipped: 1, skipRate: 1 });
    await request(app).get('/api/admin/survey/summary?range=1y').set(a.auth).set('X-Admin-Password', ADMIN_PASSWORD).expect(400);
  });

  it('관리자 비밀번호를 5번 틀리면 15분 동안 맞는 비밀번호도 막는다', async () => {
    const a = await member('잠금 수달');
    for (let i = 0; i < 5; i++) await request(app).get('/api/admin/survey/summary').set(a.auth).set('X-Admin-Password', `000${i}`).expect(403);
    const blocked = await request(app).get('/api/admin/survey/summary').set(a.auth).set('X-Admin-Password', ADMIN_PASSWORD).expect(429);
    expect(blocked.body.error.code).toBe('too_many_attempts');
    expect(blocked.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    // 다른 사람은 그대로 시도할 수 있다
    const b = await member('잠금 토끼');
    await request(app).get('/api/admin/survey/summary').set(b.auth).set('X-Admin-Password', ADMIN_PASSWORD).expect(200);
  });

  it('관리자 비밀번호를 넘기지 않으면 관리자 API는 없다', async () => {
    const closed = createApp(new BFiveService(store, new MockPersonaEngine(), makeCardWriter()), new TokenSigner('test-secret'));
    const a = await member('닫힘 수달');
    await request(closed).get('/api/admin/survey/summary').set(a.auth).set('X-Admin-Password', ADMIN_PASSWORD).expect(404);
  });
});
