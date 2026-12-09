/**
 * 관리자 키 (설문 결과 화면 #admin 잠금)
 *
 * - 서버 모드: 키를 X-Admin-Token 헤더로 보내고 서버가 ADMIN_TOKEN과 비교한다 (여기서는 보관만).
 * - 데모 모드: 서버가 없으므로 빌드할 때 넣은 VITE_ADMIN_KEY_HASH(키의 SHA-256, 16진수 64자)와 비교한다.
 *   키 자체는 번들에 들어가지 않는다. 해시가 없으면 관리자 화면은 열리지 않는다.
 *   (데모 데이터는 이 브라우저에만 있으므로, 화면을 가리는 잠금이다)
 *
 * 입력한 키는 이 탭의 sessionStorage에만 둔다 (탭을 닫으면 사라짐).
 */

const KEY_STORAGE = 'bfive.adminKey';

/** 서버 ADMIN_TOKEN과 같은 최소 길이 */
export const ADMIN_KEY_MIN_LENGTH = 16;

/** 문자열의 SHA-256을 16진수 소문자로 */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 데모 모드 키 해시. 형식이 틀리면 없는 것으로 본다 (잠금 유지) */
export function demoAdminKeyHash(raw: unknown = import.meta.env.VITE_ADMIN_KEY_HASH): string | null {
  if (typeof raw !== 'string') return null;
  const hash = raw.trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(hash) ? hash : null;
}

/** 데모 모드: 입력한 키가 설정된 해시와 맞는지. 해시가 없거나 키가 짧으면 false */
export async function verifyDemoAdminKey(key: string, hash: string | null = demoAdminKeyHash()): Promise<boolean> {
  if (!hash || key.length < ADMIN_KEY_MIN_LENGTH) return false;
  return (await sha256Hex(key)) === hash;
}

export function readAdminKey(): string {
  try {
    return sessionStorage.getItem(KEY_STORAGE) ?? '';
  } catch {
    return '';
  }
}

export function writeAdminKey(key: string | null): void {
  try {
    if (key) sessionStorage.setItem(KEY_STORAGE, key);
    else sessionStorage.removeItem(KEY_STORAGE);
  } catch {
    // 저장소를 못 쓰면 이번 화면에서만 기억한다
  }
}
