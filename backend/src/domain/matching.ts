import type { Match, MockProfile, PersonaCard } from './types.js';

function keywordsOf(p: PersonaCard): string[] {
  return Array.from(new Set([...p.interests, ...p.values]));
}

/**
 * 관심사·가치관 키워드 일치도 (0~100).
 * 단순 키워드 겹침 비율일 뿐, 관계의 결과를 예측하지 않는 "참고용" 수치다.
 */
export function keywordMatch(me: PersonaCard, other: PersonaCard): Omit<Match, 'profileId'> {
  const a = keywordsOf(me);
  const b = keywordsOf(other);
  const common = a.filter((k) => b.includes(k));
  const union = new Set([...a, ...b]);
  const score = union.size === 0 ? 0 : Math.round((common.length / union.size) * 100);
  const different = b.filter((k) => !a.includes(k));
  return { score, common, different };
}

/** 일치도 높은 순으로 정렬한 추천 목록 (이미 넘긴 프로필 제외) */
export function rankProfiles(
  me: PersonaCard,
  profiles: MockProfile[],
  excludeIds: string[] = [],
): Match[] {
  return profiles
    .filter((p) => !excludeIds.includes(p.id))
    .map((p) => ({ ...keywordMatch(me, p.persona), profileId: p.id }))
    .sort((x, y) => y.score - x.score || y.common.length - x.common.length);
}
