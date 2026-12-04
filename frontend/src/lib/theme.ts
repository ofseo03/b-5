/**
 * 화면 테마 (시스템 / 라이트 / 다크).
 * 선택값은 이 브라우저 localStorage에만 저장한다 — 개인정보가 아니라 서버로 보내지 않는다.
 * 실제 적용은 <html data-appearance="light|dark"> 속성으로 하고, 색은 styles.css 토큰이 맡는다.
 * index.html의 인라인 스크립트가 첫 페인트 전에 같은 규칙으로 속성을 먼저 붙인다 (깜빡임 방지).
 */

export type ThemePref = 'system' | 'light' | 'dark';
export type Appearance = 'light' | 'dark';

export const THEME_KEY = 'b-five:theme';
/** 테마 선택이 바뀌면 window에 보내는 이벤트 — 화면 어디서 바꿔도 선택 UI가 따라온다 */
export const THEME_EVENT = 'b-five:theme-change';
export const THEME_PREFS: { id: ThemePref; label: string }[] = [
  { id: 'system', label: '기기 설정' },
  { id: 'light', label: '라이트' },
  { id: 'dark', label: '다크' },
];
/** 브라우저 상단 바 색 (theme-color) — 각 테마의 배경색 */
export const THEME_COLOR: Record<Appearance, string> = { light: '#fbf7f4', dark: '#101015' };

export function isThemePref(v: unknown): v is ThemePref {
  return v === 'system' || v === 'light' || v === 'dark';
}

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return isThemePref(v) ? v : 'system';
  } catch {
    return 'system';
  }
}

export function resolveAppearance(pref: ThemePref, systemPrefersDark: boolean): Appearance {
  if (pref === 'system') return systemPrefersDark ? 'dark' : 'light';
  return pref;
}

function systemPrefersDark(): boolean {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return true; // 판단할 수 없으면 기존 디자인(다크)
  }
}

export function applyAppearance(appearance: Appearance): void {
  const root = document.documentElement;
  root.dataset.appearance = appearance;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[appearance]);
  try {
    window.dispatchEvent(new Event(THEME_EVENT));
  } catch {
    // 이벤트를 못 보내는 환경
  }
}

/** 지금 화면에 적용된 테마 */
export function getAppearance(): Appearance {
  try {
    const a = document.documentElement.dataset.appearance;
    if (a === 'light' || a === 'dark') return a;
  } catch {
    // document가 없는 환경
  }
  return resolveAppearance(getThemePref(), systemPrefersDark());
}

/** 라이트 ↔ 다크 전환 (첫 화면 토글). 선택은 마이 페이지 '화면 테마'와 같은 값으로 저장된다 */
export function toggleAppearance(): Appearance {
  const next: Appearance = getAppearance() === 'dark' ? 'light' : 'dark';
  setThemePref(next);
  return next;
}

export function setThemePref(pref: ThemePref): void {
  try {
    if (pref === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, pref);
  } catch {
    // 저장 실패해도 이번 세션에는 적용된다
  }
  applyAppearance(resolveAppearance(pref, systemPrefersDark()));
}

/** 앱 시작 시 1회: 현재 선택을 적용하고, '기기 설정'일 때 OS 테마 변경을 따라간다 */
export function initTheme(): void {
  applyAppearance(resolveAppearance(getThemePref(), systemPrefersDark()));
  try {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
      if (getThemePref() === 'system') applyAppearance(e.matches ? 'dark' : 'light');
    });
  } catch {
    // matchMedia가 없는 환경
  }
}
