import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { AnimalAvatar, ExplorePeek, Sheet, StarDust } from '../components/ui';
import { getAnimal } from '../data/animals';
import {
  DRAG_SLOP,
  REVEAL_MAX,
  SWIPE_THRESHOLD,
  beginGesture,
  freshVelocity,
  haptic,
  isSwipeTriggered,
  rubberBand,
  setGestureContinuation,
  updateGestureVelocity,
  type GestureTrack,
} from '../lib/motion';
import { THEME_EVENT, THEME_PREFS, getThemePref, setThemePref, type ThemePref } from '../lib/theme';
import type { PublicProfile } from '../api';
import type { AnimalId } from '../types';

const STATUS_MAX = 60;

export function MyPage({
  nickname,
  animal,
  status,
  exploreProfile,
  onSetStatus,
  onBack,
  onRetakeQuestions,
  onReset,
}: {
  nickname: string;
  animal: AnimalId;
  status: string;
  /** 둘러보기 미리보기용 현재 프로필 */
  exploreProfile: PublicProfile | null;
  onSetStatus: (text: string) => Promise<void>;
  /** 아래로 스와이프하면 둘러보기로 돌아간다 */
  onBack: () => void;
  onRetakeQuestions: () => void;
  onReset: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [themePref, setThemePrefState] = useState<ThemePref>(() => getThemePref());
  useEffect(() => {
    const sync = () => setThemePrefState(getThemePref());
    window.addEventListener(THEME_EVENT, sync);
    return () => window.removeEventListener(THEME_EVENT, sync);
  }, []);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [statusError, setStatusError] = useState<string | null>(null);
  const [dy, setDy] = useState(0);
  const [snapping, setSnapping] = useState(false);
  const gestureRef = useRef<GestureTrack | null>(null);
  const suppressClickRef = useRef(false);

  const startEdit = () => {
    setDraft(status);
    setEditing(true);
    setStatusError(null);
  };

  const saveStatus = async () => {
    const text = draft.trim();
    try {
      await onSetStatus(text);
      setEditing(false);
      setStatusError(null);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : '저장하지 못했어요.');
    }
  };

  /** 아래로 드래그: 화면이 아래로 밀리며 위쪽에서 둘러보기가 점점 드러난다 */
  const revealPx = dy > 24 ? rubberBand(dy, REVEAL_MAX) : 0;
  const offsetY = revealPx;
  const dragging = revealPx > 0;
  const navReady = dy >= SWIPE_THRESHOLD;

  return (
    <section
      className="tab-body tab-body--center tab-body--vnav"
      onPointerDown={(e) => {
        if (!e.isPrimary || editing || gestureRef.current !== null) return;
        setSnapping(false);
        gestureRef.current = beginGesture(e);
        setDy(0);
      }}
      onPointerMove={(e) => {
        const g = gestureRef.current;
        if (!g || g.id !== e.pointerId) return;
        if (e.pointerType === 'mouse' && e.buttons === 0) {
          gestureRef.current = null;
          setDy(0);
          return;
        }
        const { dx, dy: nextDy } = updateGestureVelocity(g, e.clientX, e.clientY);
        if (!g.captured && Math.hypot(dx, nextDy) > DRAG_SLOP) {
          try {
            e.currentTarget.setPointerCapture?.(e.pointerId);
            g.captured = true;
          } catch {
            /* ignore */
          }
        }
        const crossed = !editing && nextDy >= SWIPE_THRESHOLD;
        if (crossed && !g.crossedThreshold) {
          g.crossedThreshold = true;
          haptic(10);
        } else if (!crossed) {
          g.crossedThreshold = false;
        }
        setDy(nextDy);
      }}
      onPointerUp={(e) => {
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
        if (editing) return;
        if (d > 0 && isSwipeTriggered(d, vy)) {
          const currentReveal = d > 24 ? rubberBand(d, REVEAL_MAX) : 0;
          setGestureContinuation(currentReveal);
          haptic(12);
          onBack();
        } else if (d > 24) {
          setSnapping(true);
        }
      }}
      onPointerCancel={(e) => {
        const g = gestureRef.current;
        if (!g || g.id !== e.pointerId) return;
        gestureRef.current = null;
        setDy(0);
      }}
      onClickCapture={(e) => {
        if (suppressClickRef.current) {
          e.stopPropagation();
          e.preventDefault();
        }
      }}
    >
      {dragging && (
        <div
          className={`nav-preview nav-preview--top nav-preview--fixed${navReady ? ' is-ready' : ''}`}
          style={{ clipPath: `inset(0 0 calc(100% - ${revealPx}px) 0)` }}
          aria-hidden
        >
          <span className="nav-preview__title">둘러보기</span>
          {exploreProfile && (
            <ExplorePeek
              nickname={exploreProfile.nickname}
              animal={exploreProfile.animal}
              intro={exploreProfile.intro}
            />
          )}
        </div>
      )}
      <div
        className={`nav-content${snapping ? ' nav-content--snap' : ''}`}
        style={{ transform: `translateY(${offsetY}px)` }}
      >
        <div
          className="my-profile"
          style={{ '--card-tint': getAnimal(animal).color } as CSSProperties}
        >
          <StarDust />
          <AnimalAvatar animal={animal} size={96} />
          <h2 className="my-profile__name">{nickname}</h2>

          {editing ? (
            <div className="my-profile__edit">
              <input
                className="input"
                value={draft}
                maxLength={STATUS_MAX}
                placeholder="상태 메시지"
                autoFocus
                aria-label="상태 메시지 입력"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void saveStatus();
                  if (e.key === 'Escape') setEditing(false);
                }}
              />
              <div className="my-profile__edit-actions">
                <button className="btn btn--primary btn--sm" onClick={() => void saveStatus()}>
                  저장
                </button>
                <button className="btn btn--ghost btn--sm" onClick={() => setEditing(false)}>
                  취소
                </button>
              </div>
            </div>
          ) : (
            <button
              className={`my-profile__status${status ? '' : ' is-empty'}`}
              onClick={startEdit}
              aria-label="상태 메시지 편집"
            >
              {status || '상태 메시지 추가'}
            </button>
          )}
          {statusError && <p className="field__help field__help--error">{statusError}</p>}
        </div>

        <div className="theme-picker">
          <span className="theme-picker__label" id="theme-picker-label">
            화면 테마
          </span>
          <div className="seg" role="radiogroup" aria-labelledby="theme-picker-label">
            {THEME_PREFS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={themePref === t.id}
                className={`seg__opt${themePref === t.id ? ' is-on' : ''}`}
                onClick={() => {
                  haptic(6);
                  setThemePref(t.id);
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="bottom-actions bottom-actions--stack">
          <button className="btn btn--ghost btn--block" onClick={onRetakeQuestions}>
            질문 다시 답하고 페르소나 새로 만들기
          </button>
          <button className="btn btn--danger-ghost btn--block" onClick={() => setConfirm(true)}>
            모든 데이터 지우고 처음부터
          </button>
          <button type="button" className="round-close" onClick={onBack} aria-label="닫고 프로필 둘러보기로 돌아가기">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden>
              <line x1="6" y1="6" x2="18" y2="18" />
              <line x1="18" y1="6" x2="6" y2="18" />
            </svg>
          </button>
        </div>
      </div>

      <Sheet open={confirm} title="모든 데이터를 지울까요?" onClose={() => setConfirm(false)}>
        <p>닉네임, 페르소나 카드, 스와이프 기록, 모든 대화방이 삭제돼요.</p>
        <div className="bottom-actions bottom-actions--stack">
          <button className="btn btn--danger btn--block" onClick={onReset}>
            모두 지우기
          </button>
          <button className="btn btn--ghost btn--block" onClick={() => setConfirm(false)}>
            취소
          </button>
        </div>
      </Sheet>
    </section>
  );
}
