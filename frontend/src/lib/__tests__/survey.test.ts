import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LocalApi } from '../../api/local';
import { MOCK_PROFILES } from '../../data/mockProfiles';
import {
  FOLLOWUP_MESSAGE_THRESHOLD,
  PHASE_ITEMS,
  SURVEY_MATCH_LIMIT,
  SURVEY_QUESTIONS,
  decideStudyGroup,
  dueSurveyPhases,
  reverseScore,
  sampleSurveyData,
  pearson,
  summarizeSurvey,
} from '../survey';

const ANSWERS: [string, string][] = [
  ['weekend', '주말엔 카페에서 책을 읽고, 가끔 전시를 보러 가요'],
  ['social', '천천히 친해지는 편이에요'],
  ['newhobby', '도자기 공방에 가 보고 싶어요. 손으로 뭘 만드는 게 재밌어 보여서요'],
  ['values', '배려와 대화, 취향 공유를 소중하게 생각해요'],
  ['conflict', '생각을 정리한 뒤 이야기하는 편이에요'],
  ['ideal', '전시 보고 카페에서 천천히 이야기 나누기'],
];

/** 데모 사용자를 만든다 (남성 → 여성 가상 프로필 추천). 그룹은 매칭에서 한 행동으로 정해진다 */
async function member() {
  const api = new LocalApi({ persona: 0, partner: 0, accept: 0 });
  await api.deleteAll();
  await api.signUp('설문 수달', '/profiles/M01.webp', '123456', 'male');
  for (const [questionId, text] of ANSWERS) await api.answerOnboarding({ questionId, text });
  return api;
}
const FEMALES = MOCK_PROFILES.filter((p) => p.gender === 'female').map((p) => p.id);

describe('설문 규칙 (백엔드와 같다)', () => {
  it('문항·단계·기준값이 백엔드 domain/survey.ts와 같다', () => {
    const backend = readFileSync(fileURLToPath(new URL('../../../../backend/src/domain/survey.ts', import.meta.url)), 'utf8');
    for (const text of Object.values(SURVEY_QUESTIONS)) expect(backend).toContain(`'${text}'`);
    expect(backend).toContain(`SURVEY_MATCH_LIMIT = ${SURVEY_MATCH_LIMIT}`);
    expect(backend).toContain(`FOLLOWUP_MESSAGE_THRESHOLD = ${FOLLOWUP_MESSAGE_THRESHOLD}`);
    expect(backend).toContain(`pre: ['q1', 'q2']`);
    expect(backend).toContain(`post: ['q1', 'q2', 'q3']`);
    expect(backend).toContain(`followup: ['q4']`);
    expect(PHASE_ITEMS).toEqual({ pre: ['q1', 'q2'], post: ['q1', 'q2', 'q3'], followup: ['q4'] });
  });

  it('그룹은 매칭에서 한 행동으로 정해지고(백엔드 decideStudyGroup과 같다), Q1은 역코딩한다', () => {
    const fresh = { studyGroup: null, personaTurns: 0, realRequestedAt: null };
    expect(decideStudyGroup(fresh)).toBeNull();
    expect(decideStudyGroup({ ...fresh, personaTurns: 1 })).toBe('A');
    expect(decideStudyGroup({ ...fresh, realRequestedAt: Date.now() })).toBe('B');
    expect(decideStudyGroup({ studyGroup: 'B', personaTurns: 3, realRequestedAt: Date.now() })).toBe('B');
    expect([1, 2, 3, 4, 5].map(reverseScore)).toEqual([5, 4, 3, 2, 1]);
  });

  it('띄울 단계: 사전은 그룹이 정해지기 전, 후속은 A 매칭만 (백엔드 dueSurveyPhases와 같다)', () => {
    const base = { eligible: true, recorded: [], room: { mode: 'persona' as const, studyGroup: null }, realMessageCount: 0 };
    expect(dueSurveyPhases(base)).toEqual(['pre', 'post']);
    expect(dueSurveyPhases({ ...base, room: { mode: 'persona', studyGroup: 'A' } })).toEqual(['post']);
    expect(dueSurveyPhases({ ...base, recorded: ['pre', 'post'], room: { mode: 'real', studyGroup: 'A' }, realMessageCount: 10 })).toEqual(['followup']);
    expect(dueSurveyPhases({ ...base, recorded: ['pre', 'post'], room: { mode: 'real', studyGroup: 'B' }, realMessageCount: 30 })).toEqual([]);
  });
});

