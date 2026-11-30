import type { Answer, PersonaCard, ToneStyle } from '../types';
import { josa } from './josa';

/** 자유 서술에서 찾아낼 관심사 키워드 사전 */
const TEXT_KEYWORDS: { keyword: string; hobby: string; re: RegExp }[] = [
  { keyword: '영화', hobby: '영화·드라마', re: /(영화|드라마|넷플|ott|시리즈|애니)/i },
  { keyword: '카페', hobby: '카페 탐방', re: /(카페|커피|디저트|빵집)/ },
  { keyword: '운동', hobby: '운동·산책', re: /(운동|산책|러닝|달리기|헬스|등산|요가|자전거|수영|클라이밍)/ },
  { keyword: '전시', hobby: '전시·공연', re: /(전시|미술관|공연|뮤지컬|연극|콘서트|박물관)/ },
  { keyword: '게임', hobby: '게임', re: /(게임|보드게임|콘솔)/ },
  { keyword: '요리', hobby: '요리·베이킹', re: /(요리|베이킹|맛집|음식|빵 굽|밥)/ },
  { keyword: '독서', hobby: '독서', re: /(책|독서|소설|서점)/ },
  { keyword: '여행', hobby: '여행', re: /(여행|바다|드라이브|캠핑|소풍)/ },
  { keyword: '음악', hobby: '음악 감상', re: /(음악|노래|플레이리스트|페스티벌|악기)/ },
];

const TONE_TEXT: Record<ToneStyle, string> = {
  warm: '다정하고 부드러운 말투를 편하게 느끼는 것 같아요.',
  calm: '차분하고 담백한 말투를 편하게 느끼는 것 같아요.',
  playful: '유쾌하고 장난스러운 말투를 편하게 느끼는 것 같아요.',
  polite: '예의 바르고 정중한 말투를 편하게 느끼는 것 같아요.',
};

/** 자유 서술 답변에서 성향 문구를 고르는 정규식 사전 */
const SOCIAL_PATTERNS: { text: string; re: RegExp }[] = [
  { text: '답변에서 먼저 다가가는 적극적인 경향이 보여요.', re: /(먼저 (말을 )?걸|먼저 다가|적극|활발)/ },
  { text: '답변에서 말을 걸어 주면 반갑게 받는 경향이 보여요.', re: /(잘 받|반갑게|받아 주|응대)/ },
  { text: '답변에서 천천히 가까워지는 신중한 경향이 보여요.', re: /(천천히|느긋|신중|서서히)/ },
  { text: '답변에서 상황에 따라 유연하게 맞추는 경향이 보여요.', re: /(그때그때|그때 그때|상황에 따라|유연)/ },
];

const CONFLICT_PATTERNS: { text: string; re: RegExp }[] = [
  { text: '생각을 바로 나누는 걸 편하게 여기는 것 같아요.', re: /(바로|곧바로|즉시|직접)/ },
  { text: '생각을 정리한 뒤 이야기하는 편으로 보여요.', re: /(정리한 뒤|정리하고|정리한 다음|가다듬)/ },
  { text: '상대 이야기를 먼저 들어 보려는 모습이 보여요.', re: /(먼저 들|들어 보|경청|듣고 나)/ },
  { text: '가볍게 웃으며 분위기를 풀어 가는 여유가 보여요.', re: /(웃으며|웃으면서|가볍게|유머로)/ },
];

const TONE_PATTERNS: { style: ToneStyle; re: RegExp }[] = [
  { style: 'warm', re: /(다정|부드럽|포근|따뜻)/ },
  { style: 'calm', re: /(차분|담백|조용|과하지 않)/ },
  { style: 'playful', re: /(유쾌|장난|재미|밝게)/ },
  { style: 'polite', re: /(예의|정중|공손|존댓)/ },
];

const VALUE_PATTERNS: { keyword: string; re: RegExp }[] = [
  { keyword: '솔직함', re: /솔직/ },
  { keyword: '배려', re: /배려|챙겨|살피/ },
  { keyword: '유머', re: /유머|웃음|재미/ },
  { keyword: '성장', re: /성장|발전/ },
  { keyword: '안정감', re: /안정|편안/ },
  { keyword: '취향 공유', re: /취향/ },
  { keyword: '개인 시간', re: /개인 시간|혼자만의 시간|각자의 시간/ },
  { keyword: '대화', re: /대화/ },
];

function find(answers: Answer[], id: string): Answer | undefined {
  return answers.find((a) => a.questionId === id);
}

function uniq<T>(arr: T[]): T[] {
  return Array.from(new Set(arr));
}

/** 자유 서술 문장들에서 관심사 키워드를 뽑는다 */
export function extractKeywords(text: string): { keyword: string; hobby: string }[] {
  return TEXT_KEYWORDS.filter((k) => k.re.test(text)).map(({ keyword, hobby }) => ({ keyword, hobby }));
}

/**
 * 가입 질문 답변으로 고정 형식(성격·말투·취미) 페르소나 카드를 만든다.
 * 모든 문구는 "~ 경향이 보여요" 같은 완화 표현만 사용한다.
 */
export function buildPersona(answers: Answer[]): PersonaCard {
  const social = find(answers, 'social');
  const tone = find(answers, 'tone');
  const values = find(answers, 'values');
  const conflict = find(answers, 'conflict');

  const freeText = answers.map((a) => a.text).join(' ');
  const textKeywords = extractKeywords(freeText);

  const hobbies = uniq(textKeywords.map((k) => k.hobby)).slice(0, 5);
  const interests = uniq(textKeywords.map((k) => k.keyword));

  const valueKeywords = values
    ? VALUE_PATTERNS.filter((p) => p.re.test(values.text)).map((p) => p.keyword)
    : [];

  const personality = [
    social ? SOCIAL_PATTERNS.find((p) => p.re.test(social.text))?.text : undefined,
    conflict ? CONFLICT_PATTERNS.find((p) => p.re.test(conflict.text))?.text : undefined,
  ].filter((s): s is string => Boolean(s));

  if (valueKeywords.length > 0) {
    personality.push(`관계에서 ${josa(valueKeywords.join('·'), '을', '를')} 소중히 여기는 것 같아요.`);
  }
  if (personality.length === 0) {
    personality.push('답변이 더 쌓이면 성격 경향을 보여 드릴게요.');
  }

  const toneStyle = (tone ? TONE_PATTERNS.find((p) => p.re.test(tone.text))?.style : undefined) ?? 'warm';

  return {
    personality,
    tone: TONE_TEXT[toneStyle] ?? TONE_TEXT.warm,
    toneStyle: TONE_TEXT[toneStyle] ? toneStyle : 'warm',
    hobbies: hobbies.length > 0 ? hobbies : ['아직 탐색 중'],
    interests,
    values: valueKeywords,
  };
}
