import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

/** promisify 오버로드가 unknown을 돌려주므로 시그니처를 명시한다 */
const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

/**
 * 비밀번호 해싱 (scrypt, Node 내장).
 * 저장 형식: `scrypt:<salt(base64)>:<hash(base64)>`
 * 원문 비밀번호는 어디에도 저장하지 않는다.
 */

export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 64;

/** 비밀번호 정책: 숫자로만 구성하되 길이만 제한한다 */
export function validatePasswordPolicy(password: string): string | null {
  if (password.length < PASSWORD_MIN) return `비밀번호는 ${PASSWORD_MIN}자 이상으로 정해 주세요.`;
  if (password.length > PASSWORD_MAX) return `비밀번호는 ${PASSWORD_MAX}자 이내로 정해 주세요.`;
  if (!/^\d+$/.test(password)) return '비밀번호는 숫자로만 정해 주세요.';
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return `scrypt:${salt.toString('base64')}:${hash.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, salt, hash] = stored.split(':');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = await scryptAsync(password, Buffer.from(salt, 'base64'), expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