describe('설문 흐름 (데모 모드)', () => {
  it('가입할 때는 그룹이 없고, Yes 하면 누구나 토키 방에서 사전 설문부터 받는다', async () => {
    const api = await member();
    expect((await api.restore())?.user).not.toHaveProperty('group');
    const room = (await api.swipe(FEMALES[0], true))!;
    expect(room.mode).toBe('persona');
    const { messages } = await api.getRoom(room.id);
    expect(messages.some((m) => m.sender === 'persona')).toBe(true);
    expect(await api.getSurvey(room.id)).toMatchObject({ group: null, eligible: true, due: ['pre', 'post'] });
  });

  it('A: 사전 → 토키에게 말을 걸면 A → 사후 → 실제 대화 10개 → 후속 (한 번만)', async () => {
    const api = await member();
    const room = (await api.swipe(FEMALES[0], true))!;
    await expect(api.submitSurvey(room.id, { phase: 'pre', skipped: false, q1: 4 })).rejects.toMatchObject({ code: 'invalid_survey' });
    await api.submitSurvey(room.id, { phase: 'pre', skipped: false, q1: 4, q2: 2, q3: 5 });
    await api.send(room.id, '주말에 뭐 하세요?');
    expect(await api.getSurvey(room.id)).toMatchObject({ group: 'A', due: ['post'] });
    await api.submitSurvey(room.id, { phase: 'post', skipped: false, q1: 2, q2: 4, q3: 5 });
    await api.switchToReal(room.id);
    for (let i = 0; i < 4; i++) await api.send(room.id, `실제 메시지 ${i + 1}`);
    // 가상 상대의 답장은 지연 0으로 바로 붙는다
    let s = await api.getSurvey(room.id);
    expect(s.realMessageCount).toBeLessThan(FOLLOWUP_MESSAGE_THRESHOLD);
    expect(s.due).toEqual([]);
    await api.send(room.id, '실제 메시지 5');
    s = await api.getSurvey(room.id);
    expect(s.due).toEqual(['followup']);
    await api.submitSurvey(room.id, { phase: 'followup', skipped: true });
    expect((await api.getSurvey(room.id)).due).toEqual([]);
    await expect(api.submitSurvey(room.id, { phase: 'followup', skipped: false, q4: 3 })).rejects.toMatchObject({ code: 'survey_not_due' });

    const summary = await api.surveySummary('all');
    expect(summary.choice).toEqual({ A: 1, B: 0, undecided: 0 });
    // 사전 Q1 원점수 4 → 역코딩 2. 사전 설문도 매칭의 그룹(A)으로 묶인다
    expect(summary.prePost.A.pre).toEqual({ q1r: { mean: 2, n: 1 }, q2: { mean: 2, n: 1 } });
    expect(summary.responses.find((r) => r.group === 'A' && r.phase === 'followup')).toMatchObject({ total: 1, skipped: 1, skipRate: 1 });
    expect(summary.messages.A.matches).toBe(1);
  });

  it('B: 사전 설문 뒤 토키와 대화하지 않고 바로 대화하기 → B (사후 설문, 후속 없음, 토키 이야기 없음)', async () => {
    const api = await member();
    const room = (await api.swipe(FEMALES[0], true))!;
    await api.submitSurvey(room.id, { phase: 'pre', skipped: false, q1: 3, q2: 3 });
    await api.submitSurvey(room.id, { phase: 'post', skipped: false, q1: 3, q2: 3, q3: 3 });
    const switched = await api.switchToReal(room.id);
    expect(switched.room.mode).toBe('real');
    expect((await api.getSurvey(room.id)).group).toBe('B');
    for (let i = 0; i < 6; i++) await api.send(room.id, `실제 메시지 ${i + 1}`);
    const s = await api.getSurvey(room.id);
    expect(s.realMessageCount).toBeGreaterThanOrEqual(FOLLOWUP_MESSAGE_THRESHOLD);
    expect(s.due).toEqual([]);
    const replies = (await api.getRoom(room.id)).messages.filter((m) => m.sender === 'partner').map((m) => m.text);
    expect(replies[0]).toContain('프로필 보고 먼저 말 걸어 주셔서');
    const summary = await api.surveySummary('all');
    expect(summary.choice).toEqual({ A: 0, B: 1, undecided: 0 });
    expect(summary.prePost.B.pre.q2).toEqual({ mean: 3, n: 1 });
  });

  it('B로 정해진 뒤 수락을 기다리며 토키와 이야기해도 B로 남는다', async () => {
    const api = new LocalApi({ persona: 0, partner: 0, accept: 60_000 });
    await api.deleteAll();
    await api.signUp('기다리는 수달', '/profiles/M01.webp', '123456', 'male');
    for (const [questionId, text] of ANSWERS) await api.answerOnboarding({ questionId, text });
    const room = (await api.swipe(FEMALES[0], true))!;
    const { room: waiting } = await api.switchToReal(room.id);
    expect(waiting.mode).toBe('persona');
    await api.send(room.id, '기다리는 동안 토키에게');
    expect((await api.getSurvey(room.id)).group).toBe('B');
  });

  it('처음 3번의 매칭에서만 (나간 방도 센다), 나간 방의 메시지 수와 그룹도 집계에 남는다', async () => {
    const api = await member();
    const rooms = [];
    for (const id of FEMALES.slice(0, 4)) rooms.push((await api.swipe(id, true))!);
    await api.send(rooms[0].id, '반가워요');
    await api.leave(rooms[0].id);
    await api.switchToReal(rooms[1].id);
    expect((await api.getSurvey(rooms[1].id)).eligible).toBe(true);
    expect(await api.getSurvey(rooms[3].id)).toMatchObject({ eligible: false, due: [] });
    const summary = await api.surveySummary('all');
    // 나간 방(A) 1, 바로 요청한 방(B) 1, 아직 아무것도 안 한 방 2
    expect(summary.choice).toEqual({ A: 1, B: 1, undecided: 2 });
    expect(summary.messages.B.matches).toBe(1);
  });
});

