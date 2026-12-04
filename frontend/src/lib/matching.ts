import { MOCK_PROFILES } from '../data/mockProfiles';
import type { Match, MockProfile, PersonaCard } from '../types';

/**
 * 페르소나 카드 일치도 (참고용). 백엔드 domain/matching.ts와 같은 로직.
 *
 * 점수: 글자 n-gram TF-IDF 코사인 유사도 (0~100).
 *   형태소 분석기 없이 조사·어미가 달라도("사랑을"·"사랑이") 겹치는 글자 조각으로 비슷함을 잡는다.
 *   - 카드 문장의 틀("답변에서 … 경향이 보여요" 등)은 먼저 지운다
 *   - 두 가지로 벡터화해 코사인 유사도를 평균한다
 *       ① 공백을 지운 텍스트의 글자 1~6gram
 *       ② 단어 경계 안의 글자 2~6gram (sklearn char_wb와 같은 방식)
 *   - IDF는 서비스에 있는 모든 카드(가상 프로필 + 실제 사용자)로 계산한다: ln(N / df).
 *     모든 카드에 나오는 글자 조각은 0이 되어 점수에 영향을 주지 않는다.
 *
 * 공통점·차이점: 취미·가치관 라벨끼리 비교한다 ("운동·산책"은 "운동", "산책"으로 나눈다).
 *
 * extractNouns/cardNouns(정규식 명사 추출)는 목업 카드 작성기용으로 남겨 둔다. 점수에는 쓰지 않는다.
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
  // "관계에서 …를 소중히 여기는"). 모든 카드에 들어가서 일치도를 부풀리므로 뺀다 (서버와 같음).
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
    [...card.hobbies, ...card.personality, card.tone, ...card.values, card.ideal].join(' '),
  );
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

// ---------------------------------------------------------------- 점수: 글자 n-gram TF-IDF

/**
 * 카드 문장의 틀. 모든 카드에 같은 꼴로 들어가서 일치도를 부풀리므로 벡터화 전에 지운다.
 * (카드 작성기 프롬프트·목업 작성기·가상 프로필이 쓰는 표현)
 */
const TEMPLATE_PATTERNS: RegExp[] = [
  /답변을 보면/g,
  /답변에서/g,
  /(같은\s*)?(경향|모습)이\s*보여요/g,
  /(이런\s*)?말투를\s*편하게\s*느끼는\s*것\s*같아요/g,
  /편하게\s*(느끼는|여기는)\s*것\s*같아요/g,
  /것\s*같아요/g,
];

