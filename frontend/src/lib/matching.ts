import type { Match, MockProfile, PersonaCard } from '../types';

// 서버 backend/src/domain/matching.ts와 같은 규칙 (데모 모드에서도 같은 순서로 추천하도록 복사해 둔 것).
// 한쪽을 바꾸면 다른 쪽도 맞춘다.

/**
 * 명사 추출 기반 코사인 유사도 매칭.
 * 페르소나 카드 텍스트에서 정규식으로 명사형만 남겨 TF 벡터를 만들고,
 * 두 벡터의 코사인 유사도(0~100)로 추천 순서를 정한다.
 *
 * 정규식 기반이라 잘못된 명사가 섞일 수 있음은 감수한 근사치다.
 * - 형태소 분석기 없이 조사/어미를 근사 제거한다
 * - 카드가 짧고 키워드 중심이라 실용 수준으로 동작한다
 */

/** 꼬리 조사·어미: 긴 것부터 반복해서 뗀다 */
const SUFFIXES = [
  '에서는', '에게서', '이라고', '이라는', '으로써', '이라면',
  '에서', '에게', '한테', '부터', '까지', '처럼', '같이', '보다', '만큼', '이나', '이라', '이랑', '하고', '하고서',
  '은', '는', '이', '가', '을', '를', '의', '에', '엔', '와', '과', '도', '만', '로', '으로', '라', '랑', '께', '조차', '밖에', '마다',
  '이다', '이에요', '예요', '이야', '임', '함', '인', '임', '해요', '해', '해서', '하네', '하고', '되는', '된', '됨', '되',
].sort((a, b) => b.length - a.length);

/** 불용어: 조사 제거 후에도 남는 비명사 토큰 */
const STOPWORDS = new Set([
  '저는', '제가', '제', '것', '거', '게', '수', '줄', '때', '때문', '저', '우리', '너', '누구', '무엇', '뭐',
  '요즘', '많이', '조금', '전부', '다시', '항상', '자주', '가끔', '계속', '먼저', '그리고', '그런', '그', '이런', '저런',
  '같은', '같이', '좋아요', '좋아', '싶어요', '싶어', '해요', '해야', '합니다', '하는', '했어요', '했어', '했',
  '있어요', '있는', '없어요', '없는', '되요', '돼요', '보고', '보면', '하는', '하루', '시간', '정도',
  // 카드 문장의 틀에서 나오는 말 ("답변에서 … 경향이 보여요", "… 말투를 편하게 느끼는 것 같아요",
  // "관계에서 …를 소중히 여기는"). 모든 카드에 들어가서 일치도를 부풀리므로 뺀다.
  '답변', '경향', '모습', '보여요', '보여', '보이', '같아요', '말투', '편하게', '편해요', '느끼',
  '관계', '소중히', '여기', '상대', '들어', '보려', '이야기하', '읽어요',
]);

/** 토큰 끝에서 조사·어미를 뗀다 */
function stripSuffixes(token: string): string {
  let out = token;
  for (let i = 0; i < 3; i++) {
    let changed = false;
    for (const suffix of SUFFIXES) {
      if (out.length > suffix.length && out.endsWith(suffix)) {
        out = out.slice(0, -suffix.length);
        changed = true;
        break;
      }
    }
    if (!changed) break;
  }
  return out;
}

/** 텍스트에서 명사형 토큰만 남긴다 */
export function extractNouns(text: string): string[] {
  const tokens = text.match(/[가-힣]+|[A-Za-z][A-Za-z0-9]*/g) ?? [];
  const nouns: string[] = [];
  for (const token of tokens) {
    const stripped = stripSuffixes(token);
    // 한글 2자 이상 또는 영문 단어만 명사로 채택
    if (/^[가-힣]{2,}$|^[A-Za-z][A-Za-z0-9]*$/.test(stripped) && !STOPWORDS.has(stripped)) {
      nouns.push(stripped);
    }
  }
  return nouns;
}

/** 카드 전체에서 명사를 뽑는다 (취미·성격·말투·가치관·이상형 모두) */
export function cardNouns(card: PersonaCard): string[] {
  return extractNouns(
    [...card.hobbies, ...card.personality, card.tone, ...card.values, (card as { ideal?: string }).ideal ?? ''].join(' '),
  );
}

/** TF 벡터 */
function tf(nouns: string[]): Map<string, number> {
  const v = new Map<string, number>();
  for (const n of nouns) v.set(n, (v.get(n) ?? 0) + 1);
  return v;
}

/** 코사인 유사도 (0~1) */
export function cosineSimilarity(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [, value] of a) normA += value * value;
  for (const [, value] of b) normB += value * value;
  for (const [key, value] of a) {
    const other = b.get(key);
    if (other) dot += value * other;
  }
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * 명사 코사인 유사도 매칭 (0~100).
 * 참고용 · 키워드가 겹치는 정도일 뿐, 관계의 결과를 예측하지 않는다.
 */
export function keywordMatch(me: PersonaCard, other: PersonaCard): Omit<Match, 'profileId'> {
  const a = tf(cardNouns(me));
  const b = tf(cardNouns(other));
  const score = Math.round(cosineSimilarity(a, b) * 100);
  const common = [...a.keys()].filter((n) => b.has(n));
  const different = [...b.keys()].filter((n) => !a.has(n));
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
