/**
 * '불확실성 감소 이론' 기반 설문 (A/B 실험) — 화면·데모 모드용 규칙.
 * 같은 규칙이 백엔드(backend/src/domain/survey.ts)와 DB(database/migrations/017_uncertainty_survey.sql)에도 있다.
 *
 * - A(실험군): 상대의 AI 토키와 먼저 대화한 뒤 실제 대화로 간다. 사전(pre)·사후(post)·후속(followup) 설문.
 * - B(비교군): 토키 없이 프로필만 보고 바로 실제 대화를 요청한다. 사후(post) 설문만.
 * - 그룹이 없는 사람(이전 가입자)은 실험에 넣지 않는다: 기존 흐름(A와 같음), 설문 없음.
 */
import { MAX_PERSONA_TURNS } from './personaChat';

export type StudyGroup = 'A' | 'B';
export const STUDY_GROUPS: readonly StudyGroup[] = ['A', 'B'];

export type SurveyPhase = 'pre' | 'post' | 'followup';
export type SurveyItem = 'q1' | 'q2' | 'q3' | 'q4';

/** 사용자당 설문을 띄우는 매칭 수 (처음 3번) */
export const SURVEY_MATCH_LIMIT = 3;
/** 후속 설문을 띄우는 실제 대화 메시지 수 (두 사람 합) */
export const FOLLOWUP_MESSAGE_THRESHOLD = 10;
export const SCALE = [1, 2, 3, 4, 5] as const;
export const SCALE_LABELS = { low: '전혀 그렇지 않다', high: '매우 그렇다' } as const;

/** 단계별 문항 */
export const PHASE_ITEMS: Record<SurveyPhase, readonly SurveyItem[]> = {
  pre: ['q1', 'q2'],
  post: ['q1', 'q2', 'q3'],
  followup: ['q4'],
};

/** 그룹별로 받는 단계 */
export const GROUP_PHASES: Record<StudyGroup, readonly SurveyPhase[]> = {
  A: ['pre', 'post', 'followup'],
  B: ['post'],
};

/** 문항 (Q1은 역문항: 원점수로 저장하고 분석할 때 6 - 점수로 역코딩한다) */
export const SURVEY_QUESTIONS: Record<SurveyItem, string> = {
  q1: '나는 상대방이 어떤 사람인지 잘 모르겠다.',
  q2: '상대방의 관심사와 성향을 어느 정도 파악했다고 느낀다.',
  q3: '실제 상대방과 대화를 시작할 때 무엇을 이야기하면 좋을지 알 것 같다.',
  q4: '토키와의 대화에서 얻은 소재를 실제 대화에서 활용했다.',
};

/** 바텀시트 머리말 (단계마다 한 줄) */
export const PHASE_COPY: Record<SurveyPhase, { title: string; lead: string }> = {
  pre: { title: '대화 전 짧은 설문', lead: '지금 상대에 대해 느끼는 대로 골라 주세요.' },
  post: { title: '대화 시작 전 짧은 설문', lead: '실제 대화를 시작하기 전, 지금 느끼는 대로 골라 주세요.' },
  followup: { title: '대화 후 짧은 설문', lead: '지금까지의 실제 대화를 떠올리며 골라 주세요.' },
};

/** 가입할 때 50:50 무작위 배정 (데모 모드). 서버 모드는 백엔드가 정한다 */
export function assignStudyGroup(pick: () => number = randomBit): StudyGroup {
  return pick() === 0 ? 'A' : 'B';
}

function randomBit(): number {
  try {
    return crypto.getRandomValues(new Uint8Array(1))[0] & 1;
  } catch {
    return Math.random() < 0.5 ? 0 : 1;
  }
}

/** 역문항 Q1의 역코딩 (6 - 점수) */
export function reverseScore(score: number): number {
  return 6 - score;
}

