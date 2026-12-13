import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  beginGesture,
  freshVelocity,
  haptic,
  isSwipeTriggered,
  prefersReducedMotion,
  updateGestureVelocity,
  type GestureTrack,
} from '../lib/motion';
import { ProfileAvatar } from './ui';

export type SwipeDir = 'left' | 'right' | 'up' | 'down';

/** 가이드 한 단계 */
export interface TourStep {
  id: string;
  title: string;
  body: ReactNode;
  /** 비출 요소의 data-tour 값. 없으면 화면 가운데에 설명만 띄운다 */
  target?: string;
  /** 비출 요소가 지금 화면에 없으면 이 단계를 건너뛴다 */
  optional?: boolean;
  /** 연습 카드: 이 방향으로 밀어야 다음 단계로 넘어간다 (실제 기록에는 남지 않는다) */
  practice?: SwipeDir;
  /** 손가락 애니메이션으로 밀 방향을 보여 준다 (비춘 요소 위, 없으면 화면 가운데) */
  gesture?: SwipeDir;
  /** 마지막 단계의 마침 버튼 문구 (예: '둘러보기 시작'). 마지막이 아닌 단계에서는 쓰지 않는다 */
  nextLabel?: string;
}

/** 연습 카드를 밀면 드러나는 곳 — 실제 화면의 미리보기 위치와 같다 */
const PRACTICE_DEST: Record<SwipeDir, { label: string; arrow: string }> = {
  right: { label: 'YES', arrow: '→' },
  left: { label: 'NO', arrow: '←' },
  down: { label: '대화방', arrow: '↓' },
  up: { label: '내 카드', arrow: '↑' },
};

const DIR_WORD: Record<SwipeDir, string> = {
  right: '오른',
  left: '왼',
  down: '아래',
  up: '위',
};

/** 화면 전환 애니메이션이 끝난 뒤에 대상을 잰다 (--dur-transition 320ms) */
const OPEN_DELAY_MS = 380;
const SUCCESS_MS = 700;
const HOLE_PAD = 6;

/** 지금 보이는 화면에서 data-tour 요소를 찾는다 (화면 전환 중 사라지는 쪽 레이어는 뺀다) */
function findTarget(id: string): HTMLElement | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${id}"]`));
  return all.find((el) => !el.closest('.tr-exit') && el.getClientRects().length > 0) ?? null;
}

type Rect = { top: number; left: number; width: number; height: number };

function sameRect(a: Rect | null, b: Rect | null): boolean {
  if (!a || !b) return a === b;
  return (
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  );
}

/**
 * 단계별 사용법 가이드.
 * - 비출 요소 주변만 밝게 두고 나머지는 어둡게 덮는다 (가이드 중에는 뒤 화면이 눌리지 않는다)
 * - '다음'·'이전' 버튼은 없다. 설명은 화면을 왼쪽으로 밀면 다음, 오른쪽으로 밀면 이전 단계로 넘어간다
 *   (키보드: → 다음, ← 이전). 마지막 단계에만 마침 버튼을 둔다
 * - 스와이프 단계는 연습 카드를 직접 밀어 봐야 넘어간다 (화면을 왼쪽으로 밀어 건너뛸 수 없다)
 */
