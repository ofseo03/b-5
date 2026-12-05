import { josa } from './josa.js';
import type { PersonaCard } from './types.js';

/**
 * 한 줄 소개를 카드의 취미로 만든다: "카페 탐방이랑 독서를 좋아해요."
 * 가입한 사람은 소개를 직접 적지 않으므로, 다른 사람에게 보이는 프로필에 이 문장을 쓴다.
 * (가상 프로필은 시드에 적힌 소개를 그대로 쓴다)
 */
export function introFromCard(card: Pick<PersonaCard, 'hobbies'>): string {
  const [first, second] = card.hobbies.map((h) => h.trim()).filter(Boolean);
  if (!first) return '';
  if (!second) return `${josa(first, '을', '를')} 좋아해요.`;
  return `${josa(first, '이랑', '랑')} ${josa(second, '을', '를')} 좋아해요.`;
}
