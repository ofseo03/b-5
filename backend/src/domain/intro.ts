import { isSentence, josa } from './josa.js';
import type { PersonaCard } from './types.js';

/**
 * 상태 메시지(한 줄 소개) 최대 길이.
 * 프로필 카드 사진 아래 한 줄에 보이므로 짧게 둔다. DB personas_intro_length 체크, 프론트 lib/intro.ts와 같은 값.
 */
export const INTRO_MAX = 60;

/** "당신은 ○○형입니다" 같은 단정 표현 (DB personas_intro_no_assertive_label 체크와 같은 정규식) */
export const ASSERTIVE_LABEL = /당신은\s?\S*\s?(형|타입|유형)(입니다|이에요|예요)/;

/** 상태 메시지 후보 개수 (AI 추천) */
export const INTRO_SUGGESTION_COUNT = 3;

/**
 * 상태 메시지를 저장할 모양으로 정리한다: 줄바꿈·연속 공백을 공백 하나로, 앞뒤 공백 제거.
 * 프로필 카드에는 한 줄로만 보이기 때문이다.
 */
export function normalizeIntro(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * 한 줄 소개를 카드의 취미로 만든다.
 * 가입한 사람은 소개를 직접 적지 않으므로, 다른 사람에게 보이는 프로필에 이 문장을 쓴다.
 * (가상 프로필은 시드에 적힌 소개를 그대로 쓴다)
 *  - 취미가 문장이면 첫 번째 취미 문장을 그대로 쓴다: "생각 정리가 잘 되는 산책을 주로 해요."
 *  - 예전 카드처럼 라벨이면 조사를 붙여 만든다: "카페 탐방이랑 독서를 좋아해요."
 */
export function introFromCard(card: Pick<PersonaCard, 'hobbies'>): string {
  const [first, second] = card.hobbies.map((h) => h.trim()).filter(Boolean);
  if (!first) return '';
  if (isSentence(first)) {
    const sentence = /[.!?~]$/.test(first) ? first : `${first}.`;
    return sentence.length > INTRO_MAX ? `${sentence.slice(0, INTRO_MAX - 1)}…` : sentence;
  }
  if (!second || isSentence(second)) return `${josa(first, '을', '를')} 좋아해요.`;
  return `${josa(first, '이랑', '랑')} ${josa(second, '을', '를')} 좋아해요.`;
}
