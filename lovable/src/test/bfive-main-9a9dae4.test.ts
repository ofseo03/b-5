import { beforeEach, describe, expect, it, vi } from "vitest";
import { summarizeSurvey, type MatchMessageCount, type SurveyResponse } from "@/bfive/lib/survey";

const state = vi.hoisted(() => ({
  tableRows: {} as Record<string, unknown>,
  writes: [] as { table: string; operation: string; value: unknown }[],
  rpc: vi.fn(),
  quota: vi.fn(),
  increment: vi.fn(),
  rings: vi.fn(),
}));
vi.mock("@/server/bfive/helpers", async (original) => {
  const actual = await original<typeof import("@/server/bfive/helpers")>();
  return {
    ...actual,
    requireUser: async () => ({ id: "me", nickname: "검사", age: 25, is_mock: false, session_version: 0 }),
    getPublicProfile: async (id: string) => ({ id, nickname: "상대", animal: null, intro: "소개", age: 25 }),
    isBlockedBetween: async () => false,
    getDailyQuota: state.quota,
    incrementDailySwipe: state.increment,
    getDb: async () => ({
      rpc: state.rpc,
      from: (table: string) => {
        const query: Record<string, unknown> = {};
        for (const method of ["select", "eq", "is", "or", "limit", "order"]) query[method] = () => query;
        for (const method of ["insert", "update", "upsert", "delete"]) query[method] = (value: unknown) => {
          state.writes.push({ table, operation: method, value });
          return query;
        };
        const result = () => ({ data: state.tableRows[table] ?? null, error: null });
        query["single"] = async () => result();
        query["maybeSingle"] = async () => result();
        query["then"] = (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve);
        return query;
      },
    }),
  };
});
vi.mock("@/server/bfive/realtime", async (original) => ({
  ...await original<typeof import("@/server/bfive/realtime")>(),
  sendRings: state.rings,
}));

import { deferProfile, sendMessage, swipe, unblockUser } from "@/server/bfive/rooms";
import { answerOnboarding, deleteMe } from "@/server/bfive/service";

const room = {
  id: "r1", initiator_id: "me", partner_id: "other", mode: "persona", persona_turns: 0,
  real_requested_at: null, real_started_at: null, closed_at: null, closed_by: null,
  study_group: null, created_at: "2026-12-14T00:00:00Z",
};
beforeEach(() => {
  vi.clearAllMocks();
  state.writes.length = 0;
  state.tableRows = { users: { id: "other", age: 25 }, personas: { user_id: "me", opener: "안녕" } };
  state.quota.mockResolvedValue({ limit: 10, used: 0, remaining: 10 });
  state.rpc.mockResolvedValue({ data: [], error: null });
});

describe("고민 선택 하루 프로필 차감", () => {
  it("고민 선택은 1회 차감하고 Yes/No 기록이나 대화방을 만들지 않는다", async () => {
    state.quota.mockResolvedValue({ limit: 10, used: 3, remaining: 7 });
    expect(await deferProfile("token", "other")).toEqual({ limit: 10, used: 4, remaining: 6 });
    expect(state.increment).toHaveBeenCalledExactlyOnceWith("me");
    expect(state.writes).toEqual([]);
    expect(state.rings).not.toHaveBeenCalled();
  });
  it("마지막 1회까지 사용하면 남은 수는 0이다", async () => {
    state.quota.mockResolvedValue({ limit: 10, used: 9, remaining: 1 });
    expect(await deferProfile("token", "other")).toEqual({ limit: 10, used: 10, remaining: 0 });
    expect(state.increment).toHaveBeenCalledTimes(1);
  });
  it("한도를 모두 쓴 뒤 고민 선택을 해도 더 차감하지 않는다", async () => {
    state.quota.mockResolvedValue({ limit: 10, used: 10, remaining: 0 });
    await expect(deferProfile("token", "other")).rejects.toMatchObject({ status: 429, code: "daily_limit" });
    expect(state.increment).not.toHaveBeenCalled();
  });
  it("사라진 프로필은 차감하지 않는다", async () => {
    state.tableRows["users"] = null;
    await expect(deferProfile("token", "other")).rejects.toMatchObject({ status: 404 });
    expect(state.increment).not.toHaveBeenCalled();
  });
  it("차감 저장에 실패하면 성공한 남은 수를 반환하지 않는다", async () => {
    state.increment.mockRejectedValueOnce(new Error("save failed"));
    await expect(deferProfile("token", "other")).rejects.toThrow("save failed");
  });
});

