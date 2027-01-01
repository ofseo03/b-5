import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { GuideHelpButton, GuideTour } from '../components/GuideTour';
import { CHATS_STEPS } from '../components/guideSteps';
import { ProfileAvatar, ExplorePeek, StarDust } from '../components/ui';
import { markGuideSeen, shouldShowGuide } from '../lib/guide';
import { avatarTint } from '../data/photos';
import {
  DRAG_SLOP,
  REVEAL_MAX,
  SWIPE_THRESHOLD,
  beginGesture,
  freshVelocity,
  haptic,
  isSwipeTriggered,
  prefersReducedMotion,
  rubberBand,
  setGestureContinuation,
  updateGestureVelocity,
  type GestureTrack,
} from '../lib/motion';
import { getLastRead } from '../lib/unread';
import type { PublicProfile, RoomView } from '../api';

export function ChatList({
  rooms,
  exploreProfile,
  onOpen,
  onBack,
}: {
  rooms: RoomView[];
  /** 둘러보기 미리보기용 현재 프로필 */
  exploreProfile: PublicProfile | null;
  onOpen: (roomId: string) => void;
  onBack: () => void;
}) {
  const gestureRef = useRef<GestureTrack | null>(null);
  const suppressClickRef = useRef(false);
  const sectionRef = useRef<HTMLElement | null>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const prevTopsRef = useRef(new Map<string, number>());
  const [dy, setDy] = useState(0);
  const [snapping, setSnapping] = useState(false);
  const [scrollable, setScrollable] = useState(false);
  /** 처음 들어올 때 한 번: 대화방 목록 사용법 */
  const [showGuide, setShowGuide] = useState(() => shouldShowGuide('chats'));
  const guide = (
    <GuideTour
      open={showGuide}
      steps={CHATS_STEPS}
      label="대화방 목록 사용법"
      onClose={() => {
        markGuideSeen('chats');
        setShowGuide(false);
      }}
    />
  );

  // 마지막 메시지 시각 순. 보이는 메시지가 없는 받은 요청은 요청 시각으로 둔다
  const activityAt = (r: RoomView) => r.lastMessage?.createdAt ?? r.realRequestedAt ?? r.createdAt;
  const sorted = [...rooms].sort((a, b) => activityAt(b) - activityAt(a));
  const orderKey = sorted.map((r) => r.id).join(',');

  // 목록이 뷰포트를 넘겨 스크롤이 필요한지 측정한다
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || rooms.length === 0) {
      setScrollable(false);
      return;
    }
    const measure = () => {
      const totalH = Math.max(el.scrollHeight, document.documentElement.scrollHeight);
      setScrollable(totalH > window.innerHeight + 2);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [rooms.length]);

  // 스크롤 가능한 목록에서는 맨 아래에서 위로 당길 때만 브라우저 스크롤 대신 내비게이션을 우선한다
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || !scrollable) return;
    let startY = 0;
    let startedAtBottom = false;
    const isAtBottom = () =>
      window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    const onTouchStart = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (e.touches.length !== 1 || !touch) return;
      startY = touch.clientY;
      startedAtBottom = isAtBottom();
    };
    const onTouchMove = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (e.touches.length !== 1 || !touch) return;
      const touchY = touch.clientY;
      if (startedAtBottom && touchY < startY - 4) {
        e.preventDefault();
      }
    };
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
    };
  }, [scrollable]);

  // 방 순서가 바뀔 때 FLIP 애니메이션으로 부드럽게 재정렬한다
  useLayoutEffect(() => {
    const nextTops = new Map<string, number>();
    const anims: { el: HTMLLIElement; delta: number }[] = [];
    for (const r of sorted) {
      const el = rowRefs.current.get(r.id);
      if (!el) continue;
      const top = el.getBoundingClientRect().top;
      nextTops.set(r.id, top);
      const prevTop = prevTopsRef.current.get(r.id);
      if (prevTop !== undefined) {
        const delta = prevTop - top;
        if (Math.abs(delta) > 0.5) anims.push({ el, delta });
      }
    }
    prevTopsRef.current = nextTops;

    if (anims.length === 0 || prefersReducedMotion()) return;
    for (const { el, delta } of anims) {
      el.style.animation = 'none';
      el.style.transition = 'none';
      el.style.transform = `translateY(${delta}px)`;
    }
    sectionRef.current?.getBoundingClientRect();
    for (const { el } of anims) {
      el.style.transition = 'transform var(--dur-enter) var(--ease-out)';
      el.style.transform = '';
      const clear = () => {
        el.style.transition = '';
        el.removeEventListener('transitionend', clear);
      };
      el.addEventListener('transitionend', clear);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderKey]);

  const isAtBottom = () =>
    typeof window === 'undefined' ||
    window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;

  /** 위로 스와이프: 화면이 위로 밀리며 아래쪽에서 둘러보기가 점점 드러난다 */
  const nav = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (!e.isPrimary || gestureRef.current !== null) return;
      setSnapping(false);
      gestureRef.current = beginGesture(e);
      setDy(0);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const g = gestureRef.current;
      if (!g || g.id !== e.pointerId) return;
      if (e.pointerType === 'mouse' && e.buttons === 0) {
        gestureRef.current = null;
        setDy(0);
        return;
      }
      const { dx, dy: nextDy } = updateGestureVelocity(g, e.clientX, e.clientY);
      const canPullUp = !scrollable || isAtBottom();
      if (!canPullUp || nextDy > 0) {
        g.crossedThreshold = false;
        setDy(0);
        return;
      }
      if (!g.captured && nextDy < -DRAG_SLOP && Math.abs(nextDy) > Math.abs(dx)) {
        try {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          g.captured = true;
        } catch {
          /* ignore */
        }
      }
      const crossed = nextDy <= -SWIPE_THRESHOLD;
      if (crossed && !g.crossedThreshold) {
        g.crossedThreshold = true;
        haptic(10);
      } else if (!crossed) {
        g.crossedThreshold = false;
      }
      setDy(nextDy);
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      const g = gestureRef.current;
      if (!g || g.id !== e.pointerId) return;
      const d = e.clientY - g.startY;
      const { vy } = freshVelocity(g);
      const wasDragged = g.dragged;
      gestureRef.current = null;
      setDy(0);
      if (wasDragged) {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      }
      const canPullUp = !scrollable || isAtBottom();
      if (canPullUp && d < 0 && isSwipeTriggered(d, vy)) {
        const currentReveal = d < -24 ? rubberBand(-d, REVEAL_MAX) : 0;
        setGestureContinuation(currentReveal);
        haptic(12);
        onBack();
      } else if (d < -24 && canPullUp) {
        setSnapping(true);
      }
    },
    onPointerCancel: (e: React.PointerEvent<HTMLElement>) => {
      const g = gestureRef.current;
      if (!g || g.id !== e.pointerId) return;
      gestureRef.current = null;
      setDy(0);
    },
    onClickCapture: (e: React.MouseEvent<HTMLElement>) => {
      if (suppressClickRef.current) {
        e.stopPropagation();
        e.preventDefault();
      }
    },
  };

  const revealPx = dy < -24 ? rubberBand(-dy, REVEAL_MAX) : 0;
  const offsetY = -revealPx;
  const dragging = revealPx > 0;
  const navReady = -dy >= SWIPE_THRESHOLD;

  if (rooms.length === 0) {
    return (
      <>
      {guide}
      <section ref={sectionRef} className="tab-body tab-body--center tab-body--vnav" {...nav}>
        <StarDust count={10} />
        <GuideHelpButton tour="chats-help" onClick={() => setShowGuide(true)} />
        {dragging && (
          <div
            className={`nav-preview nav-preview--bottom nav-preview--fixed${navReady ? ' is-ready' : ''}`}
            style={{ clipPath: `inset(calc(100% - ${revealPx}px) 0 0 0)` }}
            aria-hidden
          >
            <span className="nav-preview__title">둘러보기</span>
            {exploreProfile && (
              <ExplorePeek nickname={exploreProfile.nickname} animal={exploreProfile.animal} photo={exploreProfile.photo} intro={exploreProfile.intro} />
            )}
          </div>
        )}
        <div
          className={`nav-content${snapping ? ' nav-content--snap' : ''}`}
          style={{ transform: `translateY(${offsetY}px)` }}
        >
          <div className="empty">
            <h2>아직 대화방이 없어요</h2>
            <p className="muted">마음에 드는 프로필에 Yes를 누르면 AI 토키와 대화를 시작할 수 있어요.</p>
            {/* 내 카드 화면과 같은 동그라미 X: 닫고 프로필 둘러보기로 돌아간다 */}
            <button
              type="button"
              className="round-close"
              data-tour="chats-close"
              onClick={onBack}
              aria-label="닫고 프로필 둘러보기로 돌아가기"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden>
                <line x1="6" y1="6" x2="18" y2="18" />
                <line x1="18" y1="6" x2="6" y2="18" />
              </svg>
            </button>
          </div>
        </div>
      </section>
      </>
    );
  }

  return (
    <>
    {guide}
    <section
      ref={sectionRef}
      className={`tab-body${scrollable ? '' : ' tab-body--vnav'}`}
      {...nav}
    >
      {dragging && (
        <div
          className={`nav-preview nav-preview--bottom nav-preview--fixed${navReady ? ' is-ready' : ''}`}
          style={{ clipPath: `inset(calc(100% - ${revealPx}px) 0 0 0)` }}
          aria-hidden
        >
          <span className="nav-preview__title">둘러보기</span>
          {exploreProfile && (
            <ExplorePeek nickname={exploreProfile.nickname} animal={exploreProfile.animal} photo={exploreProfile.photo} intro={exploreProfile.intro} />
          )}
        </div>
      )}
      {/* nav-content--fill: 화면 높이를 채워 ✕ 닫기를 화면 맨 아래로 내린다 */}
      <div
        className={`nav-content nav-content--fill${snapping ? ' nav-content--snap' : ''}`}
        style={{ transform: `translateY(${offsetY}px)` }}
      >
        {/* 제목 줄: ? 이 화면 사용법 다시 보기 (✕ 닫기는 화면 맨 아래에 있다) */}
        <div className="screen__head">
          <h1 className="screen__title">대화방</h1>
          <div className="screen__head-actions">
            <GuideHelpButton tour="chats-help" className="help-btn help-btn--inline" onClick={() => setShowGuide(true)} />
          </div>
        </div>
        <ul className="room-list" data-tour="chats-list">
          {sorted.map((r, index) => {
            const p = r.partner;
            const last = r.lastMessage;
            // 받은 요청: 보이는 메시지가 하나도 없어도 요청 시각으로 안 읽음을 띄운다
            const requestAt = r.mode === 'persona' && r.role === 'partner' ? (r.realRequestedAt ?? r.createdAt) : 0;
            const unread =
              Boolean(last && last.sender !== 'me' && last.createdAt > getLastRead(r.id)) ||
              (requestAt > 0 && requestAt > getLastRead(r.id));
            return (
              <li
                key={r.id}
                style={{ '--i': Math.min(index, 8) } as CSSProperties}
                ref={(el) => {
                  if (el) rowRefs.current.set(r.id, el);
                  else rowRefs.current.delete(r.id);
                }}
              >
                <button
                  className="room-item"
                  style={{ '--card-tint': avatarTint(p.photo, p.animal) } as CSSProperties}
                  onClick={() => onOpen(r.id)}
                >
                  <StarDust count={8} />
                  <ProfileAvatar animal={p.animal} photo={p.photo} size={48} />
                  <div className="room-item__body">
                    <div className="room-item__top">
                      <strong>{p.nickname}</strong>
                      {unread && <span className="room-item__unread" aria-label="읽지 않은 메시지" />}
                    </div>
                    <p className="room-item__last">
                      {r.mode === 'persona' && r.role === 'partner'
                        ? '실제 대화를 요청했어요. 눌러서 대화를 보고 정해 보세요.'
                        : r.mode === 'persona' && r.realRequestedAt
                          ? `요청 보냄 · ${last?.text ?? ''}`
                          : (last?.text ?? '대화를 시작해 보세요')}
                    </p>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
        {/* ✕ 닫기: 내 카드·빈 대화방 화면과 같은 동그라미 X를 화면 맨 아래 가운데에 둔다
            (목록이 길면 목록 끝 바로 아래).
            누르면 프로필 둘러보기로 돌아간다. 버튼을 누를 때 위·아래 밀기 제스처가 시작되지 않도록 막는다. */}
        <button
          type="button"
          className="round-close round-close--bottom"
          data-tour="chats-close"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onBack}
          aria-label="닫고 프로필 둘러보기로 돌아가기"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden>
            <line x1="6" y1="6" x2="18" y2="18" />
            <line x1="18" y1="6" x2="6" y2="18" />
          </svg>
        </button>
      </div>
    </section>
    </>
  );
}
