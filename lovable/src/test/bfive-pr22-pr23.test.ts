import { describe, expect, it } from "vitest";
import { buildIdf, keywordMatch } from "@/bfive/lib/matching";
import { appendToCard, appendWithin, ONBOARDING_LIMITS, REFINE_LIMITS } from "@/bfive/lib/refine";
import { deferProfile, orderWithDeferred } from "@/bfive/lib/queue";
import { oppositeGender, type PersonaCard } from "@/bfive/types";
import { introFromCard } from "@/server/bfive/helpers";

describe("B-Five PR #22 & #23 domain rules", () => {
  it("recommends opposite gender only when gender is set", () => {
    expect(oppositeGender("male")).toBe("female");
    expect(oppositeGender("female")).toBe("male");
    expect(oppositeGender(null)).toBeNull();
    expect(oppositeGender(undefined)).toBeNull();
  });

  it("derives intro from first hobby sentence or josa label fallback", () => {
    expect(introFromCard({ hobbies: ["생각 정리가 잘 되는 산책을 주로 해요."] })).toBe(
      "생각 정리가 잘 되는 산책을 주로 해요.",
    );
    expect(introFromCard({ hobbies: ["카페 탐방", "독서"] })).toBe("카페 탐방이랑 독서를 좋아해요.");
  });

  it("enforces character limits when appending sentence items without modifying existing items", () => {
    expect(ONBOARDING_LIMITS).toEqual({ hobbies: 320, personality: 320, values: 240 });
    expect(REFINE_LIMITS.tone).toBe(200);
    expect(REFINE_LIMITS.ideal).toBe(300);

    const kept = appendWithin(["첫 문장이에요."], ["둘째 문장이에요.", "가".repeat(320)], 30);
    expect(kept).toEqual(["첫 문장이에요.", "둘째 문장이에요."]);

    const card: PersonaCard = {
      hobbies: ["주말마다 산책을 해요."],
      personality: ["차분하게 대화해요."],
      tone: "부드러운 존댓말을 편하게 느껴요.",
      values: ["배려를 소중하게 생각해요."],
      ideal: "카페에서 이야기 나누는 하루예요.",
    };
    const refined = appendToCard(card, "hobbies", ["주말마다 산책을 해요.", "가끔 전시도 보러 가요."]);
    expect(refined.hobbies).toEqual(["주말마다 산책을 해요.", "가끔 전시도 보러 가요."]);
  });

  it("scores character n-gram TF-IDF similarity higher for matching sentence cards", () => {
    const a: PersonaCard = {
      hobbies: ["주말마다 한강에서 산책하고 사진 찍는 걸 좋아해요."],
      personality: ["차분하게 이야기를 듣는 편이에요."],
      tone: "부드러운 존댓말을 편하게 느껴요.",
      values: ["배려와 솔직함을 소중히 여겨요."],
      ideal: "조용한 카페에서 대화를 나누고 싶어요.",
    };
    const similar: PersonaCard = {
      hobbies: ["한강 산책과 필름 사진 찍기를 즐겨요."],
      personality: ["상대 이야기를 차분하게 잘 들어요."],
      tone: "부드러운 말투가 편해요.",
      values: ["서로 배려하고 솔직한 대화를 중요하게 봐요."],
      ideal: "조용한 카페에서 천천히 이야기하고 싶어요.",
    };
    const different: PersonaCard = {
      hobbies: ["밤새 경쟁 게임하고 헬스장에서 운동해요."],
      personality: ["에너지가 넘치고 즉흥적이에요."],
      tone: "장난스럽고 유쾌한 말투예요.",
      values: ["도전과 성취를 가장 중요하게 생각해요."],
      ideal: "액티비티를 즐기며 신나게 놀고 싶어요.",
    };
    const idf = buildIdf([a, similar, different]);
    expect(keywordMatch(a, similar, idf).score).toBeGreaterThan(keywordMatch(a, different, idf).score);
  });

  it("moves deferred profiles to the back of the queue in deferral order", () => {
    const items = [{ profile: { id: "a" } }, { profile: { id: "b" } }, { profile: { id: "c" } }];
    let deferred = deferProfile([], "a");
    expect(orderWithDeferred(items, deferred).map((x) => x.profile.id)).toEqual(["b", "c", "a"]);
    deferred = deferProfile(deferred, "b");
    expect(orderWithDeferred(items, deferred).map((x) => x.profile.id)).toEqual(["c", "a", "b"]);
  });
});