/** 이 매칭에서 지금 띄울 설문 상태 (GET /api/rooms/:id/survey 응답과 같은 모양) */
export interface SurveyStatus {
  group: StudyGroup | null;
  eligible: boolean;
  due: SurveyPhase[];
  realMessageCount: number;
}

/** 설문 제출: 답했으면 그 단계 문항 점수, 건너뛰면 skipped만 */
export interface SurveyAnswer {
  phase: SurveyPhase;
  skipped: boolean;
  q1?: number | null;
  q2?: number | null;
  q3?: number | null;
  q4?: number | null;
}

/** 지금 이 매칭에서 띄워야 하는 설문 단계 (백엔드 dueSurveyPhases와 같다) */
export function dueSurveyPhases(s: {
  group: StudyGroup | null;
  matchIndex: number;
  isInitiator: boolean;
  recorded: readonly SurveyPhase[];
  room: { mode: 'persona' | 'real'; personaTurns: number };
  realMessageCount: number;
}): SurveyPhase[] {
  if (!s.group || !s.isInitiator || s.matchIndex >= SURVEY_MATCH_LIMIT) return [];
  return GROUP_PHASES[s.group].filter((phase) => {
    if (s.recorded.includes(phase)) return false;
    if (phase === 'pre') return s.room.mode === 'persona' && s.room.personaTurns === 0;
    if (phase === 'followup') return s.room.mode === 'real' && s.realMessageCount >= FOLLOWUP_MESSAGE_THRESHOLD;
    return true;
  });
}

/** 저장할 점수: 그 단계 문항만 남기고 나머지는 null. 모든 문항에 답하지 않았으면 null */
export function normalizeAnswers(a: SurveyAnswer): Record<SurveyItem, number | null> | null {
  const scores: Record<SurveyItem, number | null> = { q1: null, q2: null, q3: null, q4: null };
  if (a.skipped) return scores;
  for (const item of PHASE_ITEMS[a.phase]) {
    const v = a[item];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 5) return null;
    scores[item] = v;
  }
  return scores;
}

// ---------------------------------------------------------------- 관리자 통계

export interface SurveyResponse {
  userId: string;
  matchId: string;
  group: StudyGroup;
  phase: SurveyPhase;
  q1: number | null;
  q2: number | null;
  q3: number | null;
  q4: number | null;
  skipped: boolean;
  createdAt: number;
}

export interface MatchMessageCount {
  matchId: string;
  group: StudyGroup;
  realStarted: boolean;
  realMessageCount: number;
  /** 토키 모의 대화 횟수 (chat_rooms.persona_turns) */
  personaTurns: number;
  createdAt: number;
}

export type SurveyRange = '7d' | '30d' | 'all';
export const SURVEY_RANGES: { id: SurveyRange; label: string }[] = [
  { id: '7d', label: '최근 7일' },
  { id: '30d', label: '최근 30일' },
  { id: 'all', label: '전체' },
];

export function rangeStart(range: SurveyRange, now = Date.now()): number | null {
  if (range === 'all') return null;
  return now - (range === '7d' ? 7 : 30) * 24 * 60 * 60 * 1000;
}

export interface Mean {
  mean: number | null;
  n: number;
}

/** 토키 대화 횟수 한 묶음: 그 횟수로 대화한 A그룹 매치의 post 평균 */
export interface TurnsBucket {
  /** 토키 모의 대화 횟수 (0~8, 첫마디는 세지 않음) */
  turns: number;
  q1r: Mean;
  q2: Mean;
  q3: Mean;
}

