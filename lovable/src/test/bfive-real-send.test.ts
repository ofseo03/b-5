import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  room: {} as Record<string, unknown>,
  events: [] as string[],
  rings: vi.fn(),
  profile: vi.fn(),
}));
vi.mock("@/server/bfive/helpers", async (original) => {
  const actual = await original<typeof import("@/server/bfive/helpers")>();
  return {
    ...actual,
    requireUser: async () => ({ id: "me", nickname: "검사", age: 25, is_mock: false, session_version: 0 }),
    getPublicProfile: state.profile,
    fireModeration: () => {},
    getDb: async () => ({
      from: (table: string) => {
        const query: Record<string, unknown> = {};
        let written: Record<string, unknown> | null = null;
        for (const method of ["select", "eq", "is", "or", "limit", "order"]) query[method] = () => query;
        query["insert"] = (value: Record<string, unknown>) => {
          written = value;
          state.events.push(`insert:${table}`);
          return query;
        };
        const result = () => {
          if (table === "chat_rooms") state.events.push("read:chat_rooms");
          const data = written
            ? { id: 7, kind: null, audience_id: null, persona_user_id: null, created_at: "2026-12-16T00:00:00Z", ...written }
            : table === "chat_rooms" ? state.room : null;
          return { data, error: null };
        };
        query["single"] = async () => result();
        query["maybeSingle"] = async () => result();
        return query;
      },
    }),
  };
});
vi.mock("@/server/bfive/realtime", async (original) => ({
  ...await original<typeof import("@/server/bfive/realtime")>(),
  sendRings: state.rings,
}));

import { sendMessage } from "@/server/bfive/rooms";

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.clearAllMocks();
  state.events.length = 0;
  state.room = {
    id: "r1", initiator_id: "me", partner_id: "other", mode: "real", persona_turns: 0, partner_persona_turns: 0,
    real_requested_at: "2026-12-14T00:00:00Z", real_started_at: "2026-12-14T00:00:00Z", closed_at: null, closed_by: null,
    study_group: null, created_at: "2026-12-14T00:00:00Z",
  };
});

describe("실제 대화 메시지 전송", () => {
  it("저장 직후 프로필 조회를 기다리지 않고 알림을 시작하고, 응답 전에 알림이 끝나기를 기다린다", async () => {
    let finishRings: () => void = () => {};
    let finishProfile: (v: unknown) => void = () => {};
    state.rings.mockImplementation(() => new Promise<void>((r) => (finishRings = r)));
    state.profile.mockImplementation(() => new Promise((r) => (finishProfile = r)));

    let done = false;
    const sending = sendMessage("token", "r1", "안녕하세요", "real").then((res) => {
      done = true;
      return res;
    });
    await tick();
    // 프로필 조회가 아직 끝나지 않았는데 알림은 이미 나갔다
    expect(state.rings).toHaveBeenCalledTimes(1);
    // 공개 규칙 그대로: 실제 대화의 메시지는 두 사람 모두에게
    expect(state.rings.mock.calls[0]?.[0]).toEqual([
      { userId: "me", type: "message", roomId: "r1", ids: ["7"] },
      { userId: "other", type: "message", roomId: "r1", ids: ["7"] },
    ]);

    finishProfile({ id: "other", nickname: "상대", animal: null, photo: null, age: 25, intro: "", isMock: false });
    await tick();
    // 알림이 끝나기 전에는 응답하지 않는다
    expect(done).toBe(false);
    finishRings();
    const res = await sending;
    expect(res.messages.map((m) => [m.sender, m.text])).toEqual([["me", "안녕하세요"]]);
    expect(res.room.mode).toBe("real");
    // 저장 뒤에 방을 다시 읽지 않는다 (처음 한 번만)
    expect(state.events).toEqual(["read:chat_rooms", "insert:messages"]);
  });
});
