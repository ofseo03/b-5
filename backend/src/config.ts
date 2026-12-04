/** 환경 변수에서 서버 설정을 읽는다. */
export interface ServerConfig {
  port: number;
  /** 허용할 프론트엔드 주소 목록. ['*']면 모두 허용 */
  corsOrigins: string[];
  dailySwipeLimit: number;
  mockReplyDelayMs: number;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  return {
    port: Number(env.PORT ?? 8787),
    corsOrigins: (env.CORS_ORIGIN ?? '*')
      .split(',')
      .map((o) => o.trim().replace(/\/$/, ''))
      .filter(Boolean),
    dailySwipeLimit: Number(env.DAILY_SWIPE_LIMIT ?? 10),
    mockReplyDelayMs: Number(env.MOCK_REPLY_DELAY_MS ?? 1200),
  };
}
