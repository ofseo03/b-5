import { describe, expect, it } from "vitest";
import { unwrap } from "@/bfive/api/request";

describe("서버 연결 실패와 서비스 오류 구분", () => {
  it("연결 실패는 로그인 오류가 아니라 재시도 가능한 network 오류", async () => {
    await expect(unwrap(Promise.reject(new TypeError("Failed to fetch")))).rejects.toMatchObject({ status: 0, code: "network" });
  });
  it("전송 단계 충돌은 그대로 유지해서 자동 재전송하지 않는다", async () => {
    await expect(unwrap(Promise.resolve({ ok: false, error: { status: 409, code: "phase_changed", message: "단계 변경" } }))).rejects.toMatchObject({ status: 409, code: "phase_changed" });
  });
});