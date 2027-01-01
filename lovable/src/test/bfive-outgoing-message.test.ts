import { describe, expect, it } from "vitest";
import { withOutgoing, type Outgoing } from "@/bfive/lib/chatRoom";
import type { ChatMessage } from "@/bfive/types";

const msg = (id: string, sender: ChatMessage["sender"], text: string): ChatMessage => ({
  id,
  sender,
  text,
  createdAt: 1,
  phase: "real",
});
const out = (key: string, text: string, known: string[]): Outgoing => ({
  key,
  message: msg(key, "me", text),
  knownIds: new Set(known),
});
const none = new Map<string, string>();

describe("보내는 중인 내 메시지", () => {
  const all = [msg("1", "partner", "안녕하세요"), msg("2", "me", "네")];

  it("서버 응답 전에도 누른 순서대로 대화 맨 아래에 바로 보인다", () => {
    const queue = [out("local-1", "네", ["1", "2"]), out("local-2", "반가워요", ["1", "2"])];
    expect(withOutgoing(all, queue, none).list.map((m) => m.id)).toEqual(["1", "2", "local-1", "local-2"]);
  });
  it("같은 글의 새 메시지가 도착하면 겹쳐 보이지 않고, 임시 말풍선의 key를 이어받는다", () => {
    const arrived = [...all, msg("3", "me", "네")];
    const placed = withOutgoing(arrived, [out("local-1", "네", ["1", "2"])], none);
    expect(placed.list.map((m) => m.id)).toEqual(["1", "2", "3"]);
    expect(placed.keys.get("3")).toBe("local-1");
  });
  it("같은 글을 두 번 보내면 도착한 하나는 첫 말풍선과만 짝짓고, 둘째는 남는다", () => {
    const queue = [out("local-1", "네", ["1", "2"]), out("local-2", "네", ["1", "2"])];
    const first = withOutgoing([...all, msg("3", "me", "네")], queue, none);
    expect(first.list.map((m) => m.id)).toEqual(["1", "2", "3", "local-2"]);
    expect([...first.keys]).toEqual([["3", "local-1"]]);
    // 첫 메시지의 응답이 끝나 줄에서 빠진 뒤에도, 이미 짝지어진 메시지를 둘째가 가져가지 않는다
    const second = withOutgoing([...all, msg("3", "me", "네")], queue.slice(1), first.keys);
    expect(second.list.map((m) => m.id)).toEqual(["1", "2", "3", "local-2"]);
    const done = withOutgoing([...all, msg("3", "me", "네"), msg("4", "me", "네")], queue.slice(1), second.keys);
    expect(done.list.map((m) => m.id)).toEqual(["1", "2", "3", "4"]);
    expect(done.keys.get("4")).toBe("local-2");
  });
  it("보내는 메시지가 없으면 그대로다", () => {
    expect(withOutgoing(all, [], none).list).toBe(all);
  });
});
