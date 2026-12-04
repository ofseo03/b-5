import { NOUN_DICTIONARY } from './nounDictionary.js';
import type { PersonaCard } from './types.js';

/**
 * 명사 추출 (서버 전용: 목업 카드 작성기가 답변에서 라벨을 뽑을 때 쓴다).
 * 일치도 점수에는 쓰지 않는다 (점수는 domain/matching.ts의 글자 n-gram).
 *
 * 1. 토큰이 명사 사전(nounDictionary.ts)에 있으면 그대로 둔다: 고양이, 어린이, 민주주의
 * 2. 조사·어미를 떼 가며 나오는 형태 중 사전에 있는 가장 긴 것을 고른다: 고양이랑 → 고양이, 사람이랑 → 사람
 * 3. 사전에 없는 단어(신조어 등)는 규칙으로만 뗀다: 보드게임을 → 보드게임
 *
 * 규칙
 * - 받침: '이·을·은·과·으로'는 받침 뒤에만, '가·를·는·와·로'는 받침 없는 글자 뒤에만 붙는다.
 *   그래서 음악가, 피부과는 자르지 않는다.
 * - 겹침: '이·가·을·를·은·는·의'는 맨 끝 조사로만 뗀다 (어린이가 → 어린이, '어린'까지 가지 않는다).
 * - 받침 뒤 '는'으로 끝나는 토큰은 동사 관형형이라 버린다 (받는, 먹는, 맛있는).
 * - 한 글자는 ONE_CHAR_NOUNS만 남긴다.
 */

/** 꼬리 조사·어미 (긴 것부터) */
const SUFFIXES = [
  '에서는', '에게서', '이라고', '이라는', '으로써', '이라면', '하고서',
  '에서', '에게', '한테', '부터', '까지', '처럼', '같이', '보다', '만큼', '이나', '이라', '이랑', '하고', '하는', '하며', '하기',
  '은', '는', '이', '가', '을', '를', '의', '에', '엔', '와', '과', '도', '만', '로', '으로', '라', '랑', '께', '조차', '밖에', '마다',
  '이다', '이에요', '예요', '이야', '함', '인', '한', '해요', '해', '해서', '하네', '되는', '된', '됨', '되',
].sort((a, b) => b.length - a.length);

/** 받침 있는 글자 뒤에만 붙는 조사 */
const AFTER_BATCHIM = new Set(['이', '을', '은', '과', '으로', '으로써', '이랑', '이나', '이라', '이라고', '이라는', '이라면', '이다', '이에요', '이야']);
/** 받침 없는 글자 뒤에만 붙는 조사 ('로'는 ㄹ 받침 뒤에도 붙는다) */
const AFTER_VOWEL = new Set(['가', '를', '는', '와', '랑', '라', '로', '예요']);
/** 서로 겹쳐 붙지 않는 조사: 맨 끝에서만 뗀다 */
const CASE_PARTICLES = new Set(['이', '가', '을', '를', '은', '는', '의']);

/** 한 글자 조사. 한 글자만 남을 때는 조사만 뗄 수 있다 */
const PARTICLES = new Set(['은', '는', '이', '가', '을', '를', '의', '에', '엔', '와', '과', '도', '만', '로', '라', '랑', '께']);

/** 명사로 남기는 한 글자 단어 */
const ONE_CHAR_NOUNS = new Set([
  '책', '술', '춤', '꽃', '차', '산', '빵', '별', '물', '밥', '집', '꿈', '옷', '맛', '숲', '섬', '글', '곡',
  '말', '일', '밤', '눈', '돈', '몸', '앞', '뒤', '날', '길', '맘', '팀', '펜', '폰', '회', '강',
]);

/**
 * 조사를 떼고 버리는 한 글자: 대명사·의존명사, 자주 쓰는 동사·형용사 줄기.
 * '가', '사', '작', '놀', '하'는 넣지 않는다: '가을', '사랑', '작가', '놀이', '하와이'가 잘린다.
 */
const ONE_CHAR_DROP = new Set([
  '나', '내', '너', '네', '저', '제', '그', '것', '거', '게', '수', '줄', '때',
  '보', '오', '받', '주', '많', '좋', '먹', '되', '있', '없', '같', '크', '쓰', '듣',
]);

