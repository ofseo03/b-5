import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { getAnimal } from '../data/animals';
import { avatarTint } from '../data/photos';
import {
  DRAG_SLOP,
  SHEET_EXIT_MS,
  beginGesture,
  freshVelocity,
  haptic,
  isSwipeTriggered,
  prefersReducedMotion,
  rubberBand,
  updateGestureVelocity,
  type GestureTrack,
} from '../lib/motion';
import { SAFETY_TIPS } from '../lib/safety';
import { THEME_EVENT, getAppearance, setThemePref, type Appearance } from '../lib/theme';
import type { AnimalId } from '../types';

const SHEET_DISMISS_THRESHOLD = 88;

/** 프로필 사진 경로(/profiles/M01.webp)를 앱이 배포된 위치 기준으로 바꾼다 (vite base가 './'라서) */
export function photoSrc(photo: string): string {
  return photo.startsWith('/') ? `${import.meta.env.BASE_URL}${photo.slice(1)}` : photo;
}

/**
 * 프로필 아바타. 가입할 때 고른 사람 캐릭터 사진(photo)을 원형으로 잘라 보여 준다.
 * 사진이 없는 이전 가입자는 동물 캐릭터를, 사진을 불러오지 못하면 사진 배경색만 보여 준다.
 */
export function ProfileAvatar({ photo, animal, size = 48 }: { photo?: string | null | undefined; animal?: AnimalId | null; size?: number }) {
  const a = getAnimal(animal);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [photo]);
  if (photo) {
    return (
      <span className="avatar avatar--photo" style={{ width: size, height: size, background: avatarTint(photo, animal) }} role="img" aria-label="프로필 사진">
        {!failed && <img src={photoSrc(photo)} alt="" width={size} height={size} decoding="async" draggable={false} onError={() => setFailed(true)} />}
      </span>
    );
  }
  return (
    <span
      className="avatar"
      style={{ width: size, height: size, fontSize: size * 0.58, background: a.color }}
      role="img"
      aria-label={a.name}
    >
      {a.emoji}
    </span>
  );
}

/** 오프라인 만남 안전 수칙 (CLAUDE.md: 실제 대화 전환 시 표시) */
export function SafetyTipList() {
  return (
    <ul className="safety-list">
      {SAFETY_TIPS.map((t) => (
        <li key={t}>{t}</li>
      ))}
    </ul>
  );
}

export function Notice({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'warn' | 'safe';
  title?: string;
  children: ReactNode;
}) {
  return (
    <div className={`notice notice--${tone}`} role={tone === 'warn' ? 'alert' : 'note'}>
      {title && <strong className="notice__title">{title}</strong>}
      <div>{children}</div>
    </div>
  );
}

