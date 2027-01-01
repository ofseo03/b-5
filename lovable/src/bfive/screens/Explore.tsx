import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ReportBlockSheets } from '../components/ReportBlockSheets';
import { GuideHelpButton, GuideTour } from '../components/GuideTour';
import { EXPLORE_STEPS } from '../components/guideSteps';
import { ProfileAvatar, Notice, Sheet, StarDust } from '../components/ui';
import { avatarTint } from '../data/photos';
import { markGuideSeen, shouldShowGuide } from '../lib/guide';
import {
  CARD_LEAVE_MS,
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
import type { Api, DailyQuota, PublicProfile, Recommendation, RoomView } from '../api';
import type { AnimalId } from '../types';

/** 세로 판정이 되려면 가로보다 이 배수 이상 우세해야 한다 (좌우 스와이프를 좁게 만들지 않기 위해) */
const AXIS_BIAS = 1.5;
/** 세로 의도로 인정하는 최소 이동거리 */
const VERT_DEAD = 24;
/** 뒤에 대기하는 카드에 도는 별빛 궤도 — 별 크기(px), 다양하게 섞는다 */
const DECK_STARS = [10, 7, 13, 6, 9];
const EMPTY_TARGET_ID = '__empty__';

export function Explore({
  queue,
  rooms,
  me,
  onSwipe,
  onDefer,
  onResetPassed,
  hasPassed,
  onSwipeUp,
  onSwipeDown,
  api,
  onBlocked,
  daily,
}: {
  api: Api;
  /** 오늘 남은 프로필 수 (제한이 없으면 null) */
  daily: DailyQuota | null;
  /** 신고·차단한 프로필을 목록에서 빼고 알림을 띄운다 */
  onBlocked: (profileId: string, message: string) => void;
  queue: Recommendation[];
  rooms: RoomView[];
  /** 내 프로필 (상하 스와이프 미리보기용) */
  me: { nickname: string; animal: AnimalId | null; photo?: string | null | undefined } | null;
  onSwipe: (profileId: string, liked: boolean) => Promise<boolean> | boolean | void;
  /** 고민 선택: 하루 횟수를 차감한 뒤 프로필을 맨 뒤로 보낸다 */
  onDefer: (profileId: string) => Promise<boolean>;
  onResetPassed: () => void;
  hasPassed: boolean;
  /** 위로 스와이프 → 내 카드 */
  onSwipeUp: () => void;
  /** 아래로 스와이프 → 대화방 */
  onSwipeDown: () => void;
}) {
  const [safety, setSafety] = useState<null | 'menu' | 'report' | 'block'>(null);
  const top = queue[0];
  const profile = top?.profile;
  const targetId = profile?.id ?? EMPTY_TARGET_ID;

  const [dragOffset, setDragOffset] = useState<{ id: string; x: number; y: number }>({
    id: '',
    x: 0,
    y: 0,
  });
  const [leavingState, setLeavingState] = useState<{
    id: string;
    dir: 'left' | 'right';
    exitY: number;
  } | null>(null);
  const [pendingYes, setPendingYes] = useState<PublicProfile | null>(null);
  const gestureRef = useRef<GestureTrack | null>(null);
  const leaveTimerRef = useRef<number | null>(null);
  const submittingRef = useRef(false);
  /** 'AI 토키와 대화 시작'을 누르고 대화방이 열리기를 기다리는 중 */
  const [starting, setStarting] = useState(false);
  const suppressClickRef = useRef(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  /** 사용법 가이드: 가입 후 처음 들어올 때 자동으로, 이후에는 ? 버튼으로 다시 본다 */
  const [showGuide, setShowGuide] = useState(() => shouldShowGuide('explore'));

  const dx = dragOffset.id === targetId ? dragOffset.x : 0;
  const dy = dragOffset.id === targetId ? dragOffset.y : 0;
  const activeLeave = profile && leavingState?.id === profile.id ? leavingState : null;
  const leaving = activeLeave ? activeLeave.dir : null;
  const dragging = draggingId === targetId;
  const activePendingYes = profile && pendingYes?.id === profile.id ? pendingYes : null;

  const setOffset = (x: number, y: number) => setDragOffset({ id: targetId, x, y });

  const closeGuide = () => {
    markGuideSeen('explore');
    setShowGuide(false);
  };


  const guide = <GuideTour open={showGuide} steps={EXPLORE_STEPS} label="똑똑 사용법 가이드" onClose={closeGuide} />;

  /** ? 버튼: 둘러보기 가이드(연습 카드)를 다시 본다 */
  const helpButton = <GuideHelpButton tour="explore-help" onClick={() => setShowGuide(true)} />;

  useEffect(() => {
    return () => {
      if (leaveTimerRef.current !== null) {
        window.clearTimeout(leaveTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    gestureRef.current = null;
    submittingRef.current = false;
    setLeavingState(null);
    setDragOffset({ id: targetId, x: 0, y: 0 });
    setDraggingId(null);
    setPendingYes(null);
    // 맨 위 카드가 바뀌면 열려 있던 신고·차단 시트를 닫는다 (시트가 새 카드의 사람을 향하지 않게)
    setSafety(null);
  }, [targetId]);

  const cancelPendingYes = () => {
    setPendingYes(null);
    setLeavingState(null);
    setOffset(0, 0);
  };

  const decide = (liked: boolean, throwY = 0) => {
    if (!profile || leaving || submittingRef.current) return;
    haptic(14);
    const id = profile.id;
    const exitY = Math.max(-180, Math.min(180, Math.round(throwY)));
    // 스와이프한 방향·각도 그대로 화면 밖까지 날아간다 — 이후 다음 카드가 앞으로 나온다
    setLeavingState({ id, dir: liked ? 'right' : 'left', exitY });
    const finish = () => {
      leaveTimerRef.current = null;
      if (!liked) {
        // 큐에서 제거될 때까지 카드가 중앙으로 되돌아오지 않도록 leaving 상태를 유지한다
        submittingRef.current = true;
        Promise.resolve(onSwipe(id, false))
          .then((ok) => {
            if (ok === false) {
              setLeavingState((cur) => (cur?.id === id ? null : cur));
              setDragOffset((cur) => (cur.id === id ? { id, x: 0, y: 0 } : cur));
            }
          })
          .finally(() => {
            submittingRef.current = false;
          });
      } else {
        setPendingYes(profile); // 좋아요는 카드를 밖에 둔 채 시트에서 확인
      }
    };
    if (prefersReducedMotion()) {
      finish();
    } else {
      leaveTimerRef.current = window.setTimeout(finish, CARD_LEAVE_MS);
    }
  };

  if (!top || !profile) {
    // 가이드는 두 경우 모두 같은 자리(첫 자식)에 둔다 — 프로필이 늦게 도착해도 진행 중인 가이드가 처음으로 돌아가지 않는다
    return (
      <>
      {guide}
      <section
        className="tab-body tab-body--center tab-body--vnav"
        onPointerDown={(e) => {
          // 안쪽 '다시 보기' 버튼 클릭을 가로채지 않도록 이동 거리가 SLOP을 넘은 뒤에 포인터 고정한다
          if (!e.isPrimary || gestureRef.current !== null) return;
          gestureRef.current = beginGesture(e);
        }}
        onPointerMove={(e) => {
          const g = gestureRef.current;
          if (!g || g.id !== e.pointerId) return;
          if (e.pointerType === 'mouse' && e.buttons === 0) {
            gestureRef.current = null;
            setOffset(0, 0);
            return;
          }
          const { dx: nextDx, dy: nextDy } = updateGestureVelocity(g, e.clientX, e.clientY);
          if (!g.captured && Math.hypot(nextDx, nextDy) > DRAG_SLOP) {
            try {
              e.currentTarget.setPointerCapture?.(e.pointerId);
              g.captured = true;
            } catch {
              /* ignore */
            }
          }
          const vertReady =
            Math.abs(nextDy) > SWIPE_THRESHOLD && Math.abs(nextDy) > Math.abs(nextDx) * AXIS_BIAS;
          if (vertReady && !g.crossedThreshold) {
            g.crossedThreshold = true;
            haptic(10);
          } else if (!vertReady) {
            g.crossedThreshold = false;
          }
          setOffset(nextDx, nextDy);
        }}
        onPointerUp={(e) => {
          const g = gestureRef.current;
          if (!g || g.id !== e.pointerId) return;
          const movedX = e.clientX - g.startX;
          const movedY = e.clientY - g.startY;
          const { vy } = freshVelocity(g);
          const wasDragged = g.dragged;
          gestureRef.current = null;
          setOffset(0, 0);
          if (wasDragged) {
            suppressClickRef.current = true;
            window.setTimeout(() => {
              suppressClickRef.current = false;
            }, 0);
          }
          // 카드가 없어도 탭 이동 스와이프는 그대로 작동한다
          if (Math.abs(movedY) > Math.abs(movedX) * AXIS_BIAS && isSwipeTriggered(movedY, vy)) {
            haptic(12);
            if (movedY < 0) onSwipeUp();
            else onSwipeDown();
          }
        }}
        onPointerCancel={(e) => {
          const g = gestureRef.current;
          if (!g || g.id !== e.pointerId) return;
          gestureRef.current = null;
          setOffset(0, 0);
        }}
        onClickCapture={(e) => {
          if (suppressClickRef.current) {
            e.stopPropagation();
            e.preventDefault();
          }
        }}
      >
        <StarDust count={10} />
        {helpButton}
        <div className="empty">
          {daily && daily.remaining === 0 ? (
            <>
              <h2>오늘의 프로필을 모두 봤어요</h2>
              <p className="muted">
                하루에 {daily.limit}명까지 천천히 만나요. 내일 새 프로필을 보여 드릴게요. 그동안 대화방에서 이야기를
                이어가 보세요.
              </p>
            </>
          ) : (
            <>
              <h2>지금은 더 볼 프로필이 없어요</h2>
              <p className="muted">대화방에서 이야기를 이어가거나, 넘긴 프로필을 다시 볼 수 있어요.</p>
            </>
          )}
          {hasPassed && !(daily && daily.remaining === 0) && (
            <button className="btn btn--primary" onClick={onResetPassed}>
              넘긴 프로필 다시 보기
            </button>
          )}
        </div>
      </section>
      </>
    );
  }

  /** 퇴장 시 화면 밖까지 날아가는 거리 (앱 컬럼보다 넉넉하게) */
  const leavingOffset = leaving === 'left' ? -680 : leaving === 'right' ? 680 : null;
  /** 세로 성분 비중(0=가로, 1=세로). 가로보다 AXIS_BIAS배 이상 커야 세로로 인정되고,
   *  경계에서 휙 끊기지 않게 축을 섞어서 보간한다 */
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  const total = adx + ady;
  const vw =
    ady > VERT_DEAD ? Math.max(0, Math.min(1, (ady - AXIS_BIAS * adx) / (total || 1))) : 0;
  const offsetX = leavingOffset ?? (1 - vw) * dx;
  const offsetY = activeLeave ? activeLeave.exitY : vw * rubberBand(dy, REVEAL_MAX);
  /** 드래그 정도만큼 목적지 화면이 클리핑되어 드러난다 */
  const revealPx = Math.abs(offsetY);
  const showBottomPeek = !leaving && offsetY < -8; // 위로 밀기 → 아래쪽에 내 카드
  const showTopPeek = !leaving && offsetY > 8; // 아래로 밀기 → 위쪽에 대화방
  const vertReady = revealPx >= SWIPE_THRESHOLD;
  const stampDir = revealPx <= 24 ? (offsetX > 16 ? 'yes' : offsetX < -16 ? 'no' : null) : null;
  const stampProgress = stampDir
    ? Math.min(1, Math.max(0, (Math.abs(offsetX) - 16) / (SWIPE_THRESHOLD - 16)))
    : 0;
  const stampReady = stampProgress >= 1;

  // 앞 카드 움직임에 맞춰 뒷카드가 실시간으로 올라오고, 앞 카드 테두리에 방향별 빛이 감돈다
  const dragProgress = leaving ? 1 : Math.min(1, Math.hypot(offsetX, offsetY) / 160);
  const glowSide = leaving === 'right' ? 'yes' : leaving === 'left' ? 'no' : stampDir;
  const glowStrength = leaving ? 1 : stampProgress;
  const navScale = leaving ? 1 : 1 - 0.03 * Math.min(1, revealPx / REVEAL_MAX);
  const animalColor = avatarTint(profile.photo, profile.animal);
  // 방향별 빛: YES는 초록(--yes-rgb), NO는 빨강(--danger-rgb). '실제 대화' 분홍(--real-rgb)과 섞이지 않게 따로 둔다
  const glowRgb = glowSide === 'yes' ? 'var(--yes-rgb)' : 'var(--danger-rgb)';
  const cardShadow =
    (glowSide === 'yes' || glowSide === 'no') && glowStrength > 0
      ? `var(--glass-highlight), var(--glass-shadow), 0 0 ${(24 * glowStrength).toFixed(1)}px rgb(${glowRgb} / ${(0.38 * glowStrength).toFixed(3)}), inset 0 0 0 1.5px rgb(${glowRgb} / ${(0.55 * glowStrength).toFixed(3)})`
      : undefined;

  const sortedRooms = [...rooms].sort(
    (a, b) => (b.lastMessage?.createdAt ?? b.createdAt) - (a.lastMessage?.createdAt ?? a.createdAt),
  );

  return (
    <>
    {guide}
    <section className="tab-body tab-body--deck">
      {/* 사용법 연습 카드와 같은 효과: Yes(오른쪽)면 초록, No(왼쪽)면 빨강으로 미는 쪽 화면 가장자리가 물들고,
          끝까지 밀어 넘기면 한 번 번쩍인다. 카드가 바뀔 때마다(key) 효과를 새로 시작한다 */}
      {(glowSide === 'yes' || glowSide === 'no') && glowStrength > 0 && (
        <span
          key={`edge-${profile.id}-${glowSide}`}
          className={`tour-edge swipe-edge tour-edge--${glowSide === 'yes' ? 'right' : 'left'}${leaving ? ' is-flash' : ''}`}
          style={leaving ? undefined : { opacity: glowStrength * 0.85 }}
          aria-hidden
        />
      )}
      <div className="deck">
        {queue[1] && (
          <div
            className="swipe-card swipe-card--behind"
            style={{
              opacity: 0.55 + 0.45 * dragProgress,
              transform: `translateY(${(10 * (1 - dragProgress)).toFixed(1)}px) scale(${(0.95 + 0.05 * dragProgress).toFixed(3)})`,
              transition: dragging
                ? 'none'
                : 'transform var(--dur-base) var(--ease-spring), opacity var(--dur-base) ease',
            }}
            aria-hidden
          >
            {/* 별처럼 빛나는 점들이 궤도를 따라 계속 공전한다 */}
            <div className="deck-orbit">
              <span className="deck-orbit__ring" />
              {DECK_STARS.map((size, i) => (
                <span
                  key={size}
                  className="deck-orbit__pos"
                  style={{ '--step': i } as CSSProperties}
                >
                  <span
                    className="deck-orbit__star"
                    style={{ width: size, height: size, animationDelay: `${i * 0.5}s` }}
                  />
                </span>
              ))}
            </div>
            <StarDust />
          </div>
        )}

        {/* 위로 스와이프: 아래쪽 빈 공간에 내 카드가 아래부터 점점 드러난다 */}
        {showBottomPeek && (
          <div
            className={`nav-preview nav-preview--bottom${vertReady ? ' is-ready' : ''}`}
            style={{ clipPath: `inset(calc(100% - ${revealPx}px) 0 0 0)` }}
            aria-hidden
          >
            <span className="nav-preview__title">내 카드</span>
            {me && (
              <div className="nav-preview__me">
                <ProfileAvatar animal={me.animal} photo={me.photo} size={56} />
                <strong className="nav-preview__name">{me.nickname}</strong>
              </div>
            )}
          </div>
        )}

        {/* 아래로 스와이프: 위쪽 빈 공간에 대화방 목록이 위부터 줄지어 점점 드러난다 */}
        {showTopPeek && (
          <div
            className={`nav-preview nav-preview--top${vertReady ? ' is-ready' : ''}`}
            style={{ clipPath: `inset(0 0 calc(100% - ${revealPx}px) 0)` }}
            aria-hidden
          >
            <span className="nav-preview__title">대화방</span>
            {sortedRooms.length > 0 ? (
              <ul className="nav-preview__rooms">
                {sortedRooms.slice(0, 5).map((r) => (
                  <li key={r.id}>
                    <ProfileAvatar animal={r.partner.animal} photo={r.partner.photo} size={32} />
                    <strong>{r.partner.nickname}</strong>
                    <span>{r.lastMessage?.text ?? '대화를 시작해 보세요'}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <span className="nav-preview__status">아직 대화방이 없어요</span>
            )}
          </div>
        )}

        <article
          key={profile.id}
          className={`swipe-card swipe-card--enter${dragging ? ' is-dragging' : ''}${leaving ? ' is-leaving' : ''}`}
          style={
            {
              '--card-tint': animalColor,
              transform: `translate(${offsetX}px, ${offsetY}px) rotate(${leaving ? (leaving === 'left' ? -22 : 22) : offsetX / 18}deg) scale(${navScale.toFixed(3)})`,
              opacity: leaving ? 0.72 : 1,
              boxShadow: cardShadow,
            } as CSSProperties
          }
          onPointerDown={(e) => {
            if (!e.isPrimary || leaving || submittingRef.current || gestureRef.current !== null) return;
            const g = beginGesture(e);
            g.captured = true;
            gestureRef.current = g;
            setOffset(0, 0);
            setDraggingId(targetId);
            try {
              e.currentTarget.setPointerCapture?.(e.pointerId);
            } catch {
              /* ignore */
            }
          }}
          onPointerMove={(e) => {
            const g = gestureRef.current;
            if (!g || g.id !== e.pointerId) return;
            if (e.pointerType === 'mouse' && e.buttons === 0) {
              gestureRef.current = null;
              setDraggingId(null);
              setOffset(0, 0);
              return;
            }
            const { dx: nextDx, dy: nextDy } = updateGestureVelocity(g, e.clientX, e.clientY);
            const ax = Math.abs(nextDx);
            const ay = Math.abs(nextDy);
            const nextVw =
              ay > VERT_DEAD ? Math.max(0, Math.min(1, (ay - AXIS_BIAS * ax) / (ax + ay || 1))) : 0;
            const effX = (1 - nextVw) * nextDx;
            const effY = nextVw * rubberBand(nextDy, REVEAL_MAX);
            const crossed = Math.abs(effX) >= SWIPE_THRESHOLD || Math.abs(effY) >= SWIPE_THRESHOLD;
            if (crossed && !g.crossedThreshold) {
              g.crossedThreshold = true;
              haptic(10);
            } else if (!crossed) {
              g.crossedThreshold = false;
            }
            setOffset(nextDx, nextDy);
          }}
          onPointerUp={(e) => {
            const g = gestureRef.current;
            if (!g || g.id !== e.pointerId) return;
            const movedX = e.clientX - g.startX;
            const movedY = e.clientY - g.startY;
            const { vx, vy } = freshVelocity(g);
            gestureRef.current = null;
            setDraggingId(null);
            // 상하 스와이프(내 카드/대화방): 가로보다 우세할 때만
            if (Math.abs(movedY) > Math.abs(movedX) * AXIS_BIAS && isSwipeTriggered(movedY, vy)) {
              const ax = Math.abs(movedX);
              const ay = Math.abs(movedY);
              const vwEnd =
                ay > VERT_DEAD ? Math.max(0, Math.min(1, (ay - AXIS_BIAS * ax) / (ax + ay || 1))) : 0;
              const currentReveal = Math.abs(vwEnd * rubberBand(movedY, REVEAL_MAX));
              setGestureContinuation(currentReveal);
              haptic(12);
              setOffset(0, 0);
              if (movedY < 0) onSwipeUp();
              else onSwipeDown();
              return;
            }
            // 좌우 스와이프(Yes/No): 단순 우세 + 던지기 Y각도 유지
            setDragOffset((cur) => (cur.id === targetId ? { ...cur, y: 0 } : cur));
            if (Math.abs(movedX) > Math.abs(movedY) && isSwipeTriggered(movedX, vx)) {
              decide(movedX > 0, movedY * 1.4);
            } else {
              setOffset(0, 0);
            }
          }}
          onPointerCancel={(e) => {
            const g = gestureRef.current;
            if (!g || g.id !== e.pointerId) return;
            gestureRef.current = null;
            setDraggingId(null);
            setOffset(0, 0);
          }}
          aria-label={`${profile.nickname} 프로필`}
        >
          <StarDust />
          {helpButton}
          {stampDir && (
            <div
              className={`stamp stamp--${stampDir}${stampReady ? ' is-ready' : ''}`}
              style={{
                opacity: stampProgress,
                transform: `rotate(${stampDir === 'yes' ? -12 : 12}deg) scale(${stampReady ? 1.08 : 0.78 + 0.22 * stampProgress})`,
              }}
            >
              {stampDir === 'yes' ? 'YES' : 'NO'}
            </div>
          )}
          <div className="swipe-card__top">
            <ProfileAvatar animal={profile.animal} photo={profile.photo} size={88} />
            <h2 className="swipe-card__name">
              {profile.nickname}
              {profile.age != null && <span className="profile-age">{profile.age}세</span>}
            </h2>
            <p className="swipe-card__intro">{profile.intro}</p>
            {profile.isMock && <p className="test-label">테스트용 가상 프로필</p>}
          </div>
          {/* 신고·차단은 카드에 붙어 있어 카드를 넘기면 함께 넘어간다. 누를 때 카드 드래그가 시작되지 않게 막는다 */}
          <button
            type="button"
            className="link-btn small swipe-card__report"
            data-tour="explore-report"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setSafety('menu')}
          >
            이 프로필 신고·차단
          </button>
        </article>

        {/* 오늘 남은 프로필 수는 카드 위쪽에 떠 있고, 카드를 넘겨도 제자리에 남는다 */}
        {/* 아래로 밀어 대화방 미리보기가 위에서 내려올 때는 같은 자리의 '대화방' 제목과 겹치지 않게 먼저 사라진다 */}
        {daily && (
          <p
            className="deck__daily"
            style={{
              opacity: showTopPeek ? 0 : offsetY > 0 ? 1 - offsetY / 8 : 1,
              transition: dragging ? 'none' : 'opacity var(--dur-base) ease',
            }}
          >
            <span data-tour="explore-daily">
              오늘 남은 프로필 {daily.remaining}/{daily.limit}
            </span>
          </p>
        )}

      </div>

      <Sheet open={safety === 'menu'} title={`${profile.nickname} 님 프로필`} onClose={() => setSafety(null)}>
        <div className="menu-list">
          <button className="menu-item menu-item--danger" onClick={() => setSafety('block')}>
            차단하기
          </button>
          <button className="menu-item menu-item--danger" onClick={() => setSafety('report')}>
            신고하기
          </button>
        </div>
      </Sheet>
      <ReportBlockSheets
        api={api}
        open={safety === 'report' || safety === 'block' ? safety : null}
        profile={profile}
        onClose={() => setSafety(null)}
        onDone={(message) => {
          setSafety(null);
          onBlocked(profile.id, message);
        }}
      />

      <Sheet
        open={activePendingYes !== null}
        title={`${activePendingYes?.nickname ?? ''} 님의 AI 토키와 대화해 볼까요?`}
        onClose={cancelPendingYes}
      >
        {/* 모두 같은 안내: 토키와 대화할지, 바로 '대화하기'를 누를지는 방에 들어가서 본인이 정한다 (그 행동으로 A/B가 나뉜다) */}
        <Notice title="대화 전 안내">
          <ul className="plain-list">
            <li>
              먼저 상대의 <b>AI 토키</b>와 최대 8번 이야기할 수 있어요.
            </li>
            <li>AI 토키는 실제 상대와 다를 수 있어요.</li>
            <li>상대가 써 둔 첫마디로 AI 토키가 먼저 말을 걸어요.</li>
            <li>&lsquo;대화하기&rsquo;로 실제 대화를 요청하기 전까지 이 대화는 상대에게 보이지 않아요.</li>
            <li>내가 쓴 말에서 드러난 내 이야기는 내 토키가 배워요.</li>
            <li>토키와 이야기하지 않고 바로 &lsquo;대화하기&rsquo;를 눌러도 돼요.</li>
            {/* 동의 규칙: 상대가 수락해야만 실제 대화로 넘어간다 */}
            <li>실제 대화는 상대가 요청을 수락해야만 시작돼요.</li>
          </ul>
        </Notice>
        <p className="small muted">‘조금 더 고민할게요’를 선택해도 오늘 남은 프로필 수가 1명 줄어요.</p>
        <div className="bottom-actions bottom-actions--stack">
          <button
            className="btn btn--primary btn--block"
            onClick={async () => {
              const p = activePendingYes;
              if (!p || submittingRef.current) return;
              submittingRef.current = true;
              setStarting(true);
              try {
                const ok = await Promise.resolve(onSwipe(p.id, true));
                setPendingYes(null);
                if (ok === false) {
                  setLeavingState((cur) => (cur?.id === p.id ? null : cur));
                  setDragOffset((cur) => (cur.id === p.id ? { id: p.id, x: 0, y: 0 } : cur));
                }
              } finally {
                submittingRef.current = false;
                setStarting(false);
              }
            }}
            disabled={starting}
            aria-busy={starting}
          >
            {starting ? '대화방을 여는 중…' : 'AI 토키와 대화 시작'}
          </button>
          <button
            className="btn btn--ghost btn--block"
            onClick={async () => {
              const p = activePendingYes;
              if (!p || submittingRef.current) return;
              submittingRef.current = true;
              try {
                await onDefer(p.id);
                cancelPendingYes();
              } finally {
                submittingRef.current = false;
              }
            }}
            disabled={starting}
          >
            조금 더 고민할게요
          </button>
        </div>
      </Sheet>
    </section>
    </>
  );
}
