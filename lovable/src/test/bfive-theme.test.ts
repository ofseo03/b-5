import { readFileSync } from 'node:fs';

import { beforeEach, describe, expect, it } from 'vitest';

import {
  THEME_KEY,
  THEME_OPTIONS,
  getThemePref,
  isAppearance,
  setThemePref,
} from '@/bfive/lib/theme';

// 화면 테마는 '기기 설정' 없이 라이트/다크 두 칸만 남겼다 (B안 세그먼트).
// 예전 '기기 설정'을 고른 사람은 처음 열 때 그 순간의 화면 색으로 고정해야 한다.
describe('화면 테마 선택', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset['appearance'];
  });

  it('선택지는 라이트·다크 두 개뿐이고 "기기 설정"은 없다', () => {
    expect(THEME_OPTIONS.map((o) => o.id)).toEqual(['light', 'dark']);
    expect(THEME_OPTIONS.some((o) => `${o.id}${o.label}`.includes('기기'))).toBe(false);
  });

  it('예전 "기기 설정" 값은 지금 화면 색으로 바꿔 저장한다', () => {
    localStorage.setItem(THEME_KEY, 'system');

    const fixed = getThemePref();

    expect(isAppearance(fixed)).toBe(true);
    expect(localStorage.getItem(THEME_KEY)).toBe(fixed);
  });

  it('저장된 선택을 그대로 쓰고, 바르면 그 값이 저장되고 화면에 적용된다', () => {
    localStorage.setItem(THEME_KEY, 'dark');
    expect(getThemePref()).toBe('dark');

    setThemePref('light');

    expect(localStorage.getItem(THEME_KEY)).toBe('light');
    expect(document.documentElement.dataset['appearance']).toBe('light');
  });
});

// YES 스와이프의 빛은 초록으로 유지한다. '실제 대화' 분홍(--real-rgb)과 같은 토큰을 쓰면
// 오션 데이트 색으로 바뀐 뒤 넘길 때 빛이 분홍으로 변한다.
describe('YES 스와이프 빛은 초록', () => {
  const styles = readFileSync(`${process.cwd()}/src/bfive/styles.css`, 'utf8');
  const explore = readFileSync(`${process.cwd()}/src/bfive/screens/Explore.tsx`, 'utf8');

  it('초록 토큰이 라이트·다크에 모두 있다', () => {
    expect(styles).toMatch(/--yes-rgb: 47 192 140;/);
    expect(styles).toMatch(/--yes-rgb: 23 132 93;/);
  });

  it('카드 테두리 빛·YES 스탬프·오른쪽 가장자리가 초록 토큰을 쓴다', () => {
    expect(explore).toMatch(/glowSide === 'yes' \? 'var\(--yes-rgb\)'/);
    expect(styles).toMatch(/\.stamp--yes \{[^}]*color: var\(--yes\);/);
    expect(styles).toMatch(/\.tour-edge--right \{[^}]*var\(--yes-rgb\)/);
  });

  it("YES 빛이 '실제 대화' 분홍 토큰으로 되돌아가지 않는다", () => {
    expect(explore).not.toMatch(/glowSide === 'yes' \? 'var\(--real-rgb\)'/);
    expect(styles).not.toMatch(/\.tour-edge--right \{[^}]*var\(--real-rgb\)/);
  });
});
