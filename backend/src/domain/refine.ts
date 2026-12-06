import type { PersonaCard } from './types.js';

/**
 * 페르소나 구체화 대화 (프론트엔드 frontend/src/lib/refine.ts와 같은 규칙 — 한쪽을 바꾸면 다른 쪽도 맞춘다).
 * 카드가 완성된 뒤 질문 하나 + 답변 하나를 1회로, 최대 5회까지 더 이야기한다.
 * 답변에서 새로 드러난 내용은 카드에 덧붙이기만 한다 (기존 내용은 지우거나 바꾸지 않는다).
 * 결과 카드는 본인에게 보여 주지 않는다.
 */
export const MAX_REFINE_TURNS = 5;

export type CardSection = 'hobbies' | 'personality' | 'tone' | 'values' | 'ideal';
export const CARD_SECTIONS: CardSection[] = ['hobbies', 'personality', 'tone', 'values', 'ideal'];

/** 덧붙인 뒤의 섹션별 한도: 목록(취미·성격·가치관)은 문장 수, 말투·하루는 글자 수 */
export const REFINE_LIMITS: Record<CardSection, number> = {
  hobbies: 6,
  personality: 6,
  values: 5,
  tone: 200,
  ideal: 300,
};

/** 추가 대화 한 회: 질문과 답변 (answer가 null이면 아직 답하지 않은 질문) */
export interface Refinement {
  turn: number;
  section: CardSection;
  question: string;
  answer: string | null;
}

/**
 * 새 내용을 카드 섹션에 덧붙인다. 기존 내용은 그대로 앞에 남는다.
 * 목록 섹션은 새 문장을 중복 없이 뒤에 붙이고, 말투·하루는 한도 안에서 문장을 이어 붙인다.
 */
export function appendToCard(card: PersonaCard, section: CardSection, content: string[] | string): PersonaCard {
  const items = (Array.isArray(content) ? content : [content]).map((x) => String(x).trim()).filter(Boolean);
  const limit = REFINE_LIMITS[section];
  if (section === 'hobbies' || section === 'personality' || section === 'values') {
    // 이미 한도를 넘긴 예전 카드도 있다 (라벨 8개 등). 기존 항목은 자르지 않고, 남은 자리만큼만 덧붙인다
    const fresh = Array.from(new Set(items)).filter((item) => !card[section].includes(item));
    return { ...card, [section]: [...card[section], ...fresh.slice(0, Math.max(0, limit - card[section].length))] };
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
