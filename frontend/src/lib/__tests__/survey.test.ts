import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LocalApi } from '../../api/local';
import { MOCK_PROFILES } from '../../data/mockProfiles';
import { DIRECT_TRANSITION_TEXT, TRANSITION_TEXT } from '../chatRoom';
import {
  FOLLOWUP_MESSAGE_THRESHOLD,
  PHASE_ITEMS,
  SURVEY_MATCH_LIMIT,
  SURVEY_QUESTIONS,
  assignStudyGroup,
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

/** 그룹을 정해 데모 사용자를 만든다 (남성 → 여성 가상 프로필 추천) */
async function member(group: 'A' | 'B') {
  const api = new LocalApi({ persona: 0, partner: 0 }, { assignGroup: () => group });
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

  it('50:50 배정과 Q1 역코딩', () => {
    expect(assignStudyGroup(() => 0)).toBe('A');
    expect(assignStudyGroup(() => 1)).toBe('B');
    expect([1, 2, 3, 4, 5].map(reverseScore)).toEqual([5, 4, 3, 2, 1]);
  });
});

describe('설문 흐름 (데모 모드)', () => {
  it('가입하면 그룹이 세션에 담긴다', async () => {
    const api = await member('B');
    expect((await api.restore())?.user.group).toBe('B');
  });

  it('A그룹: 사전 → 토키 대화 → 사후 → 실제 대화 10개 → 후속 (한 번만)', async () => {
    const api = await member('A');
    const room = (await api.swipe(FEMALES[0], true))!;
    expect(room.mode).toBe('persona');
    expect((await api.getSurvey(room.id)).due).toEqual(['pre', 'post']);
    await expect(api.submitSurvey(room.id, { phase: 'pre', skipped: false, q1: 4 })).rejects.toMatchObject({ code: 'invalid_survey' });
    await api.submitSurvey(room.id, { phase: 'pre', skipped: false, q1: 4, q2: 2, q3: 5 });
    await api.send(room.id, '주말에 뭐 하세요?');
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
    // 사전 Q1 원점수 4 → 역코딩 2
    expect(summary.prePost.pre).toEqual({ q1r: { mean: 2, n: 1 }, q2: { mean: 2, n: 1 } });
    // 그 단계에 없는 문항(Q3)은 저장하지 않는다
    expect(summary.responses.find((r) => r.phase === 'followup')).toMatchObject({ total: 1, skipped: 1, skipRate: 1 });
    expect(summary.messages.A.matches).toBe(1);
  });

  it('B그룹: 토키 없이 바로 실제 대화, 사후 설문만, 토키에게는 말할 수 없다', async () => {
    const api = await member('B');
    const room = (await api.swipe(FEMALES[0], true))!;
    expect(room.mode).toBe('real');
    // 바로 요청한 방으로 표시되고, 전환 알림은 '위의 토키 대화' 이야기를 하지 않는다 (서버·DB와 같은 문구)
    expect(room.direct).toBe(true);
    const { messages } = await api.getRoom(room.id);
    expect(messages.some((m) => m.sender === 'persona')).toBe(false);
    expect(messages.find((m) => m.kind === 'transition')?.text).toBe(DIRECT_TRANSITION_TEXT);
    for (const file of ['backend/src/store/store.ts', 'database/migrations/021_direct_room.sql']) {
      const source = readFileSync(fileURLToPath(new URL(`../../../../${file}`, import.meta.url)), 'utf8');
      expect(source).toContain(DIRECT_TRANSITION_TEXT);
      expect(source).toContain(TRANSITION_TEXT);
    }
    expect((await api.getSurvey(room.id)).due).toEqual(['post']);
    await api.submitSurvey(room.id, { phase: 'post', skipped: false, q1: 3, q2: 3, q3: 3 });
    for (let i = 0; i < 6; i++) await api.send(room.id, `실제 메시지 ${i + 1}`);
    expect((await api.getSurvey(room.id)).due).toEqual([]);
  });

  it('처음 3번의 매칭에서만 (나간 방도 센다), 나간 방의 메시지 수도 집계에 남는다', async () => {
    const api = await member('B');
    const rooms = [];
    for (const id of FEMALES.slice(0, 4)) rooms.push((await api.swipe(id, true))!);
    await api.send(rooms[0].id, '반가워요');
    await api.leave(rooms[0].id);
    expect((await api.getSurvey(rooms[1].id)).eligible).toBe(true);
    expect((await api.getSurvey(rooms[3].id))).toMatchObject({ eligible: false, due: [] });
    const summary = await api.surveySummary('all');
    expect(summary.messages.B.matches).toBe(4);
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

  it('토키 대화 횟수별 점수: 백엔드와 같은 계산 (A그룹 post만, 횟수 0~8로 묶음)', () => {
    const now = Date.UTC(2026, 11, 9);
    const row = (matchId: string, q1: number, q2: number, q3: number, group: 'A' | 'B' = 'A') => ({
      userId: 'u', matchId, group, phase: 'post' as const, q1, q2, q3, q4: null, skipped: false, createdAt: now,
    });
    const match = (matchId: string, personaTurns: number, group: 'A' | 'B' = 'A') => ({ matchId, group, realStarted: true, realMessageCount: 0, personaTurns, createdAt: now });
    const s = summarizeSurvey(
      'all',
      [row('m0', 5, 1, 2), row('m1', 4, 2, 3), row('m3', 3, 3, 3), row('m5a', 1, 5, 5), row('m5b', 2, 4, 5), row('b1', 1, 5, 5, 'B')],
      [match('m0', 0), match('m1', 1), match('m3', 3), match('m5a', 5), match('m5b', 5), match('b1', 0, 'B')],
      now,
    );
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
      if (r.group === 'B') expect(r.phase).toBe('post');
    }
  });
});
