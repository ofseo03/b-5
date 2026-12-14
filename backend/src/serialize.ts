import type { Message, Recommendation, Room, User } from './domain/model.js';
import { MAX_PERSONA_TURNS } from './domain/personaChat.js';

export function userDto(u: User) {
  return { id: u.id, nickname: u.nickname, animal: u.animal, gender: u.gender ?? null, photo: u.photo ?? null };
}

export function recommendationDto(r: Recommendation) {
  return {
    profile: { ...userDto(r.user), intro: r.intro ?? '', isMock: r.user.isMock },
    score: r.score,
    scoreNote: '참고용 · 키워드가 겹치는 정도일 뿐, 관계를 예측하지 않아요',
  };
}

/**
 * 보는 사람 기준으로 보낸 사람을 표시한다: me / partner / persona / system.
 * 토키 말(persona)에는 누구의 토키인지도 싣는다 (personaOf: 내 토키면 'me', 상대의 토키면 'partner').
 * 한 방에서 두 사람의 토키가 모두 말할 수 있다 (요청을 받은 사람도 요청한 사람의 토키와 대화한다).
 */
export function messageDto(m: Message, viewerId: string) {
  const sender =
    m.senderType === 'user' ? (m.senderUserId === viewerId ? 'me' : 'partner') : m.senderType;
  return {
    id: m.id,
    roomId: m.roomId,
    sender,
    personaOf: m.senderType === 'persona' ? (m.personaUserId === viewerId ? ('me' as const) : ('partner' as const)) : undefined,
    text: m.body,
    phase: m.phase,
    kind: m.kind ?? undefined,
    ownerOnly: Boolean(m.audienceId),
    createdAt: m.createdAt.getTime(),
  };
}

export function roomDto(
  r: Room,
  viewerId: string,
  partner: { id: string; nickname: string; animal: string | null; photo?: string | null; intro: string; isMock?: boolean },
) {
  return {
    id: r.id,
    partner,
    role: r.initiatorId === viewerId ? 'initiator' : 'partner',
    mode: r.mode,
    personaTurns: r.personaTurns,
    // 요청을 받은 사람이 요청한 사람의 토키에게 보낸 메시지 수. 그 대화는 수락 전까지 본인만 보므로, 요청한 사람에게는 수락 전까지 0
    partnerPersonaTurns: r.partnerId === viewerId || r.mode === 'real' ? r.partnerPersonaTurns : 0,
    realRequestedAt: r.realRequestedAt ? r.realRequestedAt.getTime() : null,
    maxPersonaTurns: MAX_PERSONA_TURNS,
    createdAt: r.createdAt.getTime(),
    realStartedAt: r.realStartedAt ? r.realStartedAt.getTime() : null,
  };
}
