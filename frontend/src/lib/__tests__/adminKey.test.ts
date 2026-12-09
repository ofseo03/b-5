import { describe, expect, it } from 'vitest';
import { demoAdminKeyHash, sha256Hex, verifyDemoAdminKey } from '../adminKey';

/** 관리자 키 잠금: 데모 모드는 키 자체가 아니라 SHA-256 해시만 빌드에 넣는다 */
describe('관리자 키 (설문 결과 화면 잠금)', () => {
  const KEY = 'test-admin-key-0000';

  it('SHA-256을 16진수로 만든다', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('해시가 없거나 형식이 틀리면 잠금을 풀 수 없다', async () => {
    expect(demoAdminKeyHash(undefined)).toBeNull();
    expect(demoAdminKeyHash('not-a-hash')).toBeNull();
    expect(await verifyDemoAdminKey(KEY, null)).toBe(false);
  });

  it('맞는 키만 통과하고, 16자보다 짧은 키는 거절한다', async () => {
    const hash = demoAdminKeyHash((await sha256Hex(KEY)).toUpperCase());
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await verifyDemoAdminKey(KEY, hash)).toBe(true);
    expect(await verifyDemoAdminKey(KEY + 'x', hash)).toBe(false);
    const short = 'short-key';
    expect(await verifyDemoAdminKey(short, await sha256Hex(short))).toBe(false);
  });
});
