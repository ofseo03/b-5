import { MAX_PERSONA_TURNS } from './personaChat.js';

/**
 * '불확실성 감소 이론' 기반 설문 (A/B 실험).
 * 같은 규칙이 DB(database/migrations/017_uncertainty_survey.sql, 019_study_group_by_behavior.sql)와
 * 프론트 데모(frontend/src/lib/survey.ts)에도 있다.
 *
 * 그룹은 가입할 때 정하지 않는다. 모두 같은 흐름(상대의 AI 토키와 먼저 대화할 수 있음)을 쓰고,
 * 매칭(대화방)마다 그 사람이 실제로 한 행동으로 정해진다 (Room.studyGroup):
 * - A: 토키와 한 번도 대화하지 않고 '대화하기'로 바로 실제 대화를 요청했다 (AI 대화 없음)
 * - B: 토키에게 먼저 말을 걸었다 (모의 대화 1회 이상, AI 대화 있음)
 * - null: 아직 둘 다 하지 않았다 (미정). 한 번 정해지면 바뀌지 않는다
 * 성별 등 다른 조건으로 나누지 않는다: 그룹·설문 규칙은 모든 사용자에게 똑같다.
 *
 * 설문 단계 (모두 같은 위치에서)
 * - 사전(pre): '대화하기'로 실제 대화를 요청할 때 (토키 대화를 했든 안 했든, 요청 직전)
 * - 사후(post): 실제 대화에서 내가 메시지를 3개 이상 보낸 뒤 (상대 메시지는 세지 않는다)
 * - 후속(followup): B 매칭만, 실제 대화 메시지 10개 이상 (두 사람 합) (Q4가 '토키 대화에서 얻은 소재'를 묻는다)
 * 가상 프로필이 연 매칭은 실험에 넣지 않는다.
 */
export type StudyGroup = 'A' | 'B';
export const STUDY_GROUPS: readonly StudyGroup[] = ['A', 'B'];

export type SurveyPhase = 'pre' | 'post' | 'followup';
export const SURVEY_PHASES: readonly SurveyPhase[] = ['pre', 'post', 'followup'];

export type SurveyItem = 'q1' | 'q2' | 'q3' | 'q4';

/** 사용자당 설문을 띄우는 매칭 수 (처음 3번) */
export const SURVEY_MATCH_LIMIT = 3;
/** 사후 설문을 띄우는, 내가 실제 대화에서 보낸 메시지 수 (상대 메시지는 세지 않는다) */
export const POST_MESSAGE_THRESHOLD = 3;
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

/** 그룹별로 받는 단계 (후속 설문 Q4는 토키와 대화한 B만) */
export const GROUP_PHASES: Record<StudyGroup, readonly SurveyPhase[]> = {
  A: ['pre', 'post'],
  B: ['pre', 'post', 'followup'],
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
  // 토키에게 먼저 말을 걸면 B (AI 대화 있음), 대화 없이 실제 대화를 요청하면 A (AI 대화 없음)
  if (room.personaTurns > 0) return 'B';
  if (room.realRequestedAt) return 'A';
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

// ---------------------------------------------------------------- 관리자 통계

/** 저장된 응답 한 건 */
export interface SurveyResponse {
  userId: string;
  matchId: string;
  /** 그 매칭의 그룹 (응답에 저장하지 않고 매칭에서 가져온다). 아직 그룹이 정해지지 않은 매칭은 null */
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
 * A 매치(토키 없이 바로 요청)는 0회 묶음에 들어간다 — 요청한 뒤 수락을 기다리며 토키와 이야기했더라도
 * 요청할 때는 토키 대화가 없었으므로 0회로 본다. B 매치는 1~5회.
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

/** 토키 대화 횟수 한 묶음: 그 횟수로 대화한 매치의 post 평균 (0회 = A 매치) */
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
  /** 매칭 수: 대화 없이 바로 요청한(A) / 토키와 대화한(B) / 아직 미정 */
  choice: { A: number; B: number; undecided: number };
  /** 그룹별 사전(요청 직전) vs 사후(실제 대화 3메시지 뒤) (Q1은 역코딩 후) */
  prePost: Record<StudyGroup, { pre: { q1r: Mean; q2: Mean }; post: { q1r: Mean; q2: Mean } }>;
  /** 사후 설문 A vs B (Q1은 역코딩 후) */
  postByGroup: Record<StudyGroup, { q1r: Mean; q2: Mean; q3: Mean }>;
  /** B 매칭(토키와 대화)의 후속 설문 Q4 */
  followupQ4: Mean;
  /** 그룹별 실제 대화 평균 메시지 수 (실제 대화를 시작한 매칭 기준) */
  messages: Record<StudyGroup, { matches: number; mean: number | null }>;
  /** 단계·그룹별 응답 수와 건너뛰기 비율 */
  responses: { group: StudyGroup; phase: SurveyPhase; total: number; skipped: number; skipRate: number | null }[];
  /**
   * 토키 대화 횟수별 post 평균 (0회 = A, 1~5회 = B). 대화를 많이 할수록 불확실성이 줄어드는지 본다.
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
    followupQ4: pick('B', 'followup', 'q4'),
    messages: { A: messagesOf('A'), B: messagesOf('B') },
    responses,
    turnsEffect: turnsEffectOf(answered, matches),
  };
}