describe('관리자 집계', () => {
  it('기간 필터: 7일 전보다 오래된 응답은 7일 결과에서 빠진다', () => {
    const now = Date.UTC(2026, 11, 9);
    const day = 24 * 60 * 60 * 1000;
    const row = (createdAt: number, q1: number) => ({
      userId: 'u',
      matchId: String(createdAt),
      group: 'B' as const,
      phase: 'post' as const,
      q1,
      q2: 3,
      q3: 3,
      q4: null,
      skipped: false,
      createdAt,
    });
    const rows = [row(now - 2 * day, 1), row(now - 20 * day, 5), row(now - 60 * day, 5)];
    expect(summarizeSurvey('7d', rows, [], now).postByGroup.B.q1r).toEqual({ mean: 5, n: 1 });
    expect(summarizeSurvey('30d', rows, [], now).postByGroup.B.q1r).toEqual({ mean: 3, n: 2 });
    expect(summarizeSurvey('all', rows, [], now).postByGroup.B.q1r.n).toBe(3);
  });

  it('토키 대화 횟수별 점수: 백엔드와 같은 계산 (B는 0회, A는 1~5회로 묶음, 미정은 뺀다)', () => {
    const now = Date.UTC(2026, 11, 9);
    const row = (matchId: string, q1: number, q2: number, q3: number, group: 'A' | 'B' | null = 'A') => ({
      userId: 'u', matchId, group, phase: 'post' as const, q1, q2, q3, q4: null, skipped: false, createdAt: now,
    });
    const match = (matchId: string, personaTurns: number, group: 'A' | 'B' | null = 'A') => ({ matchId, group, realStarted: true, realMessageCount: 0, personaTurns, createdAt: now });
    const s = summarizeSurvey(
      'all',
      [row('b0', 5, 1, 2, 'B'), row('m1', 4, 2, 3), row('m3', 3, 3, 3), row('m5a', 1, 5, 5), row('m5b', 2, 4, 5), row('u', 1, 5, 5, null)],
      // B가 요청한 뒤 토키와 2번 이야기했어도 0회로 본다
      [match('b0', 2, 'B'), match('m1', 1), match('m3', 3), match('m5a', 5), match('m5b', 5), match('u', 0, null)],
      now,
    );
    expect(s.turnsEffect.buckets[0]).toEqual({ turns: 0, q1r: { mean: 1, n: 1 }, q2: { mean: 1, n: 1 }, q3: { mean: 2, n: 1 } });
    expect(s.turnsEffect.buckets[5]).toEqual({ turns: 5, q1r: { mean: 4.5, n: 2 }, q2: { mean: 4.5, n: 2 }, q3: { mean: 5, n: 2 } });
    expect(s.turnsEffect.trend.n).toBe(5);
    expect(s.turnsEffect.trend.r).toBeGreaterThan(0.9);
    expect(pearson([1, 2, 3], [3, 2, 1])).toBe(-1);
  });

  it('예시 데이터는 늘 같은 결과가 나오고, 규칙(단계별 문항)을 지킨다', () => {
    const a = sampleSurveyData(0);
    const b = sampleSurveyData(0);
    expect(a).toEqual(b);
    for (const r of a.rows) {
      if (r.skipped) expect([r.q1, r.q2, r.q3, r.q4]).toEqual([null, null, null, null]);
      // 후속 설문은 A 매칭만, 그룹이 미정인 매칭은 사전 설문만
      if (r.group === 'B') expect(r.phase).not.toBe('followup');
      if (r.group === null) expect(r.phase).toBe('pre');
    }
    // B 매칭은 토키와 대화하지 않았다 (0회), A 매칭은 1회 이상
    for (const m of a.matches) {
      if (m.group === 'B') expect(m.personaTurns).toBe(0);
      if (m.group === 'A') expect(m.personaTurns).toBeGreaterThan(0);
    }
  });
});
