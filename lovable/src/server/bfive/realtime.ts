import { realtimeTopic } from "./crypto";
import { canSeeMessageRow, canSeeRoomRow, getDb, type MessageRow, type RoomRow } from "./helpers";
import { getSql } from "./db/pg";

/** PostgreSQL NOTIFY 채널 이름. SSE 쪽(realtimeHub.ts)도 같은 이름을 LISTEN 한다 */
export const RING_CHANNEL = "bfive_ring";

/** NOTIFY로 보내는 내용: 받을 채널(topic)과 "다시 읽어라" 신호. 메시지 본문은 싣지 않는다 */
export interface RingNotice {
  topic: string;
  payload: { type: "room" | "message"; roomId: string; ids?: string[] };
}

/**
 * 실시간 알림 (main의 WebSocket 'message'·'room' 이벤트).
 * 자체 DB로 옮기며 Supabase Realtime 대신 PostgreSQL NOTIFY(채널 bfive_ring)로 보내고,
 * 서버의 SSE 엔드포인트(/api/bfive/events, realtimeHub.ts)가 받아 해당 사용자 브라우저에 흘려보낸다.
 * 내용은 싣지 않는다: 받는 사람에게 "이 방을 다시 읽어라"는 신호(방 id·메시지 id)만 보내고,
 * 화면은 공개 규칙이 걸린 서버 함수로 내용을 다시 읽는다. 받는 사람은 여기서 공개 규칙으로 고른다.
 */
export type Ring =
  | { userId: string; type: "room"; roomId: string }
  | { userId: string; type: "message"; roomId: string; ids: string[] };

/** 방 상태가 바뀌었다: 그 방을 볼 수 있는 사람에게만 (partner는 요청받은 뒤부터) */
export function planRoomRings(room: RoomRow): Ring[] {
  return [room.initiator_id, room.partner_id]
    .filter((id) => canSeeRoomRow({ ...room, closed_at: null }, id))
    .map((userId) => ({ userId, type: "room" as const, roomId: room.id }));
}

/** 새 메시지: 방에 속한 사람 가운데 그 메시지를 볼 수 있는 사람에게만 (audience_id 안내는 그 사람에게만) */
export function planMessageRings(room: RoomRow, rows: MessageRow[]): Ring[] {
  const rings: Ring[] = [];
  for (const userId of [room.initiator_id, room.partner_id]) {
    const ids = rows.filter((m) => canSeeMessageRow(room, m, userId)).map((m) => String(m.id));
    if (ids.length) rings.push({ userId, type: "message", roomId: room.id, ids });
  }
  return rings;
}

/** 방이 닫혔다: 남은 사람에게만. 그 사람이 아직 볼 수 없던 방(요청 전 토키 대화)은 알리지 않는다 */
export function planClosedRings(room: RoomRow, closedBy: string): Ring[] {
  const otherId = room.initiator_id === closedBy ? room.partner_id : room.initiator_id;
  if (otherId === closedBy || !canSeeRoomRow({ ...room, closed_at: null }, otherId)) return [];
  return [{ userId: otherId, type: "room", roomId: room.id }];
}

/**
 * 알림을 보낸다. 응답 전에 끝나도록 호출하는 쪽에서 await 한다 (서버리스는 응답 뒤 작업이 끊긴다).
 * 실패해도 요청은 그대로 성공시킨다 (화면은 다음에 읽을 때 따라잡는다).
 */
export async function sendRings(rings: Ring[]): Promise<void> {
  if (!rings.length) return;
  try {
    const db = await getDb();
    const userIds = [...new Set(rings.map((r) => r.userId))];
    const { data: users } = await db
      .from("users")
      .select("id, session_version")
      .in("id", userIds)
      .eq("is_mock", false)
      .is("deleted_at", null);
    const versions = new Map((users ?? []).map((u) => [u.id, u.session_version]));
    const messages: RingNotice[] = [];
    for (const r of rings) {
      const version = versions.get(r.userId);
      if (version === undefined) continue;
      messages.push({
        // 받는 사람의 채널 이름 (비밀값으로 서명: 비밀번호를 바꾸면 예전 채널은 더 이상 받지 못한다)
        topic: await realtimeTopic(r.userId, version),
        payload: r.type === "message" ? { type: r.type, roomId: r.roomId, ids: r.ids } : { type: r.type, roomId: r.roomId },
      });
    }
    if (!messages.length) return;
    // NOTIFY 한 번에 한 건씩 (내용이 작아 PostgreSQL의 8000바이트 한도에 걸리지 않는다)
    const sql = getSql();
    for (const m of messages) await sql`SELECT pg_notify(${RING_CHANNEL}, ${JSON.stringify(m)})`;
  } catch (err) {
    console.warn("[realtime] broadcast failed:", err instanceof Error ? err.message : err);
  }
}
