import { realtimeTopic } from "./crypto";
import { canSeeMessageRow, canSeeRoomRow, getDb, type MessageRow, type RoomRow } from "./helpers";

/**
 * 실시간 알림 (main의 WebSocket 'message'·'room' 이벤트를 Realtime broadcast로 옮긴 것).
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
    const url = process.env["SUPABASE_URL"]?.replace(/\/+$/, "");
    const key = process.env["SUPABASE_SERVICE_ROLE_KEY"];
    if (!url || !key) return;
    const db = await getDb();
    const userIds = [...new Set(rings.map((r) => r.userId))];
    const { data: users } = await db
      .from("users")
      .select("id, session_version")
      .in("id", userIds)
      .eq("is_mock", false)
      .is("deleted_at", null);
    const versions = new Map((users ?? []).map((u) => [u.id, u.session_version]));
    const messages: { topic: string; event: string; payload: Record<string, unknown> }[] = [];
    for (const r of rings) {
      const version = versions.get(r.userId);
      if (version === undefined) continue;
      messages.push({
        topic: await realtimeTopic(r.userId, version),
        event: "ring",
        payload: r.type === "message" ? { type: r.type, roomId: r.roomId, ids: r.ids } : { type: r.type, roomId: r.roomId },
      });
    }
    if (!messages.length) return;
    const headers: Record<string, string> = { "content-type": "application/json", apikey: key };
    if (!key.startsWith("sb_")) headers["authorization"] = `Bearer ${key}`;
    const res = await fetch(`${url}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers,
      body: JSON.stringify({ messages }),
    });
    if (!res.ok) console.warn("[realtime] broadcast failed:", res.status);
  } catch (err) {
    console.warn("[realtime] broadcast failed:", err instanceof Error ? err.message : err);
  }
}
