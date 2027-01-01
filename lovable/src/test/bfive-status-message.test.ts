import { describe, expect, it } from "vitest";
import { MOCK_PROFILES } from "@/bfive/data/mockProfiles";
import { INTRO_MAX, introProblem, normalizeIntro } from "@/bfive/lib/intro";
import { cleanIntroSuggestions } from "@/server/bfive/ai";
import { introFromCard } from "@/server/bfive/helpers";

describe("상태 메시지 (main #38)", () => {
  it("한 줄로 정리하고, 1~60자·단정 표현 금지", () => {
    expect(INTRO_MAX).toBe(60);
    expect(normalizeIntro("  카페를\n좋아해요   정말 ")).toBe("카페를 좋아해요 정말");
    expect(introProblem("   ")).not.toBeNull();
    expect(introProblem("가".repeat(61))).not.toBeNull();
    expect(introProblem("가".repeat(60))).toBeNull();
    expect(introProblem("당신은 외향형입니다")).not.toBeNull();
  });
  it("AI 추천 후보는 60자 이내, 겹치지 않게, 최대 3개", () => {
    expect(
      cleanIntroSuggestions(["가\n나", "가 나", "", "가".repeat(61), "당신은 외향형입니다", "다", "라", "마"]),
    ).toEqual(["가 나", "다", "라"]);
    expect(cleanIntroSuggestions("문장")).toEqual([]);
  });
  it("저장된 글이 없을 때 보이는 취미 문장은 60자로 줄인다", () => {
    const intro = introFromCard({ hobbies: [`${"가".repeat(120)}요.`] });
    expect(intro).toHaveLength(60);
    expect(intro.endsWith("…")).toBe(true);
  });
});

describe("가상 프로필 통일 (main #39)", () => {
  it("남성은 모두 김선달, 여성은 모두 홍계월과 같은 카드·소개·첫마디를 쓴다", () => {
    const ref = {
      male: MOCK_PROFILES.find((p) => p.id === "mock-seondal")!,
      female: MOCK_PROFILES.find((p) => p.id === "mock-gyewol")!,
    };
    expect(MOCK_PROFILES).toHaveLength(32);
    for (const p of MOCK_PROFILES) {
      const r = ref[p.gender as "male" | "female"];
      expect(p.persona).toEqual(r.persona);
      expect(p.intro).toBe(r.intro);
      expect(p.opener).toBe(r.opener);
    }
  });
});
