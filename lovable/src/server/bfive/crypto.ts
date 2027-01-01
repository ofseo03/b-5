const PASSWORD_MIN = 6;
const PASSWORD_MAX = 64;
const PBKDF2_ITERATIONS = 100_000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export function validatePasswordPolicy(password: string): string | null {
  if (password.length < PASSWORD_MIN) return `비밀번호는 ${PASSWORD_MIN}자 이상으로 정해 주세요.`;
  if (password.length > PASSWORD_MAX) return `비밀번호는 ${PASSWORD_MAX}자 이내로 정해 주세요.`;
  if (!/^\d+$/.test(password)) return "비밀번호는 숫자로만 정해 주세요.";
  return null;
}

async function derivePbkdf2(password: string, salt: Uint8Array): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    keyMaterial,
    256,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const derived = await derivePbkdf2(password, salt);
  return `pbkdf2:${toBase64Url(salt)}:${toBase64Url(derived)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "pbkdf2" || !parts[1] || !parts[2]) return false;
  const salt = fromBase64Url(parts[1]);
  const expected = fromBase64Url(parts[2]);
  const actual = await derivePbkdf2(password, salt);
  return constantTimeEqual(expected, actual);
}

/**
 * 세션 토큰·실시간 채널 이름을 서명하는 비밀값.
 * 자체 DB로 옮기며 Supabase 서비스 키로 대신하던 것을 뺐다. 운영(production)에서는 SESSION_SECRET이 꼭 있어야 한다
 * (없으면 누구나 아는 개발용 값으로 토큰을 만들 수 있게 되므로 시작하지 않는다).
 */
function getSessionSecret(): string {
  const secret = process.env["SESSION_SECRET"];
  if (secret) return secret;
  if (process.env["NODE_ENV"] === "production") {
    throw new Error("SESSION_SECRET 환경 변수가 없어요. 운영 환경에서는 반드시 설정해 주세요.");
  }
  return "bfive-local-dev-secret";
}

async function hmacSign(data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(getSessionSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return new Uint8Array(sig);
}

export async function signToken(userId: string, version = 0): Promise<string> {
  const payload = toBase64Url(encoder.encode(`${userId}:${version}`));
  const mac = toBase64Url(await hmacSign(payload));
  return `${payload}.${mac}`;
}

export async function verifyToken(
  token: string | null | undefined,
): Promise<{ userId: string; version: number } | null> {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const givenMac = token.slice(dot + 1);
  if (!payload || !givenMac) return null;
  try {
    const expected = await hmacSign(payload);
    const given = fromBase64Url(givenMac);
    if (!constantTimeEqual(expected, given)) return null;
    const raw = decoder.decode(fromBase64Url(payload));
    const sep = raw.lastIndexOf(":");
    if (sep <= 0) return { userId: raw, version: 0 };
    const version = Number(raw.slice(sep + 1));
    if (!Number.isInteger(version) || version < 0) return null;
    return { userId: raw.slice(0, sep), version };
  } catch {
    return null;
  }
}

/**
 * 이 사용자만 아는 실시간 채널 이름. 서버 비밀값으로 만들어 추측할 수 없고,
 * 비밀번호를 바꾸면(세션 버전이 오르면) 예전 기기의 채널은 더 이상 알림을 받지 못한다.
 */
export async function realtimeTopic(userId: string, version: number): Promise<string> {
  return `bfive-${toBase64Url(await hmacSign(`realtime:${userId}:${version}`))}`;
}

export class LoginLimiter {
  private failures = new Map<string, number[]>();

  constructor(
    private max = 5,
    private windowMs = 15 * 60 * 1000,
  ) {}

  private recent(key: string): number[] {
    const t = Date.now();
    const list = (this.failures.get(key) ?? []).filter((at) => t - at < this.windowMs);
    if (list.length) this.failures.set(key, list);
    else this.failures.delete(key);
    return list;
  }

  retryAfterMs(key: string): number {
    const list = this.recent(key);
    if (list.length < this.max) return 0;
    return (list[0] ?? Date.now()) + this.windowMs - Date.now();
  }

  fail(key: string) {
    this.failures.set(key, [...this.recent(key), Date.now()]);
  }

  succeed(key: string) {
    this.failures.delete(key);
  }
}