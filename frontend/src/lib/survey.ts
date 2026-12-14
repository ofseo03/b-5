/**
 * '불확실성 감소 이론' 기반 설문 (A/B 실험) — 화면·데모 모드용 규칙.
 * 같은 규칙이 백엔드(backend/src/domain/survey.ts)와
 * DB(database/migrations/017_uncertainty_survey.sql, 020_study_group_by_behavior.sql)에도 있다.
 *
 * 그룹은 가입할 때 정하지 않는다. 모두 같은 흐름(상대의 AI 토키와 먼저 대화할 수 있음)을 쓰고,
 * 매칭(대화방)마다 그 사람이 실제로 한 행동으로 정해진다 (ChatRoom.studyGroup):
 * - A: 토키와 한 번도 대화하지 않고 '대화하기'로 바로 실제 대화를 요청했다 (AI 대화 없음)
 * - B: 토키에게 먼저 말을 걸었다 (모의 대화 1회 이상, AI 대화 있음)
 * - null: 아직 둘 다 하지 않았다 (미정). 한 번 정해지면 바뀌지 않는다
 * 성별 등 다른 조건으로 나누지 않는다: 그룹·설문 규칙은 모든 사용자에게 똑같다.
 *
 * 설문 단계 (모두 같은 위치에서)
 * - 사전(pre): '대화하기'로 실제 대화를 요청할 때 (토키 대화를 했든 안 했든, 요청 직전)
 * - 사후(post): 실제 대화에서 내가 메시지를 3개 이상 보낸 뒤 (상대 메시지는 세지 않는다)
 * - 후속(followup): B 매칭만, 실제 대화 메시지 10개 이상 (두 사람 합)
 */
import { MAX_PERSONA_TURNS } from './personaChat';

export type StudyGroup = 'A' | 'B';
export const STUDY_GROUPS: readonly StudyGroup[] = ['A', 'B'];

export type SurveyPhase = 'pre' | 'post' | 'followup';
export type SurveyItem = 'q1' | 'q2' | 'q3' | 'q4';

/** 사용자당 설문을 띄우는 매칭 수 (처음 3번) */
export const SURVEY_MATCH_LIMIT = 3;
/** 사후 설문을 띄우는, 내가 실제 대화에서 보낸 메시지 수 (상대 메시지는 세지 않는다) */
export const POST_MESSAGE_THRESHOLD = 3;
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

export const SURVEY_PHASES: readonly SurveyPhase[] = ['pre', 'post', 'followup'];

/** 그룹별로 받는 단계 (후속 설문 Q4는 토키와 대화한 B만) */
export const GROUP_PHASES: Record<StudyGroup, readonly SurveyPhase[]> = {
  A: ['pre', 'post'],
  B: ['pre', 'post', 'followup'],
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
  pre: { title: '대화 신청 전 짧은 설문', lead: '실제 대화를 신청하기 전, 지금 상대에 대해 느끼는 대로 골라 주세요.' },
  post: { title: '대화 중 짧은 설문', lead: '몇 마디 나눠 본 지금, 느끼는 대로 골라 주세요.' },
  followup: { title: '대화 후 짧은 설문', lead: '지금까지의 실제 대화를 떠올리며 골라 주세요.' },
};

/**
 * 매칭에서 한 행동으로 정해지는 그룹 (백엔드 decideStudyGroup, DB 트리거 set_study_group과 같다).
 * 이미 정해졌으면 그대로 둔다.
 */
export function decideStudyGroup(room: { studyGroup: StudyGroup | null; personaTurns: number; realRequestedAt: number | null }): StudyGroup | null {
  if (room.studyGroup) return room.studyGroup;
  // 토키에게 먼저 말을 걸면 B (AI 대화 있음), 대화 없이 실제 대화를 요청하면 A (AI 대화 없음)
  if (room.personaTurns > 0) return 'B';
  if (room.realRequestedAt) return 'A';
  return null;
}

