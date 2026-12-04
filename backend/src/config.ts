/**
 * 환경 변수에서 서버 설정을 읽는다. 운영(NODE_ENV=production)에서는 위험한 기본값을 허용하지 않는다.
 */
export interface ServerConfig {
  port: number;
  production: boolean;
  /** 허용할 프론트엔드 주소 목록. ['*']면 모두 허용 (개발용) */
  corsOrigins: string[];
  /** 가상 프로필(홍길동 등)을 추천·스와이프에 보여 줄지 */
  showMockProfiles: boolean;
  dailySwipeLimit: number;
  mockReplyDelayMs: number;
}

export class ConfigError extends Error {}

const SECRET_MIN = 32;

export function loadConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  const production = env.NODE_ENV === 'production';
  const problems: string[] = [];

  if (production) {
    if (!env.SESSION_SECRET) problems.push('SESSION_SECRET이 필요해요 (토큰 서명 키).');
    else if (env.SESSION_SECRET.length < SECRET_MIN) problems.push(`SESSION_SECRET은 ${SECRET_MIN}자 이상이어야 해요.`);
    if (!env.CORS_ORIGIN) problems.push('CORS_ORIGIN에 프론트엔드 주소를 적어 주세요 (예: https://b-five.example.com).');
    else if (env.CORS_ORIGIN.split(',').some((o) => o.trim() === '*')) problems.push('운영에서는 CORS_ORIGIN에 *를 쓸 수 없어요.');
  }

  const mock = (env.MOCK_PROFILES ?? (production ? 'off' : 'on')).trim().toLowerCase();
  if (!['on', 'off'].includes(mock)) problems.push('MOCK_PROFILES는 on 또는 off로 적어 주세요.');

  if (problems.length) throw new ConfigError(`서버 설정을 확인해 주세요:\n- ${problems.join('\n- ')}`);

  return {
    port: Number(env.PORT ?? 8787),
    production,
    corsOrigins: (env.CORS_ORIGIN ?? '*')
      .split(',')
      .map((o) => o.trim().replace(/\/$/, ''))
      .filter(Boolean),
    showMockProfiles: mock === 'on',
    dailySwipeLimit: Number(env.DAILY_SWIPE_LIMIT ?? 10),
    mockReplyDelayMs: Number(env.MOCK_REPLY_DELAY_MS ?? 1200),
  };
}
