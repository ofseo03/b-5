import type { Message, Recommendation, Room, User } from './domain/model.js';
import { MAX_PERSONA_TURNS } from './domain/personaChat.js';

export function userDto(u: User) {
  return { id: u.id, nickname: u.nickname, animal: u.animal, gender: u.gender ?? null, photo: u.photo ?? null };
}

/** 본인용: 설문 실험 그룹을 함께 돌려준다 (화면 흐름이 그룹에 따라 달라진다). 다른 사람에게는 보내지 않는다 */
export function meDto(u: User) {
  return { ...userDto(u), group: u.group ?? null };
}

export function recommendationDto(r: Recommendation) {
  return {
    profile: { ...userDto(r.user), intro: r.intro ?? '', isMock: r.user.isMock },
    score: r.score,
    scoreNote: '참고용 · 키워드가 겹치는 정도일 뿐, 관계를 예측하지 않아요',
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
    // 토키 대화 없이 프로필만 보고 바로 요청한 방 (화면 안내가 달라진다)
    direct: r.direct,
    personaTurns: r.personaTurns,
    realRequestedAt: r.realRequestedAt ? r.realRequestedAt.getTime() : null,
    maxPersonaTurns: MAX_PERSONA_TURNS,
    createdAt: r.createdAt.getTime(),
    realStartedAt: r.realStartedAt ? r.realStartedAt.getTime() : null,
  };
}