/** 카드 전체를 한 줄로 (틀 문장·문장부호 제거, 소문자) */
export function cardText(card: PersonaCard): string {
  let text = [...card.hobbies, ...card.personality, card.tone, ...card.values, card.ideal].join(' ');
  for (const re of TEMPLATE_PATTERNS) text = text.replace(re, ' ');
  return text
    .toLowerCase()
    .replace(/[^0-9a-z가-힣\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** ① 공백을 지운 텍스트의 글자 1~6gram */
function charNgrams(text: string, min = 1, max = 6): string[] {
  const s = text.replace(/\s+/g, '');
  const grams: string[] = [];
  for (let n = min; n <= max; n++) for (let i = 0; i + n <= s.length; i++) grams.push(s.slice(i, i + n));
  return grams;
}

/** ② 단어 경계 안의 글자 2~6gram. 단어 앞뒤에 공백을 붙여 단어 시작·끝을 구분한다 (sklearn char_wb와 같음) */
function charWbNgrams(text: string, min = 2, max = 6): string[] {
  const grams: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const w = ` ${word} `;
    for (let n = min; n <= max; n++) {
      if (w.length < n) {
        grams.push(w);
        break;
      }
      for (let i = 0; i + n <= w.length; i++) grams.push(w.slice(i, i + n));
    }
  }
  return grams;
}

const ANALYZERS = [charNgrams, charWbNgrams];

/** 카드 묶음에서 계산한 IDF. analyzer마다 글자 조각 → 등장한 카드 수 */
export interface IdfTable {
  size: number;
  df: Map<string, number>[];
}

/** 일치도를 계산할 기준 카드들(서비스에 있는 모든 카드)로 IDF를 만든다 */
export function buildIdf(cards: PersonaCard[]): IdfTable {
  const df = ANALYZERS.map(() => new Map<string, number>());
  for (const card of cards) {
    const text = cardText(card);
    ANALYZERS.forEach((analyze, k) => {
      for (const g of new Set(analyze(text))) df[k].set(g, (df[k].get(g) ?? 0) + 1);
    });
  }
  return { size: cards.length, df };
}

/** 보정 없는 IDF: ln(N / df). 모든 카드에 나오면 0. 기준에 없던 조각은 df=1로 본다 */
function idfOf(table: IdfTable, k: number, gram: string): number {
  const df = Math.max(1, table.df[k].get(gram) ?? 0);
  return Math.log(Math.max(table.size, df) / df);
}

/** analyzer마다 TF-IDF 벡터 */
function tfidfVectors(card: PersonaCard, table: IdfTable): Map<string, number>[] {
  const text = cardText(card);
  return ANALYZERS.map((analyze, k) => {
    const v = new Map<string, number>();
    for (const g of analyze(text)) v.set(g, (v.get(g) ?? 0) + 1);
    for (const [g, tf] of v) {
      const w = tf * idfOf(table, k, g);
      if (w > 0) v.set(g, w);
      else v.delete(g);
    }
    return v;
  });
}

/** 두 카드의 글자 n-gram TF-IDF 코사인 유사도 평균 (0~1) */
function textSimilarity(me: PersonaCard, other: PersonaCard, table: IdfTable): number {
  const a = tfidfVectors(me, table);
  const b = tfidfVectors(other, table);
  return a.reduce((sum, v, k) => sum + cosineSimilarity(v, b[k]), 0) / a.length;
}

// ---------------------------------------------------------------- 공통점·차이점: 라벨 비교

/** 취미·가치관 라벨. 복합 라벨("운동·산책")은 나눈다 */
export function cardLabels(card: PersonaCard): string[] {
  const labels = [...card.hobbies, ...card.values]
    .flatMap((l) => l.split(/[·,/]/))
    .map((l) => l.trim())
    .filter(Boolean);
  return [...new Set(labels)];
}

/**
 * 카드 일치도 (0~100). 참고용 · 키워드가 겹치는 정도일 뿐, 관계의 결과를 예측하지 않는다.
 * idf: 서비스에 있는 모든 카드로 만든 IDF (buildIdf). 없으면 가상 프로필 + 두 카드로 만든다
 * (두 카드만으로는 겹치는 조각이 모두 "모든 카드에 나옴"이 되어 0점이 되므로).
 */
export function keywordMatch(me: PersonaCard, other: PersonaCard, idf?: IdfTable): Omit<Match, 'profileId'> {
  const table = idf ?? buildIdf([...MOCK_PROFILES.map((p) => p.persona), me, other]);
  const score = Math.round(textSimilarity(me, other, table) * 100);
  const mine = new Set(cardLabels(me));
  const theirs = cardLabels(other);
  const common = theirs.filter((l) => mine.has(l));
  const different = theirs.filter((l) => !mine.has(l));
  return { score, common, different };
}

/** 일치도 높은 순으로 정렬한 추천 목록 (이미 넘긴 프로필 제외). IDF는 나 + 모든 프로필로 계산한다 */
export function rankProfiles(
  me: PersonaCard,
  profiles: MockProfile[],
  excludeIds: string[] = [],
): Match[] {
  const idf = buildIdf([me, ...profiles.map((p) => p.persona)]);
  const exclude = new Set(excludeIds);
  return profiles
    .filter((p) => !exclude.has(p.id))
    .map((p) => ({ ...keywordMatch(me, p.persona, idf), profileId: p.id }))
    .sort((x, y) => y.score - x.score || y.common.length - x.common.length);
}
