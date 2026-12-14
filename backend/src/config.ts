/** 환경 변수에서 서버 설정을 읽는다. */
export interface ServerConfig {
  port: number;
  /** 허용할 프론트엔드 주소 목록. ['*']면 모두 허용 */
  corsOrigins: string[];
  dailySwipeLimit: number;
  mockReplyDelayMs: number;
  /**
   * 관리자 모드 비밀번호 (X-Admin-Password 헤더). 설문 결과 API를 열 때 쓴다.
   * ADMIN_PASSWORD 환경 변수에서만 읽는다. 기본값은 없고, 없으면 null이라 관리자 모드가 열리지 않는다
   */
  adminPassword: string | null;
  /** 앞에 둔 프록시 수 (TRUST_PROXY). 1 이상이면 X-Forwarded-For에서 접속한 곳(IP)을 읽는다. 기본 0 */
  trustProxy: number;
}

/** 관리자 비밀번호 최소 길이 (이보다 짧으면 쓰지 않는다) */
export const ADMIN_PASSWORD_MIN = 4;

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
    adminPassword:
      env.ADMIN_PASSWORD && env.ADMIN_PASSWORD.trim().length >= ADMIN_PASSWORD_MIN ? env.ADMIN_PASSWORD.trim() : null,
    trustProxy: Math.max(0, Math.floor(numberOr(env.TRUST_PROXY, 0))),
  };
}
