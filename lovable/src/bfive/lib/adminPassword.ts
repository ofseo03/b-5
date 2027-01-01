/**
 * 관리자 모드 비밀번호 (마이 → '관리자 모드' → 설문 결과)
 *
 * - 서버 모드: 비밀번호를 X-Admin-Password 헤더로 보내고 서버가 확인한다 (기본 0820, ADMIN_PASSWORD로 변경).
 *   서버는 틀린 횟수를 제한한다 (한 사람 15분에 5번).
 * - 데모 모드: 서버가 없으므로 비밀번호의 SHA-256과 비교한다. 기본값은 0820의 해시이고,
 *   빌드 변수 VITE_ADMIN_PASSWORD_HASH로 바꿀 수 있다. (데모 데이터는 이 브라우저에만 있다)
 *
 * 입력한 비밀번호는 어디에도 저장하지 않는다. 결과 화면을 닫으면 다시 입력해야 한다 (한 번만 보기).
 */

/** 서버 ADMIN_PASSWORD와 같은 최소 길이 */
export const ADMIN_PASSWORD_MIN = 4;
/** 기본 비밀번호 0820의 SHA-256 */
const DEFAULT_PASSWORD_HASH = 'fc822428faced94b60e42e5dc9b3c2c066e3181a52dcd0576a896e0f7e1d4418';

/** 문자열의 SHA-256을 16진수 소문자로 */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 데모 모드 비밀번호 해시: 빌드 변수가 올바른 형식이면 그것, 아니면 기본값(0820) */
export function demoPasswordHash(raw: unknown = import.meta.env['VITE_ADMIN_PASSWORD_HASH']): string {
  const hash = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return /^[0-9a-f]{64}$/.test(hash) ? hash : DEFAULT_PASSWORD_HASH;
}

/** 데모 모드: 입력한 비밀번호가 맞는지 */
export async function verifyDemoPassword(password: string, hash: string = demoPasswordHash()): Promise<boolean> {
  if (password.length < ADMIN_PASSWORD_MIN) return false;
  return (await sha256Hex(password)) === hash;
}
