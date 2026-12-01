import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** CLAUDE.md의 "절대 만들지 않을 것"·카피 규칙을 소스 코드 수준에서 검사한다 */
const SRC = join(__dirname, '..', '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === '__tests__' ? [] : sourceFiles(p);
    return /\.(tsx?|css)$/.test(name) ? [p] : [];
  });
}

const files = sourceFiles(SRC);
const code = files.map((f) => readFileSync(f, 'utf8')).join('\n');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');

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

  it('개인정보 입력 필드가 없다 (type=email/tel/date, 실명·생년월일·성별 등)', () => {
    expect(code).not.toMatch(/type="(email|tel|date)"/);
    expect(code).not.toMatch(/autoComplete="(name|email|tel|bday|street-address|sex)"/);
    expect(code).not.toMatch(/(나의 성별|생년월일|실명 입력|전화번호 입력)/);
  });

  it('단정적인 성향 문구를 쓰지 않는다 ("당신은 ○○형입니다")', () => {
    expect(code).not.toMatch(/당신은\s?\S*\s?(형|타입|유형|스타일)(입니다|이에요|예요)/);
  });

  it('일치율 옆에는 항상 "참고용"을 함께 보여 준다', () => {
    const discover = read('pages/DiscoverPage.tsx');
    expect(discover).toMatch(/일치율/);
    expect(discover).toMatch(/참고용/);
  });

  it('페르소나 대화 중 "AI 페르소나" 배지와 실제 대화 전환 시 안전 수칙을 보여 준다', () => {
    const room = read('pages/ChatRoomPage.tsx');
    expect(room).toMatch(/personaPhase \? <Badge tone="persona">AI 페르소나<\/Badge>/);
    expect(room).toMatch(/m\.kind === "transition" && showSafety \? safetyCard/);
  });
});
