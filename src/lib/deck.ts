import type { Match, MockProfile, PersonaCard } from '../types';
import { keywordMatch } from './matching';

/** 넘긴(No) 프로필을 되돌릴 수 있는 최대 횟수 */
export const UNDO_LIMIT = 3;
/** 이만큼 넘기면 '넘긴 프로필 다시 보기'를 쓸 수 있다 */
export const PASSES_BEFORE_RESET = 10;
/** 남은 사람의 일치도가 모두 이 값(%) 미만이면 '넘긴 프로필 다시 보기'를 쓸 수 있다 */
export const LOW_MATCH_THRESHOLD = 30;
/**
 * 가중 무작위에서 일치도에 더하는 기본 가중치.
 * 일치도가 0%인 사람도 앞에 나올 수 있게 하고, 일치도 차이가 순서를 지나치게 좌우하지 않게 한다.
 */
const BASE_WEIGHT = 20;

/**
 * 가중 무작위 순서 (Efraimidis–Spirakis 방식).
 * 일치도가 높을수록 앞에 나올 확률이 높지만, 순서를 정하는 기준은 아니다.
 * 일치도는 관계를 예측하지 않는 "참고용" 수치이므로 무작위성을 섞는다.
 */
export function weightedShuffle(matches: Match[], random: () => number = Math.random): string[] {
  return matches
    .map((m) => {
      const weight = BASE_WEIGHT + Math.max(0, m.score);
      const u = Math.max(random(), Number.EPSILON);
      return { id: m.profileId, key: Math.pow(u, 1 / weight) };
    })
    .sort((a, b) => b.key - a.key)
    .map((x) => x.id);
}

/** 모든 프로필의 순서를 새로 섞는다 */
export function shuffleDeck(
  me: PersonaCard,
  profiles: MockProfile[],
  random: () => number = Math.random,
): string[] {
  const matches = profiles.map((p) => ({ ...keywordMatch(me, p.persona), profileId: p.id }));
  return weightedShuffle(matches, random);
}

/**
 * 저장해 둔 순서(order)대로, 아직 넘기지 않은 프로필을 보여 준다.
 * 순서는 섞을 때 한 번만 정하므로 넘길 때마다 바뀌지 않는다.
 * order에 없는 새 프로필은 맨 뒤에 붙는다.
 */
export function buildQueue(
  me: PersonaCard,
  profiles: MockProfile[],
  order: string[],
  swipedIds: string[],
): Match[] {
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const known = order.filter((id) => byId.has(id));
  const extra = profiles.map((p) => p.id).filter((id) => !known.includes(id));
  return [...known, ...extra]
    .filter((id) => !swipedIds.includes(id))
    .map((id) => ({ ...keywordMatch(me, byId.get(id)!.persona), profileId: id }));
}

/** 넘긴 기록에 추가하고, 되돌리기 목록은 최근 UNDO_LIMIT개만 남긴다 */
export function pushUndo(undo: string[], profileId: string): string[] {
  return [...undo.filter((id) => id !== profileId), profileId].slice(-UNDO_LIMIT);
}

/**
 * '넘긴 프로필 다시 보기'를 쓸 수 있는지.
 * 넘긴 프로필이 있어야 하며, 다음 중 하나를 만족하면 된다.
 * - 마지막으로 다시 보기를 한 뒤 PASSES_BEFORE_RESET번 이상 넘겼다
 * - 남은 사람이 없다
 * - 남은 사람의 일치도가 모두 LOW_MATCH_THRESHOLD% 미만이다
 */
export function canResetPassed(opts: {
  passedCount: number;
  passesSinceReset: number;
  queue: Match[];
}): boolean {
  if (opts.passedCount === 0) return false;
  if (opts.passesSinceReset >= PASSES_BEFORE_RESET) return true;
  if (opts.queue.length === 0) return true;
  return opts.queue.every((m) => m.score < LOW_MATCH_THRESHOLD);
}
