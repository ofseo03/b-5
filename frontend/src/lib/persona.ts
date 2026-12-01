import type { Answer, PersonaCard, ToneStyle } from '../types';

/**
 * 데모 모드의 페르소나 카드 작성 (LLM 없이 규칙으로).
 * 서버 모드와 같은 자유 서술 답변을 받아, 취미·성격·말투·가치관을 채운다.
 * 모든 문구는 "~ 모습이 보여요", "~ 것 같아요" 같은 완화 표현만 쓴다.
 */

/** 자유 서술에서 찾아낼 취미 사전 (가상 프로필과 같은 라벨) */
const HOBBY_KEYWORDS: { keyword: string; hobby: string; re: RegExp }[] = [
  { keyword: '영화', hobby: '영화·드라마', re: /(영화|드라마|넷플|ott|시리즈|애니)/i },
  { keyword: '카페', hobby: '카페 탐방', re: /(카페|커피|디저트|빵집)/ },
  { keyword: '운동', hobby: '운동·산책', re: /(운동|산책|러닝|달리기|헬스|등산|요가|자전거|수영|클라이밍|농구|축구)/ },
  { keyword: '전시', hobby: '전시·공연', re: /(전시|미술관|공연|뮤지컬|연극|콘서트|박물관)/ },
  { keyword: '게임', hobby: '게임', re: /(게임|보드게임|콘솔)/ },
  { keyword: '요리', hobby: '요리·베이킹', re: /(요리|베이킹|맛집|음식|빵 굽|밥)/ },
  { keyword: '독서', hobby: '독서', re: /(책|독서|소설|서점|도서관)/ },
  { keyword: '여행', hobby: '여행', re: /(여행|바다|드라이브|캠핑|소풍)/ },
  { keyword: '음악', hobby: '음악 감상', re: /(음악|노래|플레이리스트|페스티벌|악기)/ },
];

/** 가치관 사전 (가상 프로필과 같은 라벨) */
const VALUE_KEYWORDS: { value: string; re: RegExp }[] = [
  { value: '솔직함', re: /(솔직|정직|진솔|거짓말)/ },
  { value: '배려', re: /(배려|존중|이해|다정)/ },
  { value: '유머', re: /(유머|웃음|재미|웃기|유쾌)/ },
  { value: '성장', re: /(성장|발전|배우|함께 크)/ },
  { value: '안정감', re: /(안정|편안|믿음|신뢰|꾸준)/ },
  { value: '취향 공유', re: /(취향|공통|같이 즐|함께 즐)/ },
  { value: '개인 시간', re: /(개인 시간|혼자|각자|자유|거리)/ },
  { value: '대화', re: /(대화|이야기|소통|말이 잘)/ },
];

/** 말투 답변에서 말투 스타일을 고른다 (페르소나 응답 톤) */
const TONE_STYLES: { style: ToneStyle; re: RegExp }[] = [
  { style: 'playful', re: /(유쾌|장난|재밌|재미|밝|발랄|신나)/ },
  { style: 'polite', re: /(정중|예의|존댓|격식|공손)/ },
  { style: 'calm', re: /(차분|담백|조용|잔잔|담담|느긋)/ },
  { style: 'warm', re: /(다정|부드|따뜻|상냥|친절)/ },
];

const TONE_TEXT: Record<ToneStyle, string> = {
  warm: '다정하고 부드러운 말투를 편하게 느끼는 것 같아요.',
  calm: '차분하고 담백한 말투를 편하게 느끼는 것 같아요.',
  playful: '유쾌하고 장난스러운 말투를 편하게 느끼는 것 같아요.',
  polite: '예의 바르고 정중한 말투를 편하게 느끼는 것 같아요.',
};

const clip = (text: string, max = 40) => (text.length > max ? `${text.slice(0, max)}…` : text);

function uniq<T>(arr: T[]): T[] {
  return Array.from(new Set(arr));
}

/** 질문 하나의 답변 (메인 + 꼬리 질문)을 이어 붙인다 */
function textOf(answers: Answer[], id: string): string {
  return answers
    .filter((a) => a.questionId === id || a.questionId === `${id}_more`)
    .map((a) => a.text.trim())
    .filter(Boolean)
    .join(' ');
}

/** 자유 서술 문장들에서 관심사 키워드를 뽑는다 */
export function extractKeywords(text: string): { keyword: string; hobby: string }[] {
  return HOBBY_KEYWORDS.filter((k) => k.re.test(text)).map(({ keyword, hobby }) => ({ keyword, hobby }));
}

/** 가입 질문 답변으로 페르소나 카드를 만든다 */
export function buildPersona(answers: Answer[]): PersonaCard {
  const weekend = textOf(answers, 'weekend');
  const found = extractKeywords(weekend);
  const hobbies = uniq(found.map((k) => k.hobby)).slice(0, 5);

  const personality = ['social', 'conflict']
    .map((id) => textOf(answers, id))
    .filter(Boolean)
    .map((t) => `답변에서 '${clip(t)}' 같은 모습이 보여요.`);
  if (personality.length === 0) personality.push('답변이 더 쌓이면 성격 경향을 보여 드릴게요.');

  const toneAnswer = textOf(answers, 'tone');
  const toneStyle = TONE_STYLES.find((t) => t.re.test(toneAnswer))?.style ?? 'warm';

  const valuesAnswer = textOf(answers, 'values');
  const values = VALUE_KEYWORDS.filter((v) => v.re.test(valuesAnswer))
    .map((v) => v.value)
    .slice(0, 3);

  return {
    personality,
    tone: TONE_TEXT[toneStyle],
    toneStyle,
    hobbies: hobbies.length > 0 ? hobbies : ['아직 탐색 중'],
    interests: uniq(found.map((k) => k.keyword)),
    values,
  };
}
