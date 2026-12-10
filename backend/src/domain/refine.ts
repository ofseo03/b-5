import type { PersonaCard } from './types.js';

/**
 * 토키 구체화 대화 (프론트엔드 frontend/src/lib/refine.ts와 같은 규칙 — 한쪽을 바꾸면 다른 쪽도 맞춘다).
 * 카드가 완성된 뒤 질문 하나 + 답변 하나를 1회로, 최대 5회까지 더 이야기한다.
 * 답변에서 새로 드러난 내용은 카드에 덧붙이기만 한다 (기존 내용은 지우거나 바꾸지 않는다).
 * 결과 카드는 본인에게 보여 주지 않는다.
 */
export const MAX_REFINE_TURNS = 5;

export type CardSection = 'hobbies' | 'personality' | 'tone' | 'values' | 'ideal';
export const CARD_SECTIONS: CardSection[] = ['hobbies', 'personality', 'tone', 'values', 'ideal'];

/**
 * 섹션별 글자 수 한도 (모든 섹션을 글자 수로 센다).
 * 목록 섹션(취미·성격·가치관)은 문장들의 글자 수를 더해서 센다. 한 문장은 80자 이내로 쓴다.
 *  - ONBOARDING_LIMITS: 가입 질문으로 채우는 목록 섹션의 한도 (취미 4·성격 4·가치관 3문장 분량)
 *  - REFINE_LIMITS: 구체화 대화로 덧붙인 뒤의 한도 (취미 6·성격 6·가치관 5문장 분량)
 */
export const ONBOARDING_LIMITS = { hobbies: 320, personality: 320, values: 240 } as const;
export const REFINE_LIMITS: Record<CardSection, number> = {
  hobbies: 480,
  personality: 480,
  values: 400,
  tone: 200,
  ideal: 300,
};

/**
 * 목록 섹션에 새 문장을 덧붙인다. 글자 수 한도를 넘기는 문장부터는 덧붙이지 않는다.
 * 기존 문장은 고치거나 자르지 않는다 (이미 한도를 넘긴 예전 카드도 그대로 둔다).
 */
export function appendWithin(list: string[], items: string[], limit: number): string[] {
  const next = [...list];
  let used = next.reduce((sum, item) => sum + item.length, 0);
  for (const item of items) {
    if (next.includes(item)) continue;
    if (used + item.length > limit) break;
    next.push(item);
    used += item.length;
  }
  return next;
}

/** 추가 대화 한 회: 질문과 답변 (answer가 null이면 아직 답하지 않은 질문) */
export interface Refinement {
  turn: number;
  section: CardSection;
  question: string;
  answer: string | null;
}

/**
 * 새 내용을 카드 섹션에 덧붙인다. 기존 내용은 그대로 앞에 남는다.
 * 목록 섹션은 새 문장을 중복 없이 뒤에 붙이고, 말투·하루는 문장을 이어 붙인다. 모두 글자 수 한도 안에서만 덧붙인다.
 */
export function appendToCard<T extends PersonaCard>(card: T, section: CardSection, content: string[] | string): T {
  const items = (Array.isArray(content) ? content : [content]).map((x) => String(x).trim()).filter(Boolean);
  const limit = REFINE_LIMITS[section];
  if (section === 'hobbies' || section === 'personality' || section === 'values') {
    return { ...card, [section]: appendWithin(card[section], items, limit) };
  }
  let text = card[section].trim();
  for (const item of items) {
    if (text.includes(item)) continue;
    const next = text ? `${text} ${item}` : item;
    if (next.length > limit) break;
    text = next;
  }
  return { ...card, [section]: text };
}

/**
 * 섹션별로 덧붙일 내용 (구체화 대화는 한 섹션, 토키 대화에서 배우기는 여러 섹션).
 * 목록 섹션은 문장 배열, 말투·하루는 문장 하나.
 */
export type CardAdditions = Partial<Record<CardSection, string[] | string>>;

/** 여러 섹션의 새 내용을 카드에 덧붙인다 (섹션마다 appendToCard와 같은 규칙) */
export function appendAllToCard<T extends PersonaCard>(card: T, additions: CardAdditions): T {
  let next = card;
  for (const section of CARD_SECTIONS) {
    const content = additions[section];
    if (content !== undefined) next = appendToCard(next, section, content);
  }
  return next;
}

/** 덧붙일 자리가 남지 않은 카드인지 (모든 섹션이 한도에서 짧은 문장 하나도 더 들어가지 않을 만큼 찼다) */
export function isCardFull(card: PersonaCard, room = 10): boolean {
  return CARD_SECTIONS.every((section) => {
    const content = card[section];
    const used = Array.isArray(content) ? content.reduce((sum, item) => sum + item.length, 0) : content.trim().length + 1;
    return used + room > REFINE_LIMITS[section];
  });
}
