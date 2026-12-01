import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * 익명 세션 토큰: base64url(userId).서명
 * 서버에 세션 테이블을 두지 않으며, 개인정보를 담지 않는다.
 */
export class TokenSigner {
  private secret: Buffer;

  constructor(secret = process.env.SESSION_SECRET) {
    if (!secret && process.env.NODE_ENV === 'production') throw new Error('SESSION_SECRET is required in production');
    this.secret = secret ? Buffer.from(secret) : randomBytes(32);
  }

  sign(userId: string): string {
    const id = Buffer.from(userId).toString('base64url');
    return `${id}.${this.mac(id)}`;
  }

  verify(token: string | undefined | null): string | null {
    if (!token) return null;
    const [id, mac] = token.split('.');
    if (!id || !mac) return null;
    const expected = Buffer.from(this.mac(id));
    const given = Buffer.from(mac);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    return Buffer.from(id, 'base64url').toString();
  }

  private mac(data: string) {
    return createHmac('sha256', this.secret).update(data).digest('base64url');
  }
}
