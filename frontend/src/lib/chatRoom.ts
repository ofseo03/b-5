import type { ChatMessage, ChatRoom, Sender } from '../types';
import { uid } from './id';
import { MAX_PERSONA_TURNS } from './personaChat';

export type Viewer = 'me' | 'partner';

export function createRoom(partnerId: string, now = Date.now()): ChatRoom {
  return {
    id: uid('room'),
    partnerId,
    mode: 'persona',
    personaTurns: 0,
    createdAt: now,
    messages: [],
  };
}

export function makeMessage(
  sender: Sender,
  text: string,
  phase: ChatMessage['phase'],
  extra: Partial<ChatMessage> = {},
): ChatMessage {
  return { id: uid('msg'), sender, text, phase, createdAt: Date.now(), ...extra };
}

export function addMessages(room: ChatRoom, ...messages: ChatMessage[]): ChatRoom {
  return { ...room, messages: [...room.messages, ...messages] };
}

/** 토키에게 아직 메시지를 보낼 수 있는지 (최대 MAX_PERSONA_TURNS회) */
export function canTalkToPersona(room: ChatRoom): boolean {
  return room.mode === 'persona' && room.personaTurns < MAX_PERSONA_TURNS;
}

export function remainingPersonaTurns(room: ChatRoom): number {
  return Math.max(0, MAX_PERSONA_TURNS - room.personaTurns);
}

export type RoomRole = 'initiator' | 'partner';

/**
 * 한 방의 토키 대화는 둘이다 (백엔드 domain/visibility.ts tokiThreadOf와 같다).
 *  - initiator: 말을 건 사람이 상대(토키 주인)의 토키와 나눈 대화
 *  - partner  : 실제 대화를 요청받은 사람이 요청한 사람의 토키와 나눈 대화
 */
export type TokiThread = RoomRole;

/** 이 토키 말이 내 토키의 말인지. 누구의 토키인지 적히지 않은 이전 메시지는 그 방 토키 주인(partner)의 토키다 */
export function isMyToki(m: Pick<ChatMessage, 'personaOf'>, myRole: RoomRole): boolean {
  return (m.personaOf ?? (myRole === 'partner' ? 'me' : 'partner')) === 'me';
}

/**
 * 토키 단계의 메시지가 누구의 토키 대화인지, 보는 사람 기준으로:
 * 'mine' = 내가 상대의 토키와 나눈 대화, 'theirs' = 상대가 내 토키와 나눈 대화. 토키 대화가 아니면(안내·실제 대화) null
 */
export function tokiSideOf(m: ChatMessage, myRole: RoomRole): 'mine' | 'theirs' | null {
  if (m.phase !== 'persona') return null;
  if (m.sender === 'me') return 'mine';
  if (m.sender === 'partner') return 'theirs';
  if (m.sender === 'persona') return isMyToki(m, myRole) ? 'theirs' : 'mine';
  return null;
}

/** 토키 단계의 메시지가 어느 토키 대화에 속하는지 (myRole: 이 방에서 내 역할) */
export function tokiThreadOf(m: ChatMessage, myRole: RoomRole): TokiThread | null {
  const side = tokiSideOf(m, myRole);
  if (!side) return null;
  const other: RoomRole = myRole === 'initiator' ? 'partner' : 'initiator';
  return side === 'mine' ? myRole : other;
}

/**
 * 같은 채팅방에서 실제 대화로 전환한다.
 * 새 방을 만들지 않고, 기존 메시지(토키 대화)를 그대로 유지한다.
 */
/** 전환 알림 (서버 TRANSITION_TEXT, DB start_real_chat과 같은 문구) */
export const TRANSITION_TEXT = '🔔 지금부터 실제 상대와의 대화예요. 위의 AI 토키 대화는 이제 두 사람 모두 볼 수 있어요.';

export function startRealChat(room: ChatRoom, now = Date.now()): ChatRoom {
  if (room.mode === 'real') return room;
  return {
    ...room,
    mode: 'real',
    realStartedAt: now,
    messages: [
      ...room.messages,
      {
        id: uid('msg'),
        sender: 'system',
        kind: 'transition',
        phase: 'real',
        createdAt: now,
        text: TRANSITION_TEXT,
      },
    ],
  };
}

/**
 * 대화 공개 규칙 (백엔드 domain/visibility.ts와 같음). viewer: 'me' = 이 기기의 사용자, 'partner' = 상대.
 * 이 방에서 내 역할(room.role, 기본은 말을 건 initiator)에 따라 누가 무엇을 보는지 정해진다.
 * - 말을 건 사람(initiator): 자기 토키 대화는 처음부터 본다.
 * - 요청을 받은 사람(partner, 토키의 주인): 실제 대화를 요청받기 전에는 아무것도 볼 수 없다.
 *   요청받은 뒤에는 그 토키 대화를 보고 수락·거절을 정한다.
 * - 요청을 받은 사람이 요청한 사람의 토키와 나눈 대화: 수락하기 전까지 본인만 본다.
 * - 실제 대화가 시작되면 두 사람 모두 전부 본다. 단, 본인에게만 띄운 안내(ownerOnly)는 계속 비공개.
 */
export function visibleMessages(room: ChatRoom, viewer: Viewer): ChatMessage[] {
  const myRole: RoomRole = room.role ?? 'initiator';
  const viewerRole: RoomRole = viewer === 'me' ? myRole : myRole === 'initiator' ? 'partner' : 'initiator';
  return room.messages.filter((m) => {
    if (m.ownerOnly && viewer !== 'me') return false;
    if (room.mode === 'real') return true;
    if (tokiThreadOf(m, myRole) === 'partner') return viewerRole === 'partner';
    return viewerRole === 'initiator' || !!room.realRequestedAt;
  });
}

/** 같은 채팅방에서 실제 대화를 요청한다. 이때부터 상대도 토키 대화를 볼 수 있다 */
export function requestRealChat(room: ChatRoom, now = Date.now()): ChatRoom {
  return room.realRequestedAt ? room : { ...room, realRequestedAt: now };
}
