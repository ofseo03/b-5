/** 환경 변수에서 서버 설정을 읽는다. */
export interface ServerConfig {
  port: number;
  /** 허용할 프론트엔드 주소 목록. ['*']면 모두 허용 */
  corsOrigins: string[];
  dailySwipeLimit: number;
  mockReplyDelayMs: number;
  /** 관리자 설문 결과 API 토큰 (X-Admin-Token 헤더). 비어 있으면 관리자 API를 열지 않는다 */
  adminToken: string | null;
}

/** 숫자가 아닌 값(오타 등)이 들어오면 기본값을 쓴다 */
function numberOr(value: string | undefined, fallback: number): number {
  const n = Number(value?.trim() || NaN);
  return Number.isFinite(n) ? n : fallback;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  return {
    port: Number(env.PORT ?? 8787),
    corsOrigins: (env.CORS_ORIGIN ?? '*')
      .split(',')
      .map((o) => o.trim().replace(/\/$/, ''))
      .filter(Boolean),
    dailySwipeLimit: numberOr(env.DAILY_SWIPE_LIMIT, 10),
    mockReplyDelayMs: numberOr(env.MOCK_REPLY_DELAY_MS, 1200),
    // 짧은 토큰은 추측하기 쉬우므로 16자 이상일 때만 관리자 API를 연다
    adminToken: env.ADMIN_TOKEN && env.ADMIN_TOKEN.trim().length >= 16 ? env.ADMIN_TOKEN.trim() : null,
  };
}