export function Sheet({
  open,
  title,
  onClose,
  children,
  centerTitle,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** 시트 제목을 가운데 정렬한다 (기본: 왼쪽) */
  centerTitle?: boolean;
}) {
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [snapping, setSnapping] = useState(false);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef<GestureTrack | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      setDragY(0);
      setDragging(false);
      setSnapping(false);
      gestureRef.current = null;
      return;
    }
    if (!rendered) return;
    if (prefersReducedMotion()) {
      setRendered(false);
      setClosing(false);
      return;
    }
    setSnapping(false);
    setClosing(true);
    const t = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, SHEET_EXIT_MS);
    return () => window.clearTimeout(t);
  }, [open, rendered]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // 터치 환경에서 스크롤 맨 위를 아래로 끌 때 브라우저 새로고침/스크롤 대신 시트 닫기를 우선한다
  useEffect(() => {
    const el = sheetRef.current;
    if (!rendered || !el) return;
    let startX = 0;
    let startY = 0;
    let atTop = false;
    const onTouchStart = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (e.touches.length !== 1 || !touch) return;
      startX = touch.clientX;
      startY = touch.clientY;
      atTop = el.scrollTop <= 0;
    };
    const onTouchMove = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (e.touches.length !== 1 || !touch || !atTop || el.scrollTop > 0) return;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      if (dy > 4 && dy > Math.abs(dx)) {
        e.preventDefault();
      }
    };
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
    };
  }, [rendered]);

  if (!rendered) return null;

  const backdropAlpha = Math.max(0.25, 1 - Math.max(0, dragY) / 360);
  const backdropStyle = closing
    ? ({ '--backdrop-from-opacity': backdropAlpha } as CSSProperties)
    : dragging && dragY > 0
      ? { opacity: backdropAlpha }
      : undefined;

  const sheetStyle = closing
    ? ({ '--sheet-drag-y': `${Math.max(0, dragY)}px` } as CSSProperties)
    : dragY !== 0
      ? { transform: `translateY(${dragY}px)` }
      : undefined;

  return (
    <div
      className={closing ? 'sheet-backdrop is-closing' : 'sheet-backdrop'}
      style={backdropStyle}
      onClick={onClose}
    >
      <div
        ref={sheetRef}
        className={`sheet${dragging ? ' is-dragging' : ''}${snapping ? ' is-snapping' : ''}`}
        style={sheetStyle}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => {
          if (!e.isPrimary || closing || gestureRef.current !== null) return;
          const atTop = (sheetRef.current?.scrollTop ?? 0) <= 0;
          const onHandle = Boolean((e.target as HTMLElement | null)?.closest('.sheet__handle, .sheet__title'));
          if (!atTop && !onHandle) return;
          setSnapping(false);
          gestureRef.current = beginGesture(e);
        }}
        onPointerMove={(e) => {
          const g = gestureRef.current;
          if (!g || g.id !== e.pointerId) return;
          if (e.pointerType === 'mouse' && e.buttons === 0) {
            gestureRef.current = null;
            setDragging(false);
            setDragY(0);
            return;
          }
          const { dx, dy } = updateGestureVelocity(g, e.clientX, e.clientY);
          if (!g.captured) {
            const atTop = (sheetRef.current?.scrollTop ?? 0) <= 0;
            if (atTop && dy > DRAG_SLOP && dy > Math.abs(dx)) {
              try {
                e.currentTarget.setPointerCapture?.(e.pointerId);
                g.captured = true;
                setDragging(true);
              } catch {
                /* ignore */
              }
            }
          }
          if (!g.captured) return;
          const nextY = dy >= 0 ? dy : -rubberBand(-dy, 0, 12);
          const crossed = nextY >= SHEET_DISMISS_THRESHOLD;
          if (crossed && !g.crossedThreshold) {
            g.crossedThreshold = true;
            haptic(8);
          } else if (!crossed) {
            g.crossedThreshold = false;
          }
          setDragY(nextY);
        }}
        onPointerUp={(e) => {
          const g = gestureRef.current;
          if (!g || g.id !== e.pointerId) return;
          const d = e.clientY - g.startY;
          const { vy } = freshVelocity(g);
          const wasCaptured = g.captured;
          gestureRef.current = null;
          setDragging(false);
          if (wasCaptured) {
            suppressClickRef.current = true;
            window.setTimeout(() => {
              suppressClickRef.current = false;
            }, 0);
          }
          if (wasCaptured && d > 0 && isSwipeTriggered(d, vy, SHEET_DISMISS_THRESHOLD)) {
            haptic(10);
            onClose();
          } else if (wasCaptured) {
            setSnapping(true);
            setDragY(0);
          }
        }}
        onPointerCancel={(e) => {
          const g = gestureRef.current;
          if (!g || g.id !== e.pointerId) return;
          const wasCaptured = g.captured;
          gestureRef.current = null;
          setDragging(false);
          if (wasCaptured) {
            setSnapping(true);
            setDragY(0);
          }
        }}
        onClickCapture={(e) => {
          if (suppressClickRef.current) {
            e.stopPropagation();
            e.preventDefault();
          }
        }}
      >
        <div className="sheet__handle" />
        <h2 className={centerTitle ? 'sheet__title sheet__title--center' : 'sheet__title'}>{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** StarDust 좌표 계산 (테스트에서도 재사용 가능하도록 분리) */
export function starDustLayout(count: number) {
  return Array.from({ length: count }, (_, i) => {
    const jitter = (((i * 7 + 3) % 11) / 11 - 0.5) * 0.35;
    return {
      left: 5 + ((i * 0.6180339887 + 0.17) % 1) * 90,
      top: 6 + ((i + 0.5 + jitter) / count) * 88,
      size: 3 + (i % 2),
      delay: (i % 7) * 0.45,
      duration: 2.8 + (i % 5) * 0.6,
    };
  });
}

/** 카드 전체에 흩뿌린 흰 별빛 — 위치는 고정 공식으로 정해 리렌더에도 흔들리지 않는다 */
export function StarDust({ count = 12 }: { count?: number }) {
  const dots = starDustLayout(count);
  return (
    <span className="star-dust" aria-hidden>
      {dots.map((d, i) => (
        <span
          key={i}
          className="star-dust__dot"
          style={{
            left: `${d.left}%`,
            top: `${d.top}%`,
            width: d.size,
            height: d.size,
            animationDelay: `${d.delay}s`,
            animationDuration: `${d.duration}s`,
          }}
        />
      ))}
    </span>
  );
}

/** 둘러보기 미리보기: 상하 스와이프로 둘러보기로 돌아갈 때 점점 드러나는 내용 */
export function ExplorePeek({ nickname, animal, photo, intro }: { nickname: string; animal: AnimalId | null; photo?: string | null | undefined; intro: string }) {
  return (
    <div className="nav-preview__me">
      <ProfileAvatar animal={animal} photo={photo} size={56} />
      <strong className="nav-preview__name">{nickname}</strong>
      <span className="nav-preview__status">{intro}</span>
    </div>
  );
}

/** 테마 그림: 해(라이트) / 달(다크) — 첫 화면 토글과 마이 화면 세그먼트가 같은 그림을 쓴다 */
export function ThemeGlyph({ kind }: { kind: 'sun' | 'moon' }) {
  return kind === 'sun' ? (
    <svg
      className="theme-glyph"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" />
    </svg>
  ) : (
    <svg
      className="theme-glyph"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />
    </svg>
  );
}

/** 첫 화면 테마 선택: 왼쪽 해 / 오른쪽 달, 터치와 수평 드래그를 함께 지원한다. */
export function ThemeToggle() {
  const [appearance, setAppearance] = useState<Appearance>(() => getAppearance());
  const [dragPosition, setDragPosition] = useState<number | null>(null);
  const gesture = useRef<{ id: number; x: number; dragged: boolean } | null>(null);
  const suppressClick = useRef(false);
  const choose = (next: Appearance) => {
    if (getAppearance() !== next) haptic(8);
    setThemePref(next);
    setAppearance(next);
  };
  useEffect(() => {
    const sync = () => setAppearance(getAppearance());
    window.addEventListener(THEME_EVENT, sync);
    return () => window.removeEventListener(THEME_EVENT, sync);
  }, []);
  return (
    <div
      className="theme-toggle"
      role="radiogroup"
      aria-label="화면 모드"
      style={{ '--theme-position': dragPosition ?? (appearance === 'dark' ? 1 : 0) } as CSSProperties}
      data-dragging={dragPosition !== null || undefined}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (!e.isPrimary || e.button !== 0) return;
        suppressClick.current = false;
        gesture.current = { id: e.pointerId, x: e.clientX, dragged: false };
      }}
      onPointerMove={(e) => {
        e.stopPropagation();
        const track = gesture.current;
        if (!track || track.id !== e.pointerId) return;
        if (Math.abs(e.clientX - track.x) < 6 && !track.dragged) return;
        track.dragged = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        const rect = e.currentTarget.getBoundingClientRect();
        setDragPosition(Math.max(0, Math.min(1, (e.clientX - rect.left - 30) / 52)));
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        const track = gesture.current;
        if (!track || track.id !== e.pointerId) return;
        if (track.dragged) {
          const rect = e.currentTarget.getBoundingClientRect();
          choose(e.clientX < rect.left + rect.width / 2 ? 'light' : 'dark');
          suppressClick.current = true;
        }
        gesture.current = null;
        setDragPosition(null);
      }}
      onPointerCancel={(e) => {
        e.stopPropagation();
        gesture.current = null;
        setDragPosition(null);
      }}
      onClickCapture={(e) => {
        if (suppressClick.current) {
          e.stopPropagation();
          suppressClick.current = false;
        }
      }}
      onKeyDown={(e) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        const next = e.key === 'ArrowLeft' || e.key === 'Home' ? 'light' : 'dark';
        choose(next);
        e.currentTarget.querySelector<HTMLButtonElement>(`[data-mode="${next}"]`)?.focus();
      }}
    >
      <span className="theme-toggle__thumb" aria-hidden="true" />
      {(['light', 'dark'] as const).map((mode) => (
        <button
          key={mode}
          type="button"
          role="radio"
          aria-label={mode === 'light' ? '라이트 모드' : '다크 모드'}
          aria-checked={appearance === mode}
          tabIndex={appearance === mode ? 0 : -1}
          data-mode={mode}
          className="theme-toggle__option"
          onClick={() => choose(mode)}
        >
          <ThemeGlyph kind={mode === 'light' ? 'sun' : 'moon'} />
        </button>
      ))}
    </div>
  );
}
