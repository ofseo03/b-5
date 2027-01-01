import { describe, expect, it } from "vitest";
import { ADULT_AGE, ageBand, isAdultAge, parseAge } from "@/bfive/lib/age";

describe("연령 규칙", () => {
  it("성인이 아니면 이용할 수 없다", () => {
    expect(ADULT_AGE).toBe(19);
    expect(isAdultAge(18)).toBe(false);
    expect(isAdultAge(19)).toBe(true);
    expect(isAdultAge(19.5)).toBe(false);
    expect(isAdultAge("25")).toBe(false);
    expect(isAdultAge(100)).toBe(false);
    expect(parseAge("27")).toBe(27);
    expect(parseAge("")).toBeNull();
    expect(parseAge("2a")).toBeNull();
  });

  it("연령 차이 5 이하를 먼저 추천한다", () => {
    expect(ageBand(30, 25)).toBe(0);
    expect(ageBand(30, 35)).toBe(0);
    expect(ageBand(30, 36)).toBe(1);
    expect(ageBand(30, 24)).toBe(1);
  });

  it("연령 차이가 10을 넘으면 매칭하지 않는다", () => {
    expect(ageBand(30, 40)).toBe(1);
    expect(ageBand(30, 20)).toBe(1);
    expect(ageBand(30, 41)).toBeNull();
    expect(ageBand(30, 19)).toBeNull();
  });

  it("연령을 모르는 프로필은 거르지 않고 뒤에 둔다", () => {
    expect(ageBand(30, null)).toBe(2);
    expect(ageBand(null, 30)).toBe(2);
    expect(ageBand(undefined, undefined)).toBe(2);
  });
});
