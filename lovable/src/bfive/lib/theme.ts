/**
 * 화면 테마 (라이트 / 다크).
 * 선택값은 이 브라우저 localStorage에만 저장한다 — 개인정보가 아니라 서버로 보내지 않는다.
 * 실제 적용은 <html data-appearance="light|dark"> 속성으로 하고, 색은 styles.css 토큰이 맡는다.
 * 예전에 '기기 설정'을 고른 사람은 처음 열 때 그 순간의 화면 색을 저장해 그대로 유지한다.
 */

export type Appearance = 'light' | 'dark';

export const THEME_KEY = 'b-five:theme';
/** 테마 선택이 바뀌면 window에 보내는 이벤트 — 화면 어디서 바꿔도 선택 UI가 따라온다 */
export const THEME_EVENT = 'b-five:theme-change';
/** 브라우저 상단 바 색 (theme-color) — 각 테마의 배경색 */
export const THEME_COLOR: Record<Appearance, string> = { light: '#F2F9FC', dark: '#0F1E2A' };
/** 화면 테마 선택지: 해(라이트) / 달(다크) 두 칸만 둔다 */
export const THEME_OPTIONS: { id: Appearance; label: string }[] = [
  { id: 'light', label: '라이트' },
  { id: 'dark', label: '다크' },
];

export function isAppearance(v: unknown): v is Appearance {
  return v === 'light' || v === 'dark';
}

function systemPrefersDark(): boolean {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return true; // 판단할 수 없으면 기존 디자인(다크)
  }
}

/**
 * 저장된 선택.
 * 값이 없거나 예전에 '기기 설정'을 고른 사람이면, 지금 OS가 요구하는 화면 색을 저장해 고정한다.
 */
export function getThemePref(): Appearance {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (isAppearance(v)) return v;
    const fixed: Appearance = systemPrefersDark() ? 'dark' : 'light';
    localStorage.setItem(THEME_KEY, fixed);
    return fixed;
  } catch {
    return 'dark';
  }
}

export function applyAppearance(appearance: Appearance): void {
  const root = document.documentElement;
  root.dataset['appearance'] = appearance;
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
    const a = document.documentElement.dataset['appearance'];
    if (a === 'light' || a === 'dark') return a;
  } catch {
    // document가 없는 환경
  }
  return getThemePref();
}

/** 라이트 ↔ 다크 전환 (첫 화면 토글). 선택은 마이 화면 '화면 테마'와 같은 값으로 저장된다 */
export function toggleAppearance(): Appearance {
  const next: Appearance = getAppearance() === 'dark' ? 'light' : 'dark';
  setThemePref(next);
  return next;
}

export function setThemePref(pref: Appearance): void {
  try {
    localStorage.setItem(THEME_KEY, pref);
  } catch {
    // 저장 실패해도 이번 세션에는 적용된다
  }
  applyAppearance(pref);
}

/** 앱 시작 시 1회: 저장된 선택을 적용한다 (더 이상 기기의 색을 따라가지 않는다) */
export function initTheme(): void {
  applyAppearance(getThemePref());
}