/** GET /api/admin/survey/summary 응답과 같은 모양 */
export interface SurveySummary {
  range: SurveyRange;
  since: number | null;
  prePost: { pre: { q1r: Mean; q2: Mean }; post: { q1r: Mean; q2: Mean } };
  postByGroup: Record<StudyGroup, { q1r: Mean; q2: Mean; q3: Mean }>;
  followupQ4: Mean;
  messages: Record<StudyGroup, { matches: number; mean: number | null }>;
  responses: { group: StudyGroup; phase: SurveyPhase; total: number; skipped: number; skipRate: number | null }[];
  /**
   * 토키 대화 횟수별 post 평균 (A그룹). 대화를 많이 할수록 불확실성이 줄어드는지 본다.
   * trend.r: 대화 횟수와 세 문항 평균(Q1 역코딩·Q2·Q3)의 피어슨 상관계수 (-1~1, 응답 3개 미만이면 null)
   */
  turnsEffect: { buckets: TurnsBucket[]; trend: { r: number | null; n: number } };
}

function mean(values: number[]): Mean {
  if (values.length === 0) return { mean: null, n: 0 };
  return { mean: Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100, n: values.length };
}

/** 피어슨 상관계수 (소수 둘째 자리). 값이 3개 미만이거나 한쪽이 모두 같으면 null */
export function pearson(xs: readonly number[], ys: readonly number[]): number | null {
  const n = xs.length;
  if (n < 3 || ys.length !== n) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  if (sxx === 0 || syy === 0) return null;
  return Math.round((sxy / Math.sqrt(sxx * syy)) * 100) / 100;
}

/**
 * 추천 1순위 통계: A그룹 post 응답을 그 매치의 토키 대화 횟수(0~8)로 묶는다.
 * 매치 정보(matches)에 없는 응답(기간 밖에서 열린 매치)은 뺀다. 건너뛴 응답은 처음부터 빠져 있다.
 */
function turnsEffectOf(answered: readonly SurveyResponse[], matches: readonly MatchMessageCount[]): SurveySummary['turnsEffect'] {
  const turnsOf = new Map(matches.map((m) => [m.matchId, m.personaTurns]));
  const posts = answered
    .filter((r) => r.group === 'A' && r.phase === 'post' && turnsOf.has(r.matchId))
    .map((r) => ({ turns: turnsOf.get(r.matchId)!, q1r: r.q1 === null ? null : reverseScore(r.q1), q2: r.q2, q3: r.q3 }));
  const avg = (list: (number | null)[]) => mean(list.filter((v): v is number => v !== null));
  const buckets = Array.from({ length: MAX_PERSONA_TURNS + 1 }, (_, turns) => {
    const inBucket = posts.filter((p) => p.turns === turns);
    return { turns, q1r: avg(inBucket.map((p) => p.q1r)), q2: avg(inBucket.map((p) => p.q2)), q3: avg(inBucket.map((p) => p.q3)) };
  });
  // 세 문항이 모두 있는 응답만 상관계수에 쓴다 (post는 건너뛰지 않았다면 모두 있다)
  const full = posts.filter((p) => p.q1r !== null && p.q2 !== null && p.q3 !== null);
  const r = pearson(
    full.map((p) => p.turns),
    full.map((p) => (p.q1r! + p.q2! + p.q3!) / 3),
  );
  return { buckets, trend: { r, n: full.length } };
}

