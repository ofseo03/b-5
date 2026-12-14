import type { PersonaCard } from '../types';

/**
 * 상태 메시지(한 줄 소개) 규칙.
 * 다른 사람에게 보이는 프로필에서 사진·닉네임 아래에 한 줄로 보인다.
 * 백엔드 domain/intro.ts, DB 018_status_message.sql과 같은 규칙이다 (하나를 바꾸면 나머지도 맞춘다).
 */

/** 최대 길이 (백엔드 INTRO_MAX, DB personas_intro_length와 같음) */
export const INTRO_MAX = 60;

/** AI 추천 후보 개수 (백엔드 INTRO_SUGGESTION_COUNT와 같음) */
export const INTRO_SUGGESTION_COUNT = 3;

/** "당신은 ○○형입니다" 같은 단정 표현 (CLAUDE.md 카피 규칙, DB 체크와 같은 정규식) */
export const ASSERTIVE_LABEL = /당신은\s?\S*\s?(형|타입|유형)(입니다|이에요|예요)/;

/** 한 줄로 정리한다: 줄바꿈·연속 공백을 공백 하나로, 앞뒤 공백 제거 (서버도 같은 방식으로 저장) */
export function normalizeIntro(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** 저장할 수 없는 이유 (없으면 null). 화면에서 저장 버튼을 막을 때와 데모 API에서 같이 쓴다 */
export function introProblem(text: string): string | null {
  const intro = normalizeIntro(text);
  if (!intro || intro.length > INTRO_MAX) return `상태 메시지는 1~${INTRO_MAX}자로 적어 주세요.`;
  if (ASSERTIVE_LABEL.test(intro)) return '"당신은 ○○형입니다" 같은 단정 표현은 쓸 수 없어요.';
  return null;
}

/** 받침 유무로 조사를 고른다 (한글이 아니면 받침 없는 쪽) */
function josa(word: string, withBatchim: string, without: string): string {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  const hasBatchim = code >= 0 && code <= 11171 && code % 28 !== 0;
  return `${word}${hasBatchim ? withBatchim : without}`;
}

/** 데모 카드의 '아직 탐색 중' 같은 자리 표시 문구는 추천에 쓰지 않는다 */
const PLACEHOLDER = /아직|보여 드릴게요/;

/**
 * 저장된 상태 메시지가 없을 때 보여 줄 문장 (서버 introFromCard와 같은 역할).
 * 데모 카드의 취미는 라벨이라 조사를 붙여 만든다: "카페 탐방이랑 독서를 좋아해요."
 */
export function introFromCard(card: Pick<PersonaCard, 'hobbies'>): string {
  const [first, second] = card.hobbies.map((h) => h.trim()).filter((h) => h && !PLACEHOLDER.test(h));
  if (!first) return '';
  if (/[.!?~요]$/.test(first)) return first;
  if (!second) return `${josa(first, '을', '를')} 좋아해요.`;
  return `${josa(first, '이랑', '랑')} ${josa(second, '을', '를')} 좋아해요.`;
}

/**
 * 데모 모드의 상태 메시지 추천 (실제 서비스에서는 백엔드가 Claude로 만든다).
 * 카드에 있는 취미·가치관·좋아하는 하루로만 문장을 만들고, 규칙(길이·단정 표현)에 맞는 것만 최대 3개 돌려준다.
 */
export function demoIntroSuggestions(card: PersonaCard): string[] {
  const hobbies = card.hobbies.map((h) => h.trim()).filter((h) => h && !PLACEHOLDER.test(h));
  const ideal = card.ideal.trim().replace(/[.!?~]+$/, '');
  const candidates = [
    introFromCard(card),
    hobbies[0] ? `요즘은 ${hobbies.at(-1)!}에 푹 빠져 있어요.` : '',
    card.values[0] ? `${josa(card.values[0], '을', '를')} 소중히 여기는 사람이에요.` : '',
    ideal && !PLACEHOLDER.test(ideal) ? `${ideal}, 이런 하루가 좋아요.` : '',
    '천천히 알아 가는 대화를 좋아해요.',
  ];
  const out: string[] = [];
  for (const raw of candidates) {
    const text = normalizeIntro(raw);
    if (!text || introProblem(text) || out.includes(text)) continue;
    out.push(text);
    if (out.length === INTRO_SUGGESTION_COUNT) break;
  }
  return out;
}
