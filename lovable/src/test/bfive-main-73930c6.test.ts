import { describe, expect, it } from "vitest";
import { canTalkToPersona, createRoom, remainingPersonaTurns } from "@/bfive/lib/chatRoom";
import { MAX_PERSONA_TURNS, PERSONA_MESSAGE_MAX } from "@/bfive/lib/personaChat";
import { buildTurnNote } from "@/server/bfive/ai";

describe("main 73930c6 토키 대화 규칙", () => {
  it("8회까지 대화하고 8회 뒤에는 더 보낼 수 없다", () => {
    const room = createRoom("mock-seondal");
    expect(MAX_PERSONA_TURNS).toBe(8);
    expect(canTalkToPersona({ ...room, personaTurns: 7 })).toBe(true);
    expect(remainingPersonaTurns({ ...room, personaTurns: 7 })).toBe(1);
    expect(canTalkToPersona({ ...room, personaTurns: 8 })).toBe(false);
    expect(remainingPersonaTurns({ ...room, personaTurns: 8 })).toBe(0);
  });
  it("토키 메시지는 100자 제한을 사용한다", () => {
    expect(PERSONA_MESSAGE_MAX).toBe(100);
  });
  it("네 번째 답에서만 화제 전환 안내를 붙인다", () => {
    for (let turn = 0; turn < 8; turn++) {
      if (turn === 3) expect(buildTurnNote(turn)).toContain("이번 답에서 화제를 바꿉니다");
      else expect(buildTurnNote(turn)).toBeNull();
    }
  });
});