/** 관리자 화면용 집계 (백엔드 summarizeSurvey와 같다). 건너뛴 응답은 평균에서 뺀다 */
export function summarizeSurvey(
  range: SurveyRange,
  rows: readonly SurveyResponse[],
  matches: readonly MatchMessageCount[],
  now = Date.now(),
): SurveySummary {
  const since = rangeStart(range, now);
  const inRange = <T extends { createdAt: number }>(list: readonly T[]) => list.filter((x) => since === null || x.createdAt >= since);
  const all = inRange(rows);
  const answered = all.filter((r) => !r.skipped);
  const pick = (group: StudyGroup, phase: SurveyPhase, item: SurveyItem, reverse = false) =>
    mean(
      answered
        .filter((r) => r.group === group && r.phase === phase && r[item] !== null)
        .map((r) => (reverse ? reverseScore(r[item]!) : r[item]!)),
    );
  const postOf = (g: StudyGroup) => ({ q1r: pick(g, 'post', 'q1', true), q2: pick(g, 'post', 'q2'), q3: pick(g, 'post', 'q3') });
  const ms = inRange(matches);
  const messagesOf = (g: StudyGroup) => {
    const started = ms.filter((m) => m.group === g && m.realStarted);
    return { matches: started.length, mean: mean(started.map((m) => m.realMessageCount)).mean };
  };
  return {
    range,
    since,
    prePost: {
      pre: { q1r: pick('A', 'pre', 'q1', true), q2: pick('A', 'pre', 'q2') },
      post: { q1r: pick('A', 'post', 'q1', true), q2: pick('A', 'post', 'q2') },
    },
    postByGroup: { A: postOf('A'), B: postOf('B') },
    followupQ4: pick('A', 'followup', 'q4'),
    messages: { A: messagesOf('A'), B: messagesOf('B') },
    responses: STUDY_GROUPS.flatMap((group) =>
      GROUP_PHASES[group].map((phase) => {
        const list = all.filter((r) => r.group === group && r.phase === phase);
        const skipped = list.filter((r) => r.skipped).length;
        return { group, phase, total: list.length, skipped, skipRate: list.length ? Math.round((skipped / list.length) * 1000) / 1000 : null };
      }),
    ),
    turnsEffect: turnsEffectOf(answered, ms),
  };
}

/**
 * 데모 모드 관리자 화면의 '예시 데이터' (가짜 응답). 실제 응답이 아니라는 표시와 함께만 쓴다.
 * 같은 결과가 나오도록 고정된 씨앗으로 만든다.
 */
export function sampleSurveyData(now = Date.now()): { rows: SurveyResponse[]; matches: MatchMessageCount[] } {
  let seed = 20261209;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const score = (center: number) => Math.min(5, Math.max(1, Math.round(center + (rand() - 0.5) * 2.4)));
  const rows: SurveyResponse[] = [];
  const matches: MatchMessageCount[] = [];
  for (let i = 0; i < 72; i++) {
    const group: StudyGroup = i % 2 === 0 ? 'A' : 'B';
    const matchId = `sample-${i}`;
    const createdAt = now - Math.floor(rand() * 40) * 24 * 60 * 60 * 1000;
    const row = (phase: SurveyPhase, q: Partial<Record<SurveyItem, number>>, skipped = rand() < 0.12) => {
      rows.push({
        userId: `sample-user-${i}`,
        matchId,
        group,
        phase,
        q1: skipped ? null : q.q1 ?? null,
        q2: skipped ? null : q.q2 ?? null,
        q3: skipped ? null : q.q3 ?? null,
        q4: skipped ? null : q.q4 ?? null,
        skipped,
        createdAt,
      });
    };
    // A그룹은 토키와 0~8번 대화. 많이 대화할수록 post 점수가 조금씩 좋아지게 만든다 (예시용 가짜 경향)
    const gain = 1.75 / MAX_PERSONA_TURNS; // 끝까지 대화하면 1.75점 차이
    const personaTurns = group === 'A' ? Math.floor(rand() * (MAX_PERSONA_TURNS + 1)) : 0;
    if (group === 'A') {
      row('pre', { q1: score(3.9), q2: score(2.1) });
      row('post', { q1: score(3.3 - personaTurns * gain), q2: score(2.8 + personaTurns * gain), q3: score(3.0 + personaTurns * gain) });
    } else {
      row('post', { q1: score(3.5), q2: score(2.5), q3: score(2.8) });
    }
    const realMessageCount = Math.round((group === 'A' ? 16 : 10) + (rand() - 0.5) * 14);
    matches.push({ matchId, group, realStarted: rand() < 0.85, realMessageCount, personaTurns, createdAt });
    if (group === 'A' && realMessageCount >= FOLLOWUP_MESSAGE_THRESHOLD) row('followup', { q4: score(3.8) });
  }
  return { rows, matches };
}