/** 불용어: 사전에 있어도 명사로 쓰지 않는 말, 조사를 떼도 남는 비명사 */
const STOPWORDS = new Set([
  '요즘', '많이', '조금', '전부', '다시', '항상', '자주', '가끔', '계속', '먼저', '그리고', '그런', '그', '이런', '저런',
  '같은', '같이', '좋아요', '좋아', '싶어요', '싶어', '해요', '해야', '합니다', '하는', '했어요', '했어', '했',
  '있어요', '있는', '없어요', '없는', '되요', '돼요', '보고', '보면', '하루', '시간', '정도',
  // 대명사·관형형·부사
  '나', '내', '네', '우리', '좋은', '예쁜', '가는', '사는', '작은', '함께', '별로', '정말', '진짜', '너무', '그냥', '모두', '가장', '거의',
  // 카드 문장의 틀에서 나오는 말 ("답변에서 … 경향이 보여요", "… 말투를 편하게 느끼는 것 같아요")
  '답변', '경향', '모습', '보여요', '보여', '보이', '같아요', '말투', '편하게', '편해요', '느끼',
  '관계', '소중히', '여기', '상대', '들어', '보려', '이야기하', '읽어요',
]);

const EN_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'to', 'of', 'in', 'on', 'at', 'for', 'with', 'is', 'are', 'am', 'be',
  'i', 'me', 'my', 'you', 'your', 'we', 'it', 'this', 'that', 'like', 'love', 'so', 'very', 'really',
]);

/** 마지막 글자의 받침 번호 (0: 받침 없음, 8: ㄹ). 한글 음절이 아니면 -1 */
function batchim(word: string): number {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return code >= 0 && code < 11172 ? code % 28 : -1;
}

function fitsBatchim(rest: string, suffix: string): boolean {
  const b = batchim(rest);
  if (b < 0) return true;
  if (AFTER_BATCHIM.has(suffix)) return b > 0;
  if (suffix === '로') return b === 0 || b === 8;
  if (AFTER_VOWEL.has(suffix)) return b === 0;
  return true;
}

/** 꼬리 하나를 뗀 형태들 (규칙에 맞는 것만, 긴 꼬리부터) */
function stripOnce(word: string, outermost: boolean): string[] {
  const out: string[] = [];
  for (const suffix of SUFFIXES) {
    if (word.length <= suffix.length || !word.endsWith(suffix)) continue;
    if (!outermost && CASE_PARTICLES.has(suffix)) continue;
    const rest = word.slice(0, -suffix.length);
    if (!fitsBatchim(rest, suffix)) continue;
    const oneCharOk = (PARTICLES.has(suffix) || AFTER_BATCHIM.has(suffix)) && (ONE_CHAR_NOUNS.has(rest) || ONE_CHAR_DROP.has(rest));
    if (rest.length >= 2 || oneCharOk) out.push(rest);
  }
  return out;
}

/** 토큰을 명사 형태로 줄인다. 버릴 토큰이면 빈 문자열 */
function toNoun(token: string): string {
  if (NOUN_DICTIONARY.has(token)) return token;
  if (token.length >= 2 && token.endsWith('는') && batchim(token.slice(0, -1)) > 0) return '';

  // 떼어 가며 나오는 모든 형태 중 사전에 있는 가장 긴 것
  let best = '';
  const seen = new Set<string>();
  const visit = (word: string, outermost: boolean) => {
    for (const rest of stripOnce(word, outermost)) {
      if (seen.has(rest)) continue;
      seen.add(rest);
      if (NOUN_DICTIONARY.has(rest)) {
        if (rest.length > best.length) best = rest;
      } else {
        visit(rest, false);
      }
    }
  };
  visit(token, true);
  if (best) return best;

  // 사전에 없으면 가장 긴 꼬리부터 더 뗄 게 없을 때까지
  let word = token;
  for (let outermost = true; ; outermost = false) {
    const next = stripOnce(word, outermost)[0];
    if (next === undefined) return word;
    word = next;
  }
}

/**
 * 텍스트에서 명사형 토큰만 남긴다.
 * TODO: 'K팝', '20대'처럼 한글과 영문·숫자가 섞인 토큰은 지금 나뉘어 처리된다.
 */
export function extractNouns(text: string): string[] {
  const tokens = text.match(/[가-힣]+|[A-Za-z][A-Za-z0-9]*/g) ?? [];
  const nouns: string[] = [];
  for (const token of tokens) {
    if (/^[A-Za-z]/.test(token)) {
      const word = token.toLowerCase();
      if (word.length >= 2 && !EN_STOPWORDS.has(word)) nouns.push(word);
      continue;
    }
    if (STOPWORDS.has(token)) continue;
    const noun = toNoun(token);
    if ((/^[가-힣]{2,}$/.test(noun) || ONE_CHAR_NOUNS.has(noun)) && !STOPWORDS.has(noun)) nouns.push(noun);
  }
  return nouns;
}

/** 카드 전체에서 명사를 뽑는다 (취미·성격·말투·가치관·이상형 모두) */
export function cardNouns(card: PersonaCard): string[] {
  return extractNouns([...card.hobbies, ...card.personality, card.tone, ...card.values, card.ideal].join(' '));
}
