import { MAX_PERSONA_TURNS } from './personaChat.js';

/**
 * '불확실성 감소 이론' 기반 설문 (A/B 실험).
 * 같은 규칙이 DB(database/migrations/017_uncertainty_survey.sql, 019_study_group_by_behavior.sql)와
 * 프론트 데모(frontend/src/lib/survey.ts)에도 있다.
 *
 * 그룹은 가입할 때 정하지 않는다. 모두 같은 흐름(상대의 AI 토키와 먼저 대화할 수 있음)을 쓰고,
 * 매칭(대화방)마다 그 사람이 실제로 한 행동으로 정해진다 (Room.studyGroup):
 * - A: 토키에게 먼저 말을 걸었다 (모의 대화 1회 이상)
 * - B: 토키와 한 번도 대화하지 않고 '대화하기'로 바로 실제 대화를 요청했다
 * - null: 아직 둘 다 하지 않았다 (미정). 한 번 정해지면 바뀌지 않는다
 *
 * 설문 단계
 * - 사전(pre): 그룹이 정해지기 전에 모두에게 (Yes를 누른 직후, 토키 대화 전) → 설문 후에 그룹이 나뉜다
 * - 사후(post): 실제 대화를 요청할 때 모두에게
 * - 후속(followup): A 매칭만 (Q4가 '토키 대화에서 얻은 소재'를 묻는다)
 * 가상 프로필이 연 매칭은 실험에 넣지 않는다.
 */
export type StudyGroup = 'A' | 'B';
export const STUDY_GROUPS: readonly StudyGroup[] = ['A', 'B'];

export type SurveyPhase = 'pre' | 'post' | 'followup';
export const SURVEY_PHASES: readonly SurveyPhase[] = ['pre', 'post', 'followup'];

export type SurveyItem = 'q1' | 'q2' | 'q3' | 'q4';

/** 사용자당 설문을 띄우는 매칭 수 (처음 3번) */
export const SURVEY_MATCH_LIMIT = 3;
/** 후속 설문을 띄우는 실제 대화 메시지 수 (두 사람 합) */
export const FOLLOWUP_MESSAGE_THRESHOLD = 10;
/** 5점 척도 */
export const SCALE_MIN = 1;
export const SCALE_MAX = 5;

/** 단계별 문항 */
export const PHASE_ITEMS: Record<SurveyPhase, readonly SurveyItem[]> = {
  pre: ['q1', 'q2'],
  post: ['q1', 'q2', 'q3'],
  followup: ['q4'],
};

/** 그룹별로 받는 단계 (사전 설문은 그룹이 정해지기 전에 받지만, 분석할 때는 그 매칭의 그룹으로 묶는다) */
export const GROUP_PHASES: Record<StudyGroup, readonly SurveyPhase[]> = {
  A: ['pre', 'post', 'followup'],
  B: ['pre', 'post'],
};

/** 문항 (Q1은 역문항: 분석할 때 6 - 점수로 역코딩한다) */
export const SURVEY_QUESTIONS: Record<SurveyItem, { text: string; reverse?: boolean }> = {
  q1: { text: '나는 상대방이 어떤 사람인지 잘 모르겠다.', reverse: true },
  q2: { text: '상대방의 관심사와 성향을 어느 정도 파악했다고 느낀다.' },
  q3: { text: '실제 상대방과 대화를 시작할 때 무엇을 이야기하면 좋을지 알 것 같다.' },
  q4: { text: '토키와의 대화에서 얻은 소재를 실제 대화에서 활용했다.' },
};

/**
 * 매칭에서 한 행동으로 정해지는 그룹. 이미 정해졌으면 그대로 둔다.
 * DB에서는 chat_rooms 트리거 set_study_group()이 같은 일을 한다 (메모리 저장소가 이 함수를 쓴다).
 */
export function decideStudyGroup(room: { studyGroup: StudyGroup | null; personaTurns: number; realRequestedAt: Date | null }): StudyGroup | null {
  if (room.studyGroup) return room.studyGroup;
  if (room.personaTurns > 0) return 'A';
  if (room.realRequestedAt) return 'B';
  return null;
}

/** 역문항 Q1의 역코딩 (6 - 점수) */
export function reverseScore(score: number): number {
  return SCALE_MIN + SCALE_MAX - score;
}