/** 이 매칭이 설문 대상인지: 내가 연 처음 3번의 매칭이고, 가상 프로필이 아니다 */
export function isSurveyEligible(s: { isMock: boolean; isInitiator: boolean; matchIndex: number }): boolean {
  return !s.isMock && s.isInitiator && s.matchIndex < SURVEY_MATCH_LIMIT;
}

/** 역문항 Q1의 역코딩 (6 - 점수) */
export function reverseScore(score: number): number {
  return 6 - score;
}

/** 이 매칭에서 지금 띄울 설문 상태 (GET /api/rooms/:id/survey 응답과 같은 모양) */
export interface SurveyStatus {
  /** 이 매칭에서 한 행동으로 정해진 그룹 (null = 아직 미정) */
  group: StudyGroup | null;
  eligible: boolean;
  due: SurveyPhase[];
  realMessageCount: number;
  /** 실제 대화에서 내가 보낸 메시지 수 (사후 설문 기준: 3개) */
  myRealMessageCount: number;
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
  /** isSurveyEligible 결과 */
  eligible: boolean;
  /** 이미 저장한(답했거나 건너뛴) 단계 */
  recorded: readonly SurveyPhase[];
  /** requested: 실제 대화를 이미 요청했는지 (realRequestedAt) */
  room: { mode: 'persona' | 'real'; studyGroup: StudyGroup | null; requested: boolean };
  /** 실제 대화에서 두 사람이 주고받은 메시지 수 (후속 설문 기준) */
  realMessageCount: number;
  /** 실제 대화에서 설문 대상자(initiator)가 직접 보낸 메시지 수 (사후 설문 기준) */
  myRealMessageCount: number;
}): SurveyPhase[] {
  if (!s.eligible) return [];
  return SURVEY_PHASES.filter((phase) => {
    if (s.recorded.includes(phase)) return false;
    // 사전 설문은 '대화하기'로 실제 대화를 요청하기 직전 (토키 단계이고 아직 요청 전)
    if (phase === 'pre') return s.room.mode === 'persona' && !s.room.requested;
    if (s.room.mode !== 'real') return false;
    // 사후 설문은 실제 대화에서 내가 메시지를 3개 이상 보낸 뒤 (상대 메시지는 세지 않는다)
    if (phase === 'post') return s.myRealMessageCount >= POST_MESSAGE_THRESHOLD;
    // 후속 설문은 토키와 대화한 B 매칭에서, 실제 대화 메시지가 10개 이상 오간 뒤
    return s.room.studyGroup === 'B' && s.realMessageCount >= FOLLOWUP_MESSAGE_THRESHOLD;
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
  /** 그 매칭의 그룹 (저장할 때는 null, 집계할 때 매칭에서 채운다). 아직 그룹이 정해지지 않은 매칭은 null */
  group: StudyGroup | null;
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
  /** 매칭에서 한 행동으로 정해진 그룹. 아직 미정이면 null */
  group: StudyGroup | null;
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

/** 토키 대화 횟수 한 묶음: 그 횟수로 대화한 매치의 post 평균 (0회 = A 매치) */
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
  /** 매칭 수: 토키와 대화한(A) / 대화 없이 바로 요청한(B) / 아직 미정 */
  choice: { A: number; B: number; undecided: number };
  /** 그룹별 사전 vs 사후 (Q1은 역코딩 후). 사전 설문도 그 매칭이 나중에 어느 그룹이 됐는지로 묶는다 */
  prePost: Record<StudyGroup, { pre: { q1r: Mean; q2: Mean }; post: { q1r: Mean; q2: Mean } }>;
  postByGroup: Record<StudyGroup, { q1r: Mean; q2: Mean; q3: Mean }>;
  followupQ4: Mean;
  messages: Record<StudyGroup, { matches: number; mean: number | null }>;
  responses: { group: StudyGroup; phase: SurveyPhase; total: number; skipped: number; skipRate: number | null }[];
  /**
   * 토키 대화 횟수별 post 평균 (0회 = A, 1~8회 = B). 대화를 많이 할수록 불확실성이 줄어드는지 본다.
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
 * 추천 1순위 통계: post 응답을 그 매치의 토키 대화 횟수(0~8)로 묶는다 (백엔드와 같다).
 * A 매치(토키 없이 바로 요청)는 0회 묶음 — 요청한 뒤 토키와 이야기했더라도 요청할 때는 토키 대화가 없었다.
 * 매치 정보(matches)에 없는 응답(기간 밖에서 열린 매치)은 뺀다. 건너뛴 응답은 처음부터 빠져 있다.
 */
function turnsEffectOf(answered: readonly SurveyResponse[], matches: readonly MatchMessageCount[]): SurveySummary['turnsEffect'] {
  const turnsOf = new Map(matches.map((m) => [m.matchId, m.group === 'A' ? 0 : m.personaTurns]));
  const posts = answered
    .filter((r) => r.group !== null && r.phase === 'post' && turnsOf.has(r.matchId))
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
  const prePostOf = (g: StudyGroup) => ({
    pre: { q1r: pick(g, 'pre', 'q1', true), q2: pick(g, 'pre', 'q2') },
    post: { q1r: pick(g, 'post', 'q1', true), q2: pick(g, 'post', 'q2') },
  });
  const ms = inRange(matches);
  const messagesOf = (g: StudyGroup) => {
    const started = ms.filter((m) => m.group === g && m.realStarted);
    return { matches: started.length, mean: mean(started.map((m) => m.realMessageCount)).mean };
  };
  return {
    range,
    since,
    choice: {
      A: ms.filter((m) => m.group === 'A').length,
      B: ms.filter((m) => m.group === 'B').length,
      undecided: ms.filter((m) => m.group === null).length,
    },
    prePost: { A: prePostOf('A'), B: prePostOf('B') },
    postByGroup: { A: postOf('A'), B: postOf('B') },
    followupQ4: pick('B', 'followup', 'q4'),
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
    // 행동으로 정해지는 그룹 (예시: 토키와 대화 60%, 바로 요청 30%, 아직 요청하지 않아 미정 10%)
    const pickGroup = rand();
    const group: StudyGroup | null = pickGroup < 0.6 ? 'B' : pickGroup < 0.9 ? 'A' : null;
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
    // 미정: 아직 '대화하기'를 누르지 않아 설문도 없다
    if (group === null) {
      matches.push({ matchId, group, realStarted: false, realMessageCount: 0, personaTurns: 0, createdAt });
      continue;
    }
    // B는 토키와 1~8번 대화. 많이 대화할수록 점수가 조금씩 좋아지게 만든다 (예시용 가짜 경향). A는 0번
    const gain = 1.75 / MAX_PERSONA_TURNS; // 끝까지 대화하면 1.75점 차이
    const personaTurns = group === 'B' ? 1 + Math.floor(rand() * MAX_PERSONA_TURNS) : 0;
    // 사전 설문은 '대화하기'를 누를 때 모두에게
    row('pre', { q1: score(3.9 - personaTurns * gain * 0.5), q2: score(2.1 + personaTurns * gain * 0.5) });
    const realStarted = rand() < 0.85;
    const realMessageCount = realStarted ? Math.round((group === 'B' ? 16 : 10) + (rand() - 0.5) * 14) : 0;
    matches.push({ matchId, group, realStarted, realMessageCount, personaTurns, createdAt });
    // 사후 설문은 내가 실제 메시지를 3개 보낸 뒤 (예시에서는 주고받은 메시지의 절반을 내 메시지로 본다)
    if (Math.floor(realMessageCount / 2) >= POST_MESSAGE_THRESHOLD) {
      row('post', { q1: score(3.3 - personaTurns * gain), q2: score(2.7 + personaTurns * gain), q3: score(3 + personaTurns * gain) });
    }
    if (group === 'B' && realMessageCount >= FOLLOWUP_MESSAGE_THRESHOLD) row('followup', { q4: score(3.8) });
  }
  return { rows, matches };
}
