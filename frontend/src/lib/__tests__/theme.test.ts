import { afterEach, describe, expect, it } from 'vitest';
import { THEME_KEY, THEME_PREFS, getThemePref, isThemePref, resolveAppearance } from '../theme';

describe('화면 테마', () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  const installMockStorage = (initial: Record<string, string> = {}) => {
    const store = new Map(Object.entries(initial));
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
  };

  afterEach(() => {
    if (originalDescriptor) Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it('기기 설정이면 OS 테마를, 직접 고르면 그 테마를 쓴다', () => {
    expect(resolveAppearance('system', true)).toBe('dark');
    expect(resolveAppearance('system', false)).toBe('light');
    expect(resolveAppearance('light', true)).toBe('light');
    expect(resolveAppearance('dark', false)).toBe('dark');
  });

  it('저장된 값이 없거나 이상하면 기기 설정으로 본다', () => {
    installMockStorage();
    expect(getThemePref()).toBe('system');
    installMockStorage({ [THEME_KEY]: 'sepia' });
    expect(getThemePref()).toBe('system');
    installMockStorage({ [THEME_KEY]: 'light' });
    expect(getThemePref()).toBe('light');
  });

  it('저장소를 못 쓰는 환경에서도 기기 설정으로 동작한다', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('blocked');
      },
    });
    expect(getThemePref()).toBe('system');
  });

  it('선택지는 기기 설정·라이트·다크 세 가지다', () => {
    expect(THEME_PREFS.map((t) => t.id)).toEqual(['system', 'light', 'dark']);
    expect(THEME_PREFS.every((t) => isThemePref(t.id))).toBe(true);
  });
});
