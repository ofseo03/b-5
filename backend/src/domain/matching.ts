import { MOCK_PROFILES } from './mockProfiles.js';
import type { Match, MockProfile, PersonaCard } from './types.js';

/**
 * 페르소나 카드 일치도 (참고용).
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
 * 명사 추출(사전 + 조사 규칙)은 domain/nouns.ts에 있다 (서버 전용). 점수에는 쓰지 않는다.
 */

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

/** 벡터화 방법: ① 글자 1~6gram, ② 단어 경계 안 글자 2~6gram */
export const ANALYZERS = [charNgrams, charWbNgrams];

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

/** 보정 없는 IDF: ln(N / df). 모든 카드에 나오면 0. 기준에 없던 조각(df 0)은 df=1로 본다 */
export function idfValue(size: number, df: number): number {
  const d = Math.max(1, df);
  return Math.log(Math.max(size, d) / d);
}

function idfOf(table: IdfTable, k: number, gram: string): number {
  return idfValue(table.size, table.df[k].get(gram) ?? 0);
}

/** analyzer마다 글자 조각 → 등장 횟수 (TF). IDF와 무관해서 카드마다 한 번만 계산해 둘 수 있다 */
export function gramCounts(text: string): Map<string, number>[] {
  return ANALYZERS.map((analyze) => {
    const v = new Map<string, number>();
    for (const g of analyze(text)) v.set(g, (v.get(g) ?? 0) + 1);
    return v;
  });
}

/** analyzer마다 TF-IDF 벡터 */
function tfidfVectors(card: PersonaCard, table: IdfTable): Map<string, number>[] {
  return gramCounts(cardText(card)).map((v, k) => {
    for (const [g, tf] of v) {
      const w = tf * idfOf(table, k, g);
      if (w > 0) v.set(g, w);
      else v.delete(g);
    }
    return v;
  });
}

/** 두 카드의 글자 n-gram TF-IDF 코사인 유사도 평균 (0~1). 내 벡터는 미리 계산해 넘길 수 있다 */
function textSimilarity(a: Map<string, number>[], other: PersonaCard, table: IdfTable): number {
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
  return matchWith(me, tfidfVectors(me, table), other, table);
}

function matchWith(me: PersonaCard, myVectors: Map<string, number>[], other: PersonaCard, table: IdfTable): Omit<Match, 'profileId'> {
  const score = Math.round(textSimilarity(myVectors, other, table) * 100);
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
  const myVectors = tfidfVectors(me, idf); // 내 벡터는 한 번만 계산한다
  const exclude = new Set(excludeIds);
  return profiles
    .filter((p) => !exclude.has(p.id))
    .map((p) => ({ ...matchWith(me, myVectors, p.persona, idf), profileId: p.id }))
    .sort((x, y) => y.score - x.score || y.common.length - x.common.length);
}
