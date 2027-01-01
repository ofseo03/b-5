import { CARD_SECTIONS, REFINE_LIMITS, appendToCard, type CardSection } from "@/bfive/lib/refine";
import type { PersonaCard } from "@/bfive/types";
import { getDb, toPersonaCard } from "./helpers";

/**
 * 섹션별로 덧붙일 내용 (구체화 대화는 한 섹션, 토키 대화에서 배우기는 여러 섹션).
 * 목록 섹션은 문장 배열, 말투·하루는 문장 하나.
 */
export type CardAdditions = Partial<Record<CardSection, string[] | string>>;

/** 여러 섹션의 새 내용을 카드에 덧붙인다 (섹션마다 appendToCard와 같은 규칙) */
export function appendAllToCard(card: PersonaCard, additions: CardAdditions): PersonaCard {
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

/**
 * 저장하는 시점의 카드를 다시 읽어 새 내용을 덧붙여 저장한다 (기존 내용은 그대로).
 * 구체화 대화와 토키 대화에서 배우기가 서로의 내용을 덮어쓰지 않게 한다. 토키가 없으면 아무것도 하지 않는다.
 */
export async function appendToPersona(userId: string, additions: CardAdditions): Promise<void> {
  if (!Object.keys(additions).length) return;
  const db = await getDb();
  const { data } = await db.from("personas").select("*").eq("user_id", userId).maybeSingle();
  if (!data) return;
  const card = appendAllToCard(toPersonaCard(data), additions);
  await db
    .from("personas")
    .update({
      hobbies: card.hobbies,
      personality: card.personality,
      tone: card.tone,
      values: card.values,
      ideal: card.ideal,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", userId);
}
