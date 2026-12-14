import type { Message, Room, TokiThread } from './model.js';

/**
 * 토키 단계 메시지가 어느 토키 대화에 속하는지. 토키 대화가 아니면(실제 대화, 안내) null.
 *  - partner의 토키 대화: partner가 한 말과 initiator의 토키가 한 말
 *  - initiator의 토키 대화: initiator가 한 말과 partner의 토키가 한 말
 */
export function tokiThreadOf(room: Pick<Room, 'initiatorId' | 'partnerId'>, message: Message): TokiThread | null {
  if (message.phase !== 'persona') return null;
  if (message.senderType === 'user') return message.senderUserId === room.partnerId ? 'partner' : 'initiator';
  if (message.senderType === 'persona') return message.personaUserId === room.initiatorId ? 'partner' : 'initiator';
  return null;
}

/**
 * 대화 공개 규칙 (DB의 visible_messages()와 같은 규칙)
 *  - audienceId가 있는 안내는 그 사람에게만
 *  - 실제 대화가 시작된 뒤에는 두 사람 모두 모든 메시지를 본다
 *  - 그전에는 토키 대화마다 다르다:
 *    · initiator의 토키 대화(initiator ↔ partner의 토키): initiator는 언제나, partner는 실제 대화를 요청받은 뒤부터 본다
 *      (대화를 보고 수락·거절). 요청받기 전에는 아무것도 볼 수 없다
 *    · partner의 토키 대화(partner ↔ initiator의 토키): 수락하기 전까지 partner만 본다
 *  - 방에 속하지 않은 사람은 아무것도 볼 수 없다
 */
export function canSee(room: Room, message: Message, viewerId: string): boolean {
  if (viewerId !== room.initiatorId && viewerId !== room.partnerId) return false;
  if (message.audienceId && message.audienceId !== viewerId) return false;
  if (room.mode === 'real') return true;
  if (tokiThreadOf(room, message) === 'partner') return viewerId === room.partnerId;
  return viewerId === room.initiatorId || room.realRequestedAt !== null;
}

/**
 * 방 목록에도 같은 규칙: partner에게는 실제 대화를 요청받았거나 시작된 방만 보인다.
 */
export function canSeeRoom(room: Room, viewerId: string): boolean {
  if (room.closedAt) return false;
  if (viewerId === room.initiatorId) return true;
  return viewerId === room.partnerId && (room.mode === 'real' || room.realRequestedAt !== null);
}
