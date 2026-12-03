import { afterEach, describe, expect, it } from 'vitest';
import { starDustLayout } from '../../components/ui';
import {
  consumeGestureContinuation,
  isSwipeTriggered,
  rubberBand,
  setGestureContinuation,
} from '../motion';
import { clearReadRooms, getLastRead, markRoomRead } from '../unread';

describe('제스처 물리 유틸 (motion)', () => {
  it('rubberBand: 한계 이내에서는 원래 거리를 그대로 반환하고, 한계를 넘으면 점진적으로 감쇠한다', () => {
    expect(rubberBand(0, 200)).toBe(0);
    expect(rubberBand(120, 200)).toBe(120);
    expect(rubberBand(-200, 200)).toBe(-200);

    const over1 = rubberBand(250, 200, 56);
    const over2 = rubberBand(500, 200, 56);
    expect(over1).toBeGreaterThan(200);
    expect(over1).toBeLessThan(256);
    expect(over2).toBeGreaterThan(over1);
    expect(over2).toBeLessThan(256);
    expect(rubberBand(-250, 200, 56)).toBe(-over1);
  });

  it('isSwipeTriggered: 충분한 거리 또는 같은 방향의 빠른 플릭으로 판정한다', () => {
    // 느린 드래그: 90px 초과 통과, 60px 실패
    expect(isSwipeTriggered(95, 0.1)).toBe(true);
    expect(isSwipeTriggered(-95, -0.1)).toBe(true);
    expect(isSwipeTriggered(60, 0.1)).toBe(false);

    // 빠른 플릭: 50px @ 0.6px/ms 통과
    expect(isSwipeTriggered(50, 0.6)).toBe(true);
    expect(isSwipeTriggered(-50, -0.6)).toBe(true);

    // 미세 흔들림: 15px는 빠른 속도여도 무시
    expect(isSwipeTriggered(15, 2.0)).toBe(false);

    // 반대 방향 속도는 플릭으로 인정하지 않는다
    expect(isSwipeTriggered(50, -0.8)).toBe(false);
  });

  it('setGestureContinuation / consumeGestureContinuation: 1회만 반환하고 0으로 초기화된다', () => {
    setGestureContinuation(142.6);
    expect(consumeGestureContinuation()).toBe(143);
    expect(consumeGestureContinuation()).toBe(0);

    setGestureContinuation(-20);
    expect(consumeGestureContinuation()).toBe(0);
  });
});

describe('StarDust 배치 균일성', () => {
  it('6%~94% 세로 구간 전체에 빈 띠(15% 초과 공백) 없이 고르게 퍼진다', () => {
    for (const count of [8, 10, 12]) {
      const tops = starDustLayout(count)
        .map((d) => d.top)
        .sort((a, b) => a - b);
      expect(tops[0]).toBeGreaterThanOrEqual(6);
      expect(tops[tops.length - 1]).toBeLessThanOrEqual(94);
      for (let i = 1; i < tops.length; i++) {
        expect(tops[i] - tops[i - 1]).toBeLessThanOrEqual(15);
      }
    }
  });
});

describe('읽음 기록 (unread)', () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  const installMockStorage = () => {
    const store = new Map<string, string>();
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

  it('방별 마지막 읽음 시각을 저장·갱신하고 초기화로 비운다', () => {
    installMockStorage();
    expect(getLastRead('room-1')).toBe(0);

    markRoomRead('room-1', 1000);
    expect(getLastRead('room-1')).toBe(1000);

    // 이전 시각으로는 되돌아가지 않는다
    markRoomRead('room-1', 500);
    expect(getLastRead('room-1')).toBe(1000);

    markRoomRead('room-1', 2000);
    expect(getLastRead('room-1')).toBe(2000);

    clearReadRooms();
    expect(getLastRead('room-1')).toBe(0);
  });

  it('localStorage가 없는 환경에서도 안전하게 동작한다', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: undefined,
    });
    expect(getLastRead('room-1')).toBe(0);
    expect(() => markRoomRead('room-1', 1000)).not.toThrow();
    expect(() => clearReadRooms()).not.toThrow();
  });
});
