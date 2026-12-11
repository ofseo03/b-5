import { describe, expect, it } from 'vitest';
import { demoPasswordHash, sha256Hex, verifyDemoPassword } from '../adminPassword';

/** 관리자 모드 비밀번호: 데모 모드는 비밀번호 자체가 아니라 SHA-256 해시와 비교한다 */
describe('관리자 모드 비밀번호', () => {
  it('SHA-256을 16진수로 만든다', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('기본 비밀번호는 0820 (백엔드 기본값과 같다)', async () => {
    expect(demoPasswordHash(undefined)).toBe(await sha256Hex('0820'));
    expect(await verifyDemoPassword('0820', demoPasswordHash(undefined))).toBe(true);
    expect(await verifyDemoPassword('0821', demoPasswordHash(undefined))).toBe(false);
    expect(await verifyDemoPassword('', demoPasswordHash(undefined))).toBe(false);
  });

  it('빌드 변수로 바꾼 해시를 쓰고, 형식이 틀리면 기본값을 쓴다', async () => {
    const custom = (await sha256Hex('4321')).toUpperCase();
    expect(await verifyDemoPassword('4321', demoPasswordHash(custom))).toBe(true);
    expect(await verifyDemoPassword('0820', demoPasswordHash(custom))).toBe(false);
    expect(demoPasswordHash('not-a-hash')).toBe(await sha256Hex('0820'));
  });
});
