import type { Message, Persona, Recommendation, Room, User } from './domain/model.js';
import { MAX_PERSONA_TURNS } from './domain/personaChat.js';

export function userDto(u: User) {
  return { id: u.id, nickname: u.nickname, animal: u.animal };
}

export function personaDto(p: Persona) {
  return {
    hobbies: p.hobbies,
    personality: p.personality,
    tone: p.tone,
    values: p.values,
    ideal: p.ideal,
    intro: p.intro ?? '',
  };
}

export function recommendationDto(r: Recommendation) {
  return {
    profile: { ...userDto(r.user), intro: r.intro ?? '', isMock: r.user.isMock },
    score: r.score,
    scoreNote: '참고용 · 키워드가 겹치는 정도일 뿐, 관계를 예측하지 않아요',
    common: r.common,
    different: r.different,
  };
}

/** 보는 사람 기준으로 보낸 사람을 표시한다: me / partner / persona / system */
export function messageDto(m: Message, viewerId: string) {
  const sender =
    m.senderType === 'user' ? (m.senderUserId === viewerId ? 'me' : 'partner') : m.senderType;
  return {
    id: m.id,
    roomId: m.roomId,
    sender,
    text: m.body,
    phase: m.phase,
    kind: m.kind ?? undefined,
    ownerOnly: Boolean(m.audienceId),
    createdAt: m.createdAt.getTime(),
  };
}

export function roomDto(r: Room, viewerId: string, partner: { id: string; nickname: string; animal: string; intro: string }) {
  return {
    id: r.id,
    partner,
    role: r.initiatorId === viewerId ? 'initiator' : 'partner',
    mode: r.mode,
    personaTurns: r.personaTurns,
    realRequestedAt: r.realRequestedAt ? r.realRequestedAt.getTime() : null,
    maxPersonaTurns: MAX_PERSONA_TURNS,
    createdAt: r.createdAt.getTime(),
    realStartedAt: r.realStartedAt ? r.realStartedAt.getTime() : null,
  };
}
