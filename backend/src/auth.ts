import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * 익명 세션 토큰: base64url(userId).세션버전.서명
 * 서버에 세션 테이블을 두지 않으며, 개인정보를 담지 않는다.
 * 세션 버전은 비밀번호를 바꿀 때 올라가서, 그 전에 발급된 토큰(다른 기기)을 무효로 만든다.
 */
export interface TokenPayload {
  userId: string;
  version: number;
}

export class TokenSigner {
  private secret: Buffer;

  constructor(secret = process.env.SESSION_SECRET) {
    if (!secret && process.env.NODE_ENV === 'production') throw new Error('SESSION_SECRET is required in production');
    this.secret = secret ? Buffer.from(secret) : randomBytes(32);
  }

  sign(userId: string, version = 0): string {
    const body = `${Buffer.from(userId).toString('base64url')}.${version}`;
    return `${body}.${this.mac(body)}`;
  }

  verify(token: string | undefined | null): TokenPayload | null {
    if (!token) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [id, v, mac] = parts;
    if (!id || !/^\d+$/.test(v) || !mac) return null;
    const expected = Buffer.from(this.mac(`${id}.${v}`));
    const given = Buffer.from(mac);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    return { userId: Buffer.from(id, 'base64url').toString(), version: Number(v) };
  }

  private mac(data: string) {
    return createHmac('sha256', this.secret).update(data).digest('base64url');
  }
}