export interface SurveyAnswerInput {
  phase: SurveyPhase;
  skipped: boolean;
  q1?: number | null;
  q2?: number | null;
  q3?: number | null;
  q4?: number | null;
}

/** 저장할 점수: 그 단계 문항만 남기고 나머지는 null. 건너뛰면 모두 null. 잘못된 입력이면 오류 문구 */
export function normalizeAnswers(input: SurveyAnswerInput): { scores: Record<SurveyItem, number | null> } | { error: string } {
  const scores: Record<SurveyItem, number | null> = { q1: null, q2: null, q3: null, q4: null };
  if (input.skipped) return { scores };
  for (const item of PHASE_ITEMS[input.phase]) {
    const v = input[item];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < SCALE_MIN || v > SCALE_MAX) {
      return { error: '모든 문항에 1~5 중 하나를 골라 주세요.' };
    }
    scores[item] = v;
  }
  return { scores };
}

/** 이 매칭이 설문 대상인지: 내가 연 처음 3번의 매칭이고, 가상 프로필이 아니다 */
export function isSurveyEligible(s: { isMock: boolean; isInitiator: boolean; matchIndex: number }): boolean {
  return !s.isMock && s.isInitiator && s.matchIndex < SURVEY_MATCH_LIMIT;
}

/** 지금 이 매칭에서 띄워야 하는 설문 단계를 정한다 */
export function dueSurveyPhases(s: {
  /** isSurveyEligible 결과 */
  eligible: boolean;
  /** 이미 저장한(답했거나 건너뛴) 단계 */
  recorded: readonly SurveyPhase[];
  room: { mode: 'persona' | 'real'; studyGroup: StudyGroup | null };
  realMessageCount: number;
}): SurveyPhase[] {
  if (!s.eligible) return [];
  return SURVEY_PHASES.filter((phase) => {
    if (s.recorded.includes(phase)) return false;
    // 사전 설문은 그룹이 정해지기 전에만 (토키에게 말을 걸지도, 실제 대화를 요청하지도 않았을 때)
    if (phase === 'pre') return s.room.mode === 'persona' && s.room.studyGroup === null;
    // 후속 설문은 토키와 대화한 A 매칭에서, 실제 대화 메시지가 10개 이상 오간 뒤에
    if (phase === 'followup') {
      return s.room.studyGroup === 'A' && s.room.mode === 'real' && s.realMessageCount >= FOLLOWUP_MESSAGE_THRESHOLD;
    }
    // 사후 설문은 '대화하기'를 누를 때 (아직 안 했으면 언제든)
    return true;
  });
}

// ---------------------------------------------------------------- 관리자 통계

/** 저장된 응답 한 건 */
export interface SurveyResponse {
  userId: string;
  matchId: string;
  /** 그 매칭의 그룹 (응답에 저장하지 않고 매칭에서 가져온다). 사전 설문만 하고 나간 매칭은 null */
  group: StudyGroup | null;
  phase: SurveyPhase;
  q1: number | null;
  q2: number | null;
  q3: number | null;
  q4: number | null;
  skipped: boolean;
  createdAt: Date;
}

/** 매칭 한 건의 실제 대화 메시지 수 (가상 프로필이 연 매칭은 뺀다) */
export interface MatchMessageCount {
  matchId: string;
  /** 매칭에서 한 행동으로 정해진 그룹. 아직 미정이면 null */
  group: StudyGroup | null;
  realStarted: boolean;
  realMessageCount: number;
  /** 토키 모의 대화 횟수 (chat_rooms.persona_turns) */
  personaTurns: number;
  createdAt: Date;
}

export type SurveyRange = '7d' | '30d' | 'all';
export const SURVEY_RANGES: readonly SurveyRange[] = ['7d', '30d', 'all'];

/** 기간 필터의 시작 시각 (전체면 null) */
export function rangeStart(range: SurveyRange, now: Date): Date | null {
  if (range === 'all') return null;
  const days = range === '7d' ? 7 : 30;
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}

/** 평균과 표본 수. 표본이 없으면 mean은 null */
export interface Mean {
  mean: number | null;
  n: number;
}

