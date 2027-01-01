import { describe, expect, it } from "vitest";
import { realtimeTopic } from "@/server/bfive/crypto";
import type { MessageRow, RoomRow } from "@/server/bfive/helpers";
import { planClosedRings, planMessageRings, planRoomRings } from "@/server/bfive/realtime";

const A = "initiator-id";
const B = "partner-id";
const room = (over: Partial<RoomRow> = {}): RoomRow => ({
  study_group: null,
  partner_study_group: null,
  partner_persona_turns: 0,
  id: "room-1",
  initiator_id: A,
  partner_id: B,
  mode: "persona",
  persona_turns: 0,
  created_at: "2026-12-12T00:00:00Z",
  real_requested_at: null,
  real_started_at: null,
  closed_at: null,
  closed_by: null,
  ...over,
});
const msg = (id: number, over: Partial<MessageRow> = {}): MessageRow => ({
  id,
  room_id: "room-1",
  sender_type: "user",
  sender_user_id: A,
  persona_user_id: null,
  phase: "persona",
  kind: null,
  audience_id: null,
  body: "안녕",
  created_at: "2026-12-12T00:00:00Z",
  ...over,
});
const requested = room({ real_requested_at: "2026-12-12T00:01:00Z" });
const real = room({ mode: "real", real_requested_at: "2026-12-12T00:01:00Z", real_started_at: "2026-12-12T00:02:00Z" });

describe("실시간 알림 공개 규칙 (main visibility.ts와 같다)", () => {
  it("요청 전에는 partner에게 방도 메시지도 알리지 않는다", () => {
    expect(planRoomRings(room()).map((r) => r.userId)).toEqual([A]);
    expect(planMessageRings(room(), [msg(1), msg(2, { sender_type: "persona", sender_user_id: null })])).toEqual([
      { userId: A, type: "message", roomId: "room-1", ids: ["1", "2"] },
    ]);
    expect(planClosedRings(room(), A)).toEqual([]);
  });
  it("요청한 뒤와 실제 대화에서는 양쪽에 알린다", () => {
    expect(planRoomRings(requested).map((r) => r.userId)).toEqual([A, B]);
    expect(planRoomRings(real).map((r) => r.userId)).toEqual([A, B]);
    expect(planMessageRings(real, [msg(3, { phase: "real" })]).map((r) => r.userId)).toEqual([A, B]);
  });
  it("audience_id가 있는 안내는 그 사람에게만 알린다", () => {
    const notice = msg(4, { sender_type: "system", sender_user_id: null, kind: "notice", audience_id: A });
    expect(planMessageRings(real, [notice]).map((r) => r.userId)).toEqual([A]);
    expect(planMessageRings(real, [notice, msg(5)])).toEqual([
      { userId: A, type: "message", roomId: "room-1", ids: ["4", "5"] },
      { userId: B, type: "message", roomId: "room-1", ids: ["5"] },
    ]);
  });
  it("방에 속한 두 사람 말고는 아무에게도 알리지 않는다", () => {
    const all = [...planRoomRings(real), ...planMessageRings(real, [msg(6)]), ...planClosedRings(real, A)];
    expect(all.every((r) => r.userId === A || r.userId === B)).toBe(true);
  });
  it("방을 나가면 남은 사람에게만, 그 사람이 볼 수 있던 방일 때만 알린다", () => {
    expect(planClosedRings(requested, B)).toEqual([{ userId: A, type: "room", roomId: "room-1" }]);
    expect(planClosedRings(real, A)).toEqual([{ userId: B, type: "room", roomId: "room-1" }]);
  });
  it("채널 이름은 사용자·세션 버전마다 다르고 사용자 id를 담지 않는다", async () => {
    const t = await realtimeTopic(A, 0);
    expect(t).toBe(await realtimeTopic(A, 0));
    expect(t).not.toBe(await realtimeTopic(B, 0));
    expect(t).not.toBe(await realtimeTopic(A, 1));
    expect(t).not.toContain(A);
  });
});
