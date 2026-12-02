import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** "절대 만들지 않을 것" 규칙을 소스 코드 수준에서 검사한다 */
const SRC = join(__dirname, '..', '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === '__tests__' ? [] : sourceFiles(p);
    return /\.(tsx?|css)$/.test(name) ? [p] : [];
  });
}

const code = sourceFiles(SRC)
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');

describe('Strict Guardrails', () => {
  it('위치 기반 기능이 없다 (GPS·거리 표시·위치 추천)', () => {
    expect(code).not.toMatch(/navigator\.geolocation|getCurrentPosition|watchPosition/);
    expect(code).not.toMatch(/(\d+\s?km|거리\s?순|근처 사람|내 주변)/);
  });

  it('외부 공유·캡처·링크 내보내기 기능이 없다', () => {
    expect(code).not.toMatch(/navigator\.share|navigator\.clipboard|html2canvas|toDataURL/);
    expect(code).not.toMatch(/(공유하기|캡처|링크 복사|내보내기)/);
  });

  it('그룹 채팅·제3자 초대 기능이 없다', () => {
    expect(code).not.toMatch(/(그룹 ?채팅|단체방|초대하기|중재자|participants)/);
  });

  it('개인정보 입력 필드가 없다 (type=email/tel, 실명·생년월일 등)', () => {
    expect(code).not.toMatch(/type="(email|tel|date)"/);
    expect(code).not.toMatch(/autoComplete="(name|email|tel|bday|street-address)"/);
  });
});
