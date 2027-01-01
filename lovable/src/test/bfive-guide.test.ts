import { afterEach, describe, expect, it } from 'vitest';
import { GUIDE_IDS, markGuideSeen, resetGuides, shouldShowGuide } from '@/bfive/lib/guide';

describe('사용법 가이드 표시 기록 (guide)', () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let store: Map<string, string>;

  const installMockStorage = () => {
    store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    });
  };

  afterEach(() => {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  it('처음에는 모든 화면 가이드를 보여 주고, 본 화면만 다시 띄우지 않는다', () => {
    installMockStorage();
    for (const id of GUIDE_IDS) expect(shouldShowGuide(id)).toBe(true);

    markGuideSeen('explore');
    expect(shouldShowGuide('explore')).toBe(false);
    expect(shouldShowGuide('me')).toBe(true);
    expect(shouldShowGuide('chat-persona')).toBe(true);
  });

  it('다시 보기·새 가입·초기화(resetGuides)는 모든 화면 가이드를 다시 켠다', () => {
    installMockStorage();
    for (const id of GUIDE_IDS) markGuideSeen(id);
    store.set('b-five:guide-explore', '1'); // 이전 버전 코치마크 기록

    resetGuides();
    for (const id of GUIDE_IDS) expect(shouldShowGuide(id)).toBe(true);
    expect(store.size).toBe(0);
  });

  it('localStorage를 못 쓰는 환경에서는 가이드를 띄우지 않고 오류도 내지 않는다', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: undefined,
    });
    expect(shouldShowGuide('explore')).toBe(false);
    expect(() => markGuideSeen('explore')).not.toThrow();
    expect(() => resetGuides()).not.toThrow();
  });
});
