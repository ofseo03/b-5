export const CARD_LEAVE_MS = 300;
export const TRANSITION_MS = 320;
export const SHEET_EXIT_MS = 180;
export const SWIPE_THRESHOLD = 90;
export const REVEAL_MAX = 200;
export const DRAG_SLOP = 10;
export const FLICK_MIN_DIST = 36;
export const FLICK_VELOCITY = 0.45; // px/ms

/** Reduced-motion 환경인지 안전하게 확인한다 */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  );
}

/** 가벼운 햅틱 피드백 (reduced-motion이거나 미지원 기기에서는 무시) */
export function haptic(pattern: number | number[] = 10): void {
  if (prefersReducedMotion() || typeof navigator === 'undefined') return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* ignore */
  }
}

/** 한계 거리를 넘으면 점진적으로 감쇠되는 러버밴드 저항을 적용한다 */
export function rubberBand(distance: number, limit: number, maxOverflow = 56): number {
  const abs = Math.abs(distance);
  if (abs <= limit) return distance;
  const extra = abs - limit;
  const damped = (extra * maxOverflow) / (extra + maxOverflow * 2);
  return Math.sign(distance) * (limit + damped);
}

/** 거리 임계값 또는 빠른 플릭 속도로 스와이프 확정을 판정한다 */
export function isSwipeTriggered(
  distance: number,
  velocityPxPerMs: number,
  threshold = SWIPE_THRESHOLD,
): boolean {
  if (Math.abs(distance) > threshold) return true;
  return (
    Math.abs(distance) >= FLICK_MIN_DIST &&
    Math.abs(velocityPxPerMs) >= FLICK_VELOCITY &&
    Math.sign(distance) === Math.sign(velocityPxPerMs)
  );
}

let pendingOffset = 0;

/** 제스처로 이미 드러난 오프셋을 다음 화면 전환 애니메이션 시작점에 이어 준다 */
export function setGestureContinuation(px: number): void {
  pendingOffset = Math.max(0, Math.round(px));
}

/** 저장된 제스처 연속 오프셋을 꺼내고 즉시 초기화한다 */
export function consumeGestureContinuation(): number {
  const v = pendingOffset;
  pendingOffset = 0;
  return v;
}

/** 포인터 드래그 제스처 추적용 공통 상태 */
export interface GestureTrack {
  id: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  lastTime: number;
  vx: number;
  vy: number;
  captured: boolean;
  dragged: boolean;
  crossedThreshold: boolean;
}

export function beginGesture(e: { pointerId: number; clientX: number; clientY: number }): GestureTrack {
  const now = performance.now();
  return {
    id: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    lastX: e.clientX,
    lastY: e.clientY,
    lastTime: now,
    vx: 0,
    vy: 0,
    captured: false,
    dragged: false,
    crossedThreshold: false,
  };
}

export function updateGestureVelocity(
  g: GestureTrack,
  clientX: number,
  clientY: number,
): { dx: number; dy: number } {
  const now = performance.now();
  const dt = now - g.lastTime;
  if (dt > 0) {
    g.vx = (clientX - g.lastX) / dt;
    g.vy = (clientY - g.lastY) / dt;
  }
  g.lastX = clientX;
  g.lastY = clientY;
  g.lastTime = now;
  const dx = clientX - g.startX;
  const dy = clientY - g.startY;
  if (!g.dragged && (Math.abs(dx) > DRAG_SLOP || Math.abs(dy) > DRAG_SLOP)) {
    g.dragged = true;
  }
  return { dx, dy };
}

export function freshVelocity(g: GestureTrack): { vx: number; vy: number } {
  if (performance.now() - g.lastTime > 100) {
    return { vx: 0, vy: 0 };
  }
  return { vx: g.vx, vy: g.vy };
}
