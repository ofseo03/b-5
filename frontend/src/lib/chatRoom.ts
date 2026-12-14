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

/**
 * 같은 채팅방에서 실제 대화로 전환한다.
 * 새 방을 만들지 않고, 기존 메시지(토키 대화)를 그대로 유지한다.
 */
/** 전환 알림 (서버 TRANSITION_TEXT·DIRECT_TRANSITION_TEXT, DB start_real_chat과 같은 문구) */
export const TRANSITION_TEXT = '🔔 지금부터 실제 상대와의 대화예요. 위의 AI 토키 대화는 이제 두 사람 모두 볼 수 있어요.';
/** 토키 대화 없이 바로 요청한 방(direct)은 '위의 토키 대화'가 없으므로 그 말을 하지 않는다 */
export const DIRECT_TRANSITION_TEXT = '🔔 지금부터 실제 상대와의 대화예요. 서로 프로필만 보고 시작하는 대화예요.';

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
        text: room.direct ? DIRECT_TRANSITION_TEXT : TRANSITION_TEXT,
      },
    ],
  };
}

/**
 * 대화 공개 규칙 (백엔드 domain/visibility.ts와 같음)
 * - 본인(me, 말을 건 사람): 모든 메시지를 본다.
 * - 상대(partner, 토키의 주인): 실제 대화를 요청받기 전에는 아무것도 볼 수 없다.
 *   요청받은 뒤에는 토키 대화를 보고 수락·거절을 정하고, 실제 대화가 시작된 뒤에도 계속 본다.
 *   단, 본인에게만 띄운 안내(ownerOnly)는 계속 비공개.
 */
export function visibleMessages(room: ChatRoom, viewer: Viewer): ChatMessage[] {
  if (viewer === 'me') return room.messages;
  if (room.mode !== 'real' && !room.realRequestedAt) return [];
  return room.messages.filter((m) => !m.ownerOnly);
}

/** 같은 채팅방에서 실제 대화를 요청한다. 이때부터 상대도 토키 대화를 볼 수 있다 */
export function requestRealChat(room: ChatRoom, now = Date.now()): ChatRoom {
  return room.realRequestedAt ? room : { ...room, realRequestedAt: now };
}
