/** 환경 변수에서 서버 설정을 읽는다. */
export interface ServerConfig {
  port: number;
  /** 허용할 프론트엔드 주소 목록. ['*']면 모두 허용 */
  corsOrigins: string[];
  dailySwipeLimit: number;
  mockReplyDelayMs: number;
  /** 관리자 모드 비밀번호 (X-Admin-Password 헤더). 설문 결과 API를 열 때 쓴다 */
  adminPassword: string;
}

/**
 * 관리자 모드 기본 비밀번호. 운영에서는 ADMIN_PASSWORD 환경 변수로 바꾼다.
 * 짧아서 추측하기 쉬우므로 서버가 틀린 횟수를 제한한다 (app.ts adminOnly).
 */
export const DEFAULT_ADMIN_PASSWORD = '0820';
/** 관리자 비밀번호 최소 길이 (이보다 짧으면 기본값을 쓴다) */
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
      env.ADMIN_PASSWORD && env.ADMIN_PASSWORD.trim().length >= ADMIN_PASSWORD_MIN ? env.ADMIN_PASSWORD.trim() : DEFAULT_ADMIN_PASSWORD,
  };
}