describe("main #43 서버 규칙", () => {
  it("상대가 요청하지 않은 비공개 방은 반환하지 않고 횟수도 차감하지 않는다", async () => {
    state.tableRows["chat_rooms"] = [{ ...room, initiator_id: "other", partner_id: "me" }];
    await expect(swipe("token", "other", true)).rejects.toMatchObject({ status: 409, code: "not_available" });
    expect(state.writes).toEqual([]);
    expect(state.increment).not.toHaveBeenCalled();
  });
  it("이미 Yes 한 열린 방은 하루 한도에 도달해도 그대로 반환한다", async () => {
    state.tableRows["swipes"] = { liked: true };
    state.tableRows["chat_rooms"] = [room];
    state.quota.mockResolvedValue({ limit: 10, used: 10, remaining: 0 });
    expect((await swipe("token", "other", true))?.id).toBe("r1");
    expect(state.writes).toEqual([]);
    expect(state.increment).not.toHaveBeenCalled();
  });
  it("닫힌 상대에게 다시 Yes 해도 새 방을 만들지 않는다", async () => {
    state.tableRows["swipes"] = { liked: true };
    await expect(swipe("token", "other", true)).rejects.toMatchObject({ code: "already_swiped" });
    expect(state.writes).toEqual([]);
  });
  it("같은 No를 다시 보내도 차감하지 않는다", async () => {
    state.tableRows["swipes"] = { liked: false };
    expect(await swipe("token", "other", false)).toBeNull();
    expect(state.writes).toEqual([]);
    expect(state.increment).not.toHaveBeenCalled();
  });
  it("실제로 차단을 풀었을 때만 스와이프 기록도 지워 다시 추천할 수 있다", async () => {
    state.tableRows["blocks"] = [{ blocked_id: "other" }];
    await unblockUser("token", "other");
    expect(state.writes.map((w) => w.table)).toEqual(["blocks", "swipes"]);
    state.writes.length = 0;
    state.tableRows["blocks"] = [];
    await unblockUser("token", "other");
    expect(state.writes.map((w) => w.table)).toEqual(["blocks"]);
  });
  it("요청받은 사람은 본인의 8회 한도를 따로 적용한다", async () => {
    state.tableRows["chat_rooms"] = { ...room, initiator_id: "other", partner_id: "me", real_requested_at: room.created_at, persona_turns: 0, partner_persona_turns: 8 };
    await expect(sendMessage("token", "r1", "아홉 번째 말", "persona")).rejects.toMatchObject({ status: 409, code: "persona_turn_limit" });
    expect(state.writes).toEqual([]);
  });
  it("토키에게 쓴 글은 이미 실제 대화로 바뀐 방에 전송하지 않는다", async () => {
    state.tableRows["chat_rooms"] = { ...room, mode: "real", real_started_at: room.created_at };
    await expect(sendMessage("token", "r1", "토키에게 쓴 말", "persona")).rejects.toMatchObject({ status: 409, code: "phase_changed" });
    expect(state.writes).toEqual([]);
  });
  it("완성된 토키가 있으면 가입 답변으로 덮어쓰지 않는다", async () => {
    await expect(answerOnboarding("token", { questionId: "weekend", text: "답변" })).rejects.toMatchObject({ code: "persona_exists" });
    expect(state.writes).toEqual([]);
  });
  it("탈퇴는 기록 보존 함수로 처리하고 남은 상대에게 방 종료를 알린다", async () => {
    state.rpc.mockResolvedValue({ data: [{ ...room, real_requested_at: room.created_at, closed_at: room.created_at }], error: null });
    await deleteMe("token");
    expect(state.rpc).toHaveBeenCalledWith("delete_account", { p_user_id: "me" });
    expect(state.writes).toEqual([]);
    expect(state.rings).toHaveBeenCalledWith([{ userId: "other", type: "room", roomId: "r1" }]);
  });
});

describe("main #42 집계", () => {
  it("A는 0회 묶음, B는 실제 토키 횟수 묶음으로 집계한다", () => {
    const matches: MatchMessageCount[] = [
      { matchId: "a", group: "A", realStarted: true, realMessageCount: 8, personaTurns: 4, createdAt: 1 },
      { matchId: "b", group: "B", realStarted: true, realMessageCount: 12, personaTurns: 2, createdAt: 1 },
      { matchId: "u", group: null, realStarted: false, realMessageCount: 0, personaTurns: 0, createdAt: 1 },
    ];
    const responses: SurveyResponse[] = ["a", "b"].map((matchId) => ({
      userId: "me", matchId, group: matchId === "a" ? "A" : "B", phase: "post", q1: 2, q2: 4, q3: 5, q4: null, skipped: false, createdAt: 1,
    }));
    const summary = summarizeSurvey("all", responses, matches, 2);
    expect(summary.choice).toEqual({ A: 1, B: 1, undecided: 1 });
    expect(summary.turnsEffect.buckets[0]?.q2).toEqual({ mean: 4, n: 1 });
    expect(summary.turnsEffect.buckets[2]?.q2).toEqual({ mean: 4, n: 1 });
    expect(summary.turnsEffect.buckets[4]?.q2.n).toBe(0);
  });
});