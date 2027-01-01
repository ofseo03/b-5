/** 연령 규칙: 성인만 가입, 추천은 가까운 연령대 먼저, 너무 차이 나면 추천하지 않는다 */

/** 가입할 수 있는 가장 어린 나이 (만 나이) */
export const ADULT_AGE = 19;
/** 입력할 수 있는 가장 많은 나이 */
export const AGE_MAX = 99;
/** 이 차이 안이면 '비슷한 연령대'로 보고 먼저 추천한다 */
export const CLOSE_AGE_GAP = 5;
/** 이 차이를 넘으면 추천·매칭하지 않는다 */
export const MAX_AGE_GAP = 10;

/** 나이로 쓸 수 있는 값인지 (1~99 정수) */
export function isAgeNumber(age: unknown): age is number {
  return typeof age === 'number' && Number.isInteger(age) && age >= 1 && age <= AGE_MAX;
}

/** 성인 나이인지 */
export function isAdultAge(age: unknown): age is number {
  return isAgeNumber(age) && age >= ADULT_AGE;
}

/** 입력칸 글자를 나이로 바꾼다. 숫자가 아니면 null */
export function parseAge(text: string): number | null {
  if (!/^\d{1,2}$/.test(text)) return null;
  const n = Number(text);
  return isAgeNumber(n) ? n : null;
}

/**
 * 추천 순서에 쓰는 연령 구간.
 * 0: 차이 5 이하 (먼저 추천), 1: 차이 6~10, 2: 한쪽 연령을 모름 (거르지 않고 뒤에), null: 차이 10 초과 (추천하지 않음)
 */
export function ageBand(mine: number | null | undefined, theirs: number | null | undefined): 0 | 1 | 2 | null {
  if (mine == null || theirs == null) return 2;
  const gap = Math.abs(mine - theirs);
  if (gap <= CLOSE_AGE_GAP) return 0;
  if (gap <= MAX_AGE_GAP) return 1;
  return null;
}
