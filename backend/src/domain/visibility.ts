import type { Message, Room } from './model.js';

/**
 * 대화 공개 규칙 (DB의 visible_messages()와 같은 규칙)
 *  - initiator(상대 페르소나와 대화한 사람): 모든 메시지
 *  - partner(페르소나의 주인): 실제 대화를 요청받은 뒤부터 볼 수 있다 (대화를 보고 수락·거절).
 *    요청받기 전에는 아무것도 볼 수 없다
 *  - audienceId가 있는 안내는 그 사람에게만
 *  - 방에 속하지 않은 사람은 아무것도 볼 수 없다
 */
export function canSee(room: Room, message: Message, viewerId: string): boolean {
  if (viewerId !== room.initiatorId && viewerId !== room.partnerId) return false;
  if (message.audienceId && message.audienceId !== viewerId) return false;
  return viewerId === room.initiatorId || room.mode === 'real' || room.realRequestedAt !== null;
}

/**
 * 방 목록에도 같은 규칙: partner에게는 실제 대화를 요청받았거나 시작된 방만 보인다.
 */
export function canSeeRoom(room: Room, viewerId: string): boolean {
  if (room.closedAt) return false;
  if (viewerId === room.initiatorId) return true;
  return viewerId === room.partnerId && (room.mode === 'real' || room.realRequestedAt !== null);
}
