import { isSentence, josa } from './josa.js';
import type { PersonaCard } from './types.js';

/** 한 줄 소개 최대 길이 (personas.intro varchar(100)과 같음) */
const INTRO_MAX = 100;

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
