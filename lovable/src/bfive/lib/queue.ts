/**
 * '조금 더 고민할게요'로 미룬 프로필을 목록 맨 뒤로 보낸다 (미룬 순서대로).
 * 넘긴 것(Yes/No)으로 기록하지 않고, 나머지 순서는 그대로다. 하루 횟수 차감은 서버에서 처리한다.
 */
export function orderWithDeferred<T extends { profile: { id: string } }>(items: T[], deferred: string[]): T[] {
  const rank = (item: T) => deferred.indexOf(item.profile.id);
  return [...items.filter((x) => rank(x) < 0), ...items.filter((x) => rank(x) >= 0).sort((a, b) => rank(a) - rank(b))];
}

/** 미룬 목록에 프로필을 더한다 (다시 미루면 맨 뒤로) */
export function deferProfile(deferred: string[], profileId: string): string[] {
  return [...deferred.filter((id) => id !== profileId), profileId];
}
