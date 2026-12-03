import type { ChatMessage, ChatRoom, Sender } from '../types';
import { uid } from './id';
import { MAX_PERSONA_TURNS } from './personaChat';

export type Viewer = 'me' | 'partner';

/**
 * 새 채팅방을 만든다.
 * greeting이 있으면 대화 전 안내 다음에 페르소나의 첫 인사를 넣는다.
 * 첫 인사는 사용자가 보낸 말이 아니므로 모의 대화 횟수(personaTurns)에 포함하지 않는다.
 */
export function createRoom(partnerId: string, now = Date.now(), greeting?: string): ChatRoom {
  const room: ChatRoom = {
    id: uid('room'),
    partnerId,
    mode: 'persona',
    personaTurns: 0,
    createdAt: now,
    messages: [
      {
        id: uid('msg'),
        sender: 'system',
        kind: 'notice',
        phase: 'persona',
        createdAt: now,
        text: '지금은 상대의 토키와 프리톡 중이에요. 토키는 상대의 답변을 바탕으로 AI가 만든 소개용 캐릭터라 실제 상대와 다를 수 있어요. 이 대화는 실제 대화를 시작하기 전까지 나만 볼 수 있어요.',
      },
    ],
  };
  if (greeting) {
    room.messages.push({ id: uid('msg'), sender: 'persona', phase: 'persona', createdAt: now, text: greeting });
  }
  return room;
}

/** 페르소나가 이미 말을 건넨 방인지 */
export function personaHasSpoken(room: ChatRoom): boolean {
  return room.messages.some((m) => m.sender === 'persona');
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

/** 페르소나에게 아직 메시지를 보낼 수 있는지 (최대 5회) */
export function canTalkToPersona(room: ChatRoom): boolean {
  return room.mode === 'persona' && room.personaTurns < MAX_PERSONA_TURNS;
}

export function remainingPersonaTurns(room: ChatRoom): number {
  return Math.max(0, MAX_PERSONA_TURNS - room.personaTurns);
}

/**
 * 같은 채팅방에서 실제 대화로 전환한다.
 * 새 방을 만들지 않고, 기존 메시지(페르소나 대화)를 그대로 유지한다.
 */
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
        text: '🔔 지금부터 실제 상대와의 대화예요. 위의 프리톡은 이제 두 사람 모두 볼 수 있어요.',
      },
    ],
  };
}

/**
 * 대화 공개 규칙
 * - 본인(me): 모든 메시지를 본다.
 * - 상대(partner): 실제 대화가 시작되기 전에는 아무것도 볼 수 없다.
 *   실제 대화가 시작되면 페르소나 대화를 포함한 기록을 볼 수 있다.
 *   단, 본인에게만 띄운 안내(ownerOnly)는 계속 비공개.
 */
export function visibleMessages(room: ChatRoom, viewer: Viewer): ChatMessage[] {
  if (viewer === 'me') return room.messages;
  if (room.mode !== 'real') return [];
  return room.messages.filter((m) => !m.ownerOnly);
}
