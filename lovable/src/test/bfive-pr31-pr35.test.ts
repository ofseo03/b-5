import { describe, expect, it } from "vitest";
import { MOCK_PROFILES } from "@/bfive/data/mockProfiles";
import { PERSONA_MESSAGE_MAX, splitBubbles } from "@/bfive/lib/personaChat";
import { decideStudyGroup, dueSurveyPhases, isSurveyEligible, normalizeAnswers } from "@/bfive/lib/survey";
import { buildPersonaSystemPrompt, mergeTurns } from "@/server/bfive/ai";
import { appendAllToCard, isCardFull } from "@/server/bfive/cardAppend";
import type { MockProfile } from "@/bfive/types";

const base = { role: "initiator" as const, eligible: true, recorded: [], realMessageCount: 0, myRealMessageCount: 0 };
const persona = { mode: "persona" as const, group: null, requested: false };

describe("#42 행동별 설문 A/B", () => {
  it("바로 요청하면 A, 토키와 먼저 대화하면 B, 결정된 그룹은 고정", () => {
    const room = { studyGroup: null, personaTurns: 0, realRequestedAt: null };
    expect(decideStudyGroup(room)).toBeNull();
    expect(decideStudyGroup({ ...room, personaTurns: 1 })).toBe("B");
    expect(decideStudyGroup({ ...room, realRequestedAt: 123 })).toBe("A");
    expect(decideStudyGroup({ ...room, studyGroup: "A", personaTurns: 3 })).toBe("A");
  });
  it("사전은 토키 대화 횟수와 무관하게 실제 요청 전", () => {
    expect(dueSurveyPhases({ ...base, room: persona })).toEqual(["pre"]);
    expect(dueSurveyPhases({ ...base, room: { ...persona, group: "B" } })).toEqual(["pre"]);
    expect(dueSurveyPhases({ ...base, room: { ...persona, requested: true } })).toEqual([]);
  });
  it("사후는 내가 보낸 실제 메시지 3개부터 (상대 메시지는 세지 않는다)", () => {
    const room = { mode: "real" as const, group: "A" as const, requested: true };
    expect(dueSurveyPhases({ ...base, room, realMessageCount: 10, myRealMessageCount: 2 })).toEqual([]);
    expect(dueSurveyPhases({ ...base, room, myRealMessageCount: 3 })).toEqual(["post"]);
  });
  it("followup은 B 매칭 실제 메시지 10개부터, 처음 3번의 매칭만", () => {
    const room = { mode: "real" as const, group: "B" as const, requested: true };
    expect(dueSurveyPhases({ ...base, recorded: ["pre", "post"], room, realMessageCount: 9 })).toEqual([]);
    expect(dueSurveyPhases({ ...base, recorded: ["pre", "post"], room, realMessageCount: 10 })).toEqual(["followup"]);
    expect(dueSurveyPhases({ ...base, recorded: ["pre", "post"], room: { ...room, group: "A" }, realMessageCount: 10 })).toEqual([]);
    expect(isSurveyEligible({ isMock: false, initiatorIsMock: false, matchIndex: 2 })).toBe(true);
    expect(isSurveyEligible({ isMock: false, initiatorIsMock: false, matchIndex: 3 })).toBe(false);
    expect(isSurveyEligible({ isMock: true, initiatorIsMock: false, matchIndex: 0 })).toBe(false);
    expect(isSurveyEligible({ isMock: false, initiatorIsMock: true, matchIndex: 0 })).toBe(false);
  });
  it("그 단계 문항을 모두 답해야 저장된다", () => {
    expect(normalizeAnswers({ phase: "pre", skipped: false, q1: 3 })).toBeNull();
    expect(normalizeAnswers({ phase: "pre", skipped: false, q1: 3, q2: 4, q3: 5 })).toEqual({ q1: 3, q2: 4, q3: null, q4: null });
  });
});

describe("#34 토키 대화에서 배우기", () => {
  it("상대 토키에게는 100자까지", () => {
    expect(PERSONA_MESSAGE_MAX).toBe(100);
  });
  it("기존 카드 내용은 남기고 새 내용만 덧붙인다", () => {
    const card = { hobbies: ["등산을 좋아해요."], personality: ["차분해요."], tone: "존댓말을 써요.", values: [], ideal: "" };
    const next = appendAllToCard(card, { hobbies: ["커피를 즐겨요."] });
    expect(next.hobbies).toEqual(["등산을 좋아해요.", "커피를 즐겨요."]);
    expect(next.personality).toEqual(["차분해요."]);
    expect(isCardFull(card)).toBe(false);
  });
});

describe("#35 페르소나 문서", () => {
  it("김선달·홍계월이 시드 순서대로 방자·향단 앞에 있다", () => {
    const ids = MOCK_PROFILES.map((p) => p.id);
    expect(ids.indexOf("mock-gyewol")).toBeLessThan(ids.indexOf("mock-hyangdan"));
    expect(ids.indexOf("mock-seondal")).toBeLessThan(ids.indexOf("mock-bangja"));
  });
  it("문서가 있으면 원문 섹션을 싣고, 없으면 싣지 않는다", () => {
    const p = MOCK_PROFILES.find((x) => x.id === "mock-seondal")! as MockProfile;
    expect(buildPersonaSystemPrompt({ ...p, doc: "문서 원문" })).toContain("직접 정리한 페르소나 문서 (원문)");
    expect(buildPersonaSystemPrompt({ ...p, doc: null })).not.toContain("페르소나_문서");
  });
  it("답은 줄마다 말풍선 하나, 최대 3개", () => {
    expect(splitBubbles("한 줄")).toEqual(["한 줄"]);
    expect(splitBubbles("가\n나")).toEqual(["가", "나"]);
    expect(splitBubbles("가\n나\n다\n라")).toEqual(["가", "나", "다 라"]);
  });
  it("같은 역할이 이어지는 차례는 줄바꿈으로 합친다", () => {
    expect(
      mergeTurns([
        { from: "user", text: "안녕" },
        { from: "persona", text: "ㅇㅇ" },
        { from: "persona", text: "반가워요" },
      ]),
    ).toEqual([
      { role: "user", content: "안녕" },
      { role: "assistant", content: "ㅇㅇ\n반가워요" },
    ]);
  });
});