function mean(values: number[]): Mean {
  if (values.length === 0) return { mean: null, n: 0 };
  const sum = values.reduce((a, b) => a + b, 0);
  return { mean: Math.round((sum / values.length) * 100) / 100, n: values.length };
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
 * 추천 1순위 통계: post 응답을 그 매치의 토키 대화 횟수(0~5)로 묶는다.
 * B 매치(토키 없이 바로 요청)는 0회 묶음에 들어간다 — 요청한 뒤 수락을 기다리며 토키와 이야기했더라도
 * 사후 설문은 요청 직전에 받았으므로 0회로 본다. A 매치는 1~5회.
 * 매치 정보(matches)에 없는 응답(기간 밖에서 열린 매치)은 뺀다. 건너뛴 응답은 처음부터 빠져 있다.
 */
function turnsEffectOf(answered: readonly SurveyResponse[], matches: readonly MatchMessageCount[]): SurveySummary['turnsEffect'] {
  const turnsOf = new Map(matches.map((m) => [m.matchId, m.group === 'B' ? 0 : m.personaTurns]));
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

/** 토키 대화 횟수 한 묶음: 그 횟수로 대화한 매치의 post 평균 (0회 = B 매치) */
export interface TurnsBucket {
  /** 토키 모의 대화 횟수 (0~5, 첫마디는 세지 않음) */
  turns: number;
  q1r: Mean;
  q2: Mean;
  q3: Mean;
}

export interface SurveySummary {
  range: SurveyRange;
  since: number | null;
  /** 매칭 수: 토키와 대화한(A) / 대화 없이 바로 요청한(B) / 아직 미정 */
  choice: { A: number; B: number; undecided: number };
  /** 그룹별 사전 vs 사후 (Q1은 역코딩 후). 사전 설문도 그 매칭이 나중에 어느 그룹이 됐는지로 묶는다 */
  prePost: Record<StudyGroup, { pre: { q1r: Mean; q2: Mean }; post: { q1r: Mean; q2: Mean } }>;
  /** 사후 설문 A vs B (Q1은 역코딩 후) */
  postByGroup: Record<StudyGroup, { q1r: Mean; q2: Mean; q3: Mean }>;
  /** A 매칭의 후속 설문 Q4 */
  followupQ4: Mean;
  /** 그룹별 실제 대화 평균 메시지 수 (실제 대화를 시작한 매칭 기준) */
  messages: Record<StudyGroup, { matches: number; mean: number | null }>;
  /** 단계·그룹별 응답 수와 건너뛰기 비율 */
  responses: { group: StudyGroup; phase: SurveyPhase; total: number; skipped: number; skipRate: number | null }[];
  /**
   * 토키 대화 횟수별 post 평균 (0회 = B, 1~5회 = A). 대화를 많이 할수록 불확실성이 줄어드는지 본다.
   * trend.r: 대화 횟수와 세 문항 평균(Q1 역코딩·Q2·Q3)의 피어슨 상관계수 (-1~1, 응답 3개 미만이면 null)
   */
  turnsEffect: { buckets: TurnsBucket[]; trend: { r: number | null; n: number } };
}

/** 관리자 화면용 집계. 건너뛴 응답은 평균에서 뺀다 */
export function summarizeSurvey(
  range: SurveyRange,
  since: Date | null,
  rows: readonly SurveyResponse[],
  matches: readonly MatchMessageCount[],
): SurveySummary {
  const answered = rows.filter((r) => !r.skipped);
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
  const messagesOf = (g: StudyGroup) => {
    const started = matches.filter((m) => m.group === g && m.realStarted);
    return { matches: started.length, mean: mean(started.map((m) => m.realMessageCount)).mean };
  };
  const responses = STUDY_GROUPS.flatMap((group) =>
    GROUP_PHASES[group].map((phase) => {
      const list = rows.filter((r) => r.group === group && r.phase === phase);
      const skipped = list.filter((r) => r.skipped).length;
      return { group, phase, total: list.length, skipped, skipRate: list.length ? Math.round((skipped / list.length) * 1000) / 1000 : null };
    }),
  );
  return {
    range,
    since: since ? since.getTime() : null,
    choice: {
      A: matches.filter((m) => m.group === 'A').length,
      B: matches.filter((m) => m.group === 'B').length,
      undecided: matches.filter((m) => m.group === null).length,
    },
    prePost: { A: prePostOf('A'), B: prePostOf('B') },
    postByGroup: { A: postOf('A'), B: postOf('B') },
    followupQ4: pick('A', 'followup', 'q4'),
    messages: { A: messagesOf('A'), B: messagesOf('B') },
    responses,
    turnsEffect: turnsEffectOf(answered, matches),
  };
}