export function GuideTour({
  open,
  steps,
  label,
  onClose,
}: {
  open: boolean;
  steps: TourStep[];
  /** 스크린리더용 가이드 이름 */
  label: string;
  /** finished: 끝까지 봤으면 true, 건너뛰었으면 false — 둘 다 "봤음"으로 기록한다 */
  onClose: (finished: boolean) => void;
}) {
  const [active, setActive] = useState<TourStep[] | null>(null);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  /** 말풍선 실제 높이 — 비출 요소와 겹치는지 판단할 때 쓴다 */
  const [bubbleH, setBubbleH] = useState(200);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window === 'undefined' ? 390 : window.innerWidth,
    h: typeof window === 'undefined' ? 844 : window.innerHeight,
  }));
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  /** 설명 넘기기 스와이프 (연습 카드·버튼 밖에서 시작한 것만) */
  const swipeRef = useRef<GestureTrack | null>(null);
  /** 미는 동안 말풍선이 손가락을 조금 따라온다 (px) */
  const [dragX, setDragX] = useState(0);
  const stepsRef = useRef(steps);
  stepsRef.current = steps;

  // 열릴 때: 화면이 자리 잡은 뒤 지금 없는 선택 단계를 빼고 시작한다
  useEffect(() => {
    if (!open) {
      setActive(null);
      return;
    }
    const t = window.setTimeout(() => {
      const list = stepsRef.current.filter((s) => !(s.optional && s.target && !findTarget(s.target)));
      setIndex(0);
      setActive(list.length ? list : null);
      if (!list.length) onClose(true);
    }, OPEN_DELAY_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const step = active?.[index] ?? null;

  // 비출 요소 위치를 매 프레임 따라간다 (스크롤·화면 전환·글꼴 로딩에도 어긋나지 않게)
  useEffect(() => {
    if (!step) return;
    setRect(null);
    let raf = 0;
    let scrolled = false;
    const tick = () => {
      const h = bubbleRef.current?.offsetHeight;
      if (h) setBubbleH((cur) => (Math.abs(cur - h) < 1 ? cur : h));
      if (!step.target) {
        raf = window.requestAnimationFrame(tick);
        return;
      }
      const el = findTarget(step.target);
      if (el) {
        const r = el.getBoundingClientRect();
        if (!scrolled && (r.bottom > window.innerHeight || r.top < 0)) {
          scrolled = true;
          el.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
        }
        const next = { top: r.top, left: r.left, width: r.width, height: r.height };
        setRect((cur) => (sameRect(cur, next) ? cur : next));
      } else {
        setRect((cur) => (cur === null ? cur : null));
      }
      raf = window.requestAnimationFrame(tick);
    };
    tick();
    return () => window.cancelAnimationFrame(raf);
  }, [step]);

  useEffect(() => {
    if (!active) return;
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [active]);

  // 단계가 바뀌면 설명 말풍선으로 초점을 옮긴다 (스크린리더가 새 설명을 읽도록)
  useLayoutEffect(() => {
    if (step) bubbleRef.current?.focus({ preventScroll: true });
  }, [step]);

  const finish = useCallback(
    (finished: boolean) => {
      setActive(null);
      onClose(finished);
    },
    [onClose],
  );

  const next = useCallback(() => {
    if (!active) return;
    haptic(6);
    if (index >= active.length - 1) finish(true);
    else setIndex(index + 1);
  }, [active, index, finish]);

  const prev = () => {
    if (index > 0) {
      haptic(6);
      setIndex(index - 1);
    }
  };

  if (!active || !step || typeof document === 'undefined') return null;

  const isLast = index === active.length - 1;
  const hole = rect
    ? {
        top: rect.top - HOLE_PAD,
        left: rect.left - HOLE_PAD,
        width: rect.width + HOLE_PAD * 2,
        height: rect.height + HOLE_PAD * 2,
      }
    : null;

  // 말풍선 위치: 항상 화면 위쪽에 고정한다 (단계가 바뀌어도 설명이 위아래로 뛰지 않게).
  // 비출 요소가 위쪽에 있어 말풍선에 가려질 때만 그 요소 바로 아래로 내린다
  const TOP_GAP = 12;
  let bubblePos: CSSProperties = { top: `calc(${TOP_GAP}px + env(safe-area-inset-top))` };
  let placement: 'top' | 'below' | 'bottom' = 'top';
  if (hole && hole.top < TOP_GAP + bubbleH + 12) {
    const below = hole.top + hole.height + 12;
    if (below + bubbleH + 12 <= viewport.h) {
      placement = 'below';
      bubblePos = { top: below };
    } else {
      // 화면을 거의 다 차지하는 요소(요청 카드 등): 아래쪽에 둔다
      placement = 'bottom';
      bubblePos = { bottom: 'calc(12px + env(safe-area-inset-bottom))' };
    }
  }

  const gestureAt: CSSProperties | null = step.gesture
    ? hole
      ? { top: hole.top + hole.height / 2, left: hole.left + hole.width / 2 }
      : { top: '58%', left: '50%' }
    : null;

  const titleId = `tour-title-${step.id}`;

  return createPortal(
    <div
      className="tour"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === 'Escape') finish(false);
        // 버튼 대신 키보드로도 넘긴다 (연습 단계는 카드를 밀어야 넘어간다)
        else if (e.key === 'ArrowRight' && !step.practice) next();
        else if (e.key === 'ArrowLeft') prev();
      }}
      onPointerDown={(e) => {
        // 연습 카드와 버튼(건너뛰기·마침)에서 시작한 터치는 각자 처리한다
        if (!e.isPrimary || (e.target as HTMLElement).closest('.tour-practice__card, button')) return;
        swipeRef.current = beginGesture(e);
      }}
      onPointerMove={(e) => {
        const g = swipeRef.current;
        if (!g || g.id !== e.pointerId) return;
        const { dx, dy } = updateGestureVelocity(g, e.clientX, e.clientY);
        if (Math.abs(dx) > Math.abs(dy)) setDragX(dx * 0.35);
      }}
      onPointerUp={(e) => {
        const g = swipeRef.current;
        if (!g || g.id !== e.pointerId) return;
        swipeRef.current = null;
        setDragX(0);
        const dx = e.clientX - g.startX;
        const dy = e.clientY - g.startY;
        const { vx } = freshVelocity(g);
        if (Math.abs(dx) <= Math.abs(dy) || !isSwipeTriggered(dx, vx)) return;
        // 왼쪽으로 밀면 다음 (마지막 단계에서는 마친다), 오른쪽으로 밀면 이전
        if (dx < 0 && !step.practice) next();
        else if (dx > 0) prev();
      }}
      onPointerCancel={() => {
        swipeRef.current = null;
        setDragX(0);
      }}
    >
      {/* 어두운 막: 비출 요소가 있으면 그 자리만 뚫어 둔다 */}
      {hole ? (
        <div className="tour__hole" style={hole} aria-hidden />
      ) : (
        <div className="tour__scrim" aria-hidden />
      )}

      {gestureAt && (
        <span className={`tour-hand tour-hand--${step.gesture}`} style={gestureAt} aria-hidden key={`hand-${step.id}`}>
          <span className="tour-hand__trail" />
          <span className="tour-hand__finger" />
        </span>
      )}

      {step.practice && <PracticeCard key={step.id} dir={step.practice} onDone={next} />}

      <div
        ref={bubbleRef}
        className={`tour__bubble tour__bubble--${placement}`}
        style={dragX ? { ...bubblePos, transform: `translateX(${dragX}px)` } : bubblePos}
        tabIndex={-1}
        aria-labelledby={titleId}
        aria-live="polite"
        key={`bubble-${step.id}`}
      >
        <p className="tour__progress" aria-label={`${active.length}단계 중 ${index + 1}단계`}>
          {active.map((s, i) => (
            <span key={s.id} className={`tour__dot${i === index ? ' is-on' : i < index ? ' is-done' : ''}`} />
          ))}
        </p>
        <h2 className="tour__title" id={titleId}>
          {step.title}
        </h2>
        <div className="tour__body">{step.body}</div>
        <div className="tour__actions">
          {isLast ? (
            <span />
          ) : (
            <button type="button" className="link-btn tour__skip" onClick={() => finish(false)}>
              건너뛰기
            </button>
          )}
          {isLast ? (
            // 마지막 단계만 마침 버튼을 둔다 (화면을 왼쪽으로 밀어도 마친다)
            <button type="button" className="btn btn--primary tour__btn" onClick={next}>
              {step.nextLabel ?? '알겠어요'}
            </button>
          ) : (
            // '다음'·'이전' 버튼 대신 밀어서 넘기는 방법을 알려 준다
            // 연습 단계는 카드 아래에 밀 방향이 따로 나오므로 비워 둔다 (같은 안내를 두 번 띄우지 않게)
            <span className="tour__swipe-hint">
              {step.practice ? '' : index > 0 ? '왼쪽으로 밀면 다음 · 오른쪽은 이전' : '왼쪽으로 밀면 다음'}
            </span>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** 각 화면의 ? 버튼: 그 화면의 사용법 가이드를 다시 띄운다 */
export function GuideHelpButton({
  onClick,
  tour,
  className = 'help-btn',
}: {
  onClick: () => void;
  /** 가이드에서 이 버튼을 비출 때 쓰는 data-tour 값 */
  tour?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={className}
      data-tour={tour}
      // 화면 스와이프 제스처가 시작되지 않게
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => {
        haptic(6);
        onClick();
      }}
      aria-label="이 화면 사용법 다시 보기"
    >
      ?
    </button>
  );
}

/** 연습 카드: 실제 둘러보기 카드처럼 밀어 볼 수 있다. 정해진 방향으로 밀면 다음 단계로 넘어간다 */
function PracticeCard({ dir, onDone }: { dir: SwipeDir; onDone: () => void }) {
  const [off, setOff] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<null | 'ok' | 'wrong'>(null);
  const [flyTo, setFlyTo] = useState<SwipeDir | null>(null);
  const gestureRef = useRef<GestureTrack | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const horizontal = dir === 'left' || dir === 'right';
  // 정해진 방향으로 얼마나 밀었는지 (0~1)
  const along = dir === 'right' ? off.x : dir === 'left' ? -off.x : dir === 'down' ? off.y : -off.y;
  const progress = Math.max(0, Math.min(1, along / 90));
  const dest = PRACTICE_DEST[dir];

  const fly = flyTo
    ? { right: [520, 0], left: [-520, 0], down: [0, 620], up: [0, -620] }[flyTo]
    : null;
  const x = fly ? fly[0] : off.x;
  const y = fly ? fly[1] : off.y;
  const rot = fly ? (flyTo === 'right' ? 18 : flyTo === 'left' ? -18 : 0) : off.x / 18;

  return (
    <div className={`tour-practice tour-practice--${dir}`}>
      {/* 맞는 방향으로 밀면 그쪽 화면 가장자리가 색으로 물들고, 성공하면 한 번 번쩍인다 */}
      <span
        className={`tour-edge tour-edge--${dir}${result === 'ok' ? ' is-flash' : ''}`}
        style={result === 'ok' ? undefined : { opacity: progress * 0.85 }}
        aria-hidden
      />
      {/* 밀면 드러나는 곳: 실제 화면과 같은 쪽에 표시한다 */}
      <span
        className={`tour-practice__dest tour-practice__dest--${dir}${progress >= 1 || result === 'ok' ? ' is-ready' : ''}`}
        style={{ opacity: 0.45 + 0.55 * progress }}
        aria-hidden
      >
        {horizontal ? (
          dest.label
        ) : (
          <>
            {dir === 'up' && <b>{dest.arrow}</b>} {dest.label} {dir === 'down' && <b>{dest.arrow}</b>}
          </>
        )}
      </span>

      <div
        className={`tour-practice__card${dragging ? ' is-dragging' : ''}${result === 'wrong' ? ' is-wrong' : ''}`}
        style={{ transform: `translate(${x}px, ${y}px) rotate(${rot}deg)`, opacity: fly ? 0 : 1 }}
        onPointerDown={(e) => {
          if (!e.isPrimary || result === 'ok') return;
          gestureRef.current = beginGesture(e);
          setDragging(true);
          setResult(null);
          try {
            e.currentTarget.setPointerCapture?.(e.pointerId);
          } catch {
            /* ignore */
          }
        }}
        onPointerMove={(e) => {
          const g = gestureRef.current;
          if (!g || g.id !== e.pointerId) return;
          const { dx, dy } = updateGestureVelocity(g, e.clientX, e.clientY);
          setOff({ x: dx, y: dy });
        }}
        onPointerUp={(e) => {
          const g = gestureRef.current;
          if (!g || g.id !== e.pointerId) return;
          gestureRef.current = null;
          setDragging(false);
          const dx = e.clientX - g.startX;
          const dy = e.clientY - g.startY;
          const { vx, vy } = freshVelocity(g);
          const isH = Math.abs(dx) > Math.abs(dy);
          const triggered = isH ? isSwipeTriggered(dx, vx) : isSwipeTriggered(dy, vy);
          const got: SwipeDir = isH ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
          if (triggered && got === dir) {
            haptic(14);
            setResult('ok');
            setFlyTo(dir);
            timerRef.current = window.setTimeout(onDone, prefersReducedMotion() ? 250 : SUCCESS_MS);
            return;
          }
          setOff({ x: 0, y: 0 });
          if (triggered) {
            haptic([8, 40, 8]);
            setResult('wrong');
          }
        }}
        onPointerCancel={() => {
          gestureRef.current = null;
          setDragging(false);
          setOff({ x: 0, y: 0 });
        }}
        aria-label={`연습 카드. ${DIR_WORD[dir]}쪽으로 밀어 보세요`}
      >
        {horizontal && progress > 0 && (
          <span
            className={`stamp stamp--${dir === 'right' ? 'yes' : 'no'}${progress >= 1 ? ' is-ready' : ''}`}
            style={{ opacity: progress, transform: `rotate(${dir === 'right' ? -12 : 12}deg)` }}
            aria-hidden
          >
            {dest.label}
          </span>
        )}
        <ProfileAvatar animal="rabbit" size={64} />
        <strong className="tour-practice__name">홍길동</strong>
        <span className="tour-practice__intro">주말엔 동네 빵집을 찾아다녀요</span>
        <span className="tour-practice__tag">연습용 카드 · 기록에 남지 않아요</span>
      </div>

      {!dragging && result !== 'ok' && (
        <span className={`tour-hand tour-hand--${dir} tour-hand--practice`} aria-hidden>
          <span className="tour-hand__trail" />
          <span className="tour-hand__finger" />
        </span>
      )}

      <p className={`tour-practice__feedback${result ? ` is-${result}` : ''}${dragging ? ' is-hidden' : ''}`} role="status">
        {result === 'ok'
          ? '잘했어요!'
          : result === 'wrong'
            ? `반대 방향이에요. ${DIR_WORD[dir]}쪽으로 밀어 보세요 ${dest.arrow}`
            : `카드를 ${DIR_WORD[dir]}쪽으로 밀어 보세요 ${dest.arrow}`}
      </p>
    </div>
  );
}
