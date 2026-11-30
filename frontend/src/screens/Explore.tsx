import { useRef, useState } from 'react';
import { AnimalAvatar, Notice, Sheet } from '../components/ui';
import type { PublicProfile, Recommendation, RoomView } from '../api';
import type { AnimalId } from '../types';

const SWIPE_THRESHOLD = 90;
/** 상하 드래그에서 미리보기가 완전히 드러나는 거리 */
const REVEAL_MAX = 200;
/** 세로 판정이 되려면 가로보다 이 배수 이상 우세해야 한다 (좌우 스와이프를 좁게 만들지 않기 위해) */
const AXIS_BIAS = 1.5;
/** 세로 의도로 인정하는 최소 이동거리 */
const VERT_DEAD = 24;

export function Explore({
  queue,
  rooms,
  me,
  onSwipe,
  onResetPassed,
  hasPassed,
  onSwipeUp,
  onSwipeDown,
}: {
  queue: Recommendation[];
  rooms: RoomView[];
  /** 내 프로필 (상하 스와이프 미리보기용) */
  me: { nickname: string; animal: AnimalId; status: string } | null;
  onSwipe: (profileId: string, liked: boolean) => void;
  onResetPassed: () => void;
  hasPassed: boolean;
  /** 위로 스와이프 → 내 카드 */
  onSwipeUp: () => void;
  /** 아래로 스와이프 → 대화방 */
  onSwipeDown: () => void;
}) {
  const [dx, setDx] = useState(0);
  const [dy, setDy] = useState(0);
  const [leaving, setLeaving] = useState<'left' | 'right' | null>(null);
  const [pendingYes, setPendingYes] = useState<PublicProfile | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const top = queue[0];
  const profile = top?.profile;

  const decide = (liked: boolean) => {
    if (!profile || leaving) return;
    setLeaving(liked ? 'right' : 'left');
    window.setTimeout(() => {
      setLeaving(null);
      setDx(0);
      if (liked) setPendingYes(profile);
      else onSwipe(profile.id, false);
    }, 220);
  };

  if (!top || !profile) {
    return (
      <section className="tab-body tab-body--center">
        <div className="empty">
          <div className="empty__emoji">🐾</div>
          <h2>지금은 더 볼 프로필이 없어요</h2>
          <p className="muted">대화방에서 이야기를 이어가거나, 넘긴 프로필을 다시 볼 수 있어요.</p>
          {hasPassed && (
            <button className="btn btn--primary" onClick={onResetPassed}>
              넘긴 프로필 다시 보기
            </button>
          )}
        </div>
      </section>
    );
  }

  const leavingOffset = leaving === 'left' ? -500 : leaving === 'right' ? 500 : null;
  /** 세로 성분 비중(0=가로, 1=세로). 가로보다 AXIS_BIAS배 이상 커야 세로로 인정되고,
   *  경계에서 휙 끊기지 않게 축을 섞어서 보간한다 */
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  const total = adx + ady;
  const vw =
    ady > VERT_DEAD ? Math.max(0, Math.min(1, (ady - AXIS_BIAS * adx) / (total || 1))) : 0;
  const offsetX = leavingOffset ?? (1 - vw) * dx;
  const offsetY = leavingOffset === null ? vw * Math.max(-REVEAL_MAX, Math.min(REVEAL_MAX, dy)) : 0;
  /** 드래그 정도만큼 목적지 화면이 클리핑되어 드러난다 */
  const revealPx = Math.abs(offsetY);
  const showBottomPeek = offsetY < -8; // 위로 밀기 → 아래쪽에 내 카드
  const showTopPeek = offsetY > 8; // 아래로 밀기 → 위쪽에 대화방
  const hint = revealPx <= 24 ? (offsetX > 30 ? 'yes' : offsetX < -30 ? 'no' : null) : null;
  const sortedRooms = [...rooms].sort(
    (a, b) => (b.lastMessage?.createdAt ?? b.createdAt) - (a.lastMessage?.createdAt ?? a.createdAt),
  );

  return (
    <section className="tab-body tab-body--deck">
      <div className="deck">
        {queue[1] && <div className="swipe-card swipe-card--behind" aria-hidden />}

        {/* 위로 스와이프: 아래쪽 빈 공간에 내 카드가 아래부터 점점 드러난다 */}
        {showBottomPeek && (
          <div
            className="nav-preview nav-preview--bottom"
            style={{ clipPath: `inset(calc(100% - ${revealPx}px) 0 0 0)` }}
            aria-hidden
          >
            <span className="nav-preview__title">내 카드</span>
            {me && (
              <div className="nav-preview__me">
                <AnimalAvatar animal={me.animal} size={56} />
                <strong className="nav-preview__name">{me.nickname}</strong>
                {me.status && <span className="nav-preview__status">{me.status}</span>}
              </div>
            )}
          </div>
        )}

        {/* 아래로 스와이프: 위쪽 빈 공간에 대화방 목록이 위부터 줄지어 점점 드러난다 */}
        {showTopPeek && (
          <div
            className="nav-preview nav-preview--top"
            style={{ clipPath: `inset(0 0 calc(100% - ${revealPx}px) 0)` }}
            aria-hidden
          >
            <span className="nav-preview__title">대화방</span>
            {sortedRooms.length > 0 ? (
              <ul className="nav-preview__rooms">
                {sortedRooms.slice(0, 5).map((r) => (
                  <li key={r.id}>
                    <AnimalAvatar animal={r.partner.animal} size={32} />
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
          className={`swipe-card${dragging ? ' is-dragging' : ''}`}
          style={{ transform: `translate(${offsetX}px, ${offsetY}px) rotate(${offsetX / 18}deg)` }}
          onPointerDown={(e) => {
            start.current = { x: e.clientX, y: e.clientY };
            setDx(0);
            setDy(0);
            setDragging(true);
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (start.current === null) return;
            setDx(e.clientX - start.current.x);
            setDy(e.clientY - start.current.y);
          }}
          onPointerUp={() => {
            const movedX = dx;
            const movedY = dy;
            start.current = null;
            setDragging(false);
            // 상하 스와이프(내 카드/대화방): 가로보다 우세할 때만
            if (Math.abs(movedY) > SWIPE_THRESHOLD && Math.abs(movedY) > Math.abs(movedX) * AXIS_BIAS) {
              setDx(0);
              setDy(0);
              if (movedY < 0) onSwipeUp();
              else onSwipeDown();
              return;
            }
            // 좌우 스와이프(Yes/No): 단순 우세
            setDy(0);
            if (movedX > SWIPE_THRESHOLD && Math.abs(movedX) > Math.abs(movedY)) decide(true);
            else if (movedX < -SWIPE_THRESHOLD && Math.abs(movedX) > Math.abs(movedY)) decide(false);
            else setDx(0);
          }}
          onPointerCancel={() => {
            start.current = null;
            setDragging(false);
            setDx(0);
            setDy(0);
          }}
          aria-label={`${profile.nickname} 프로필`}
        >
          {hint && <div className={`stamp stamp--${hint}`}>{hint === 'yes' ? 'YES' : 'NO'}</div>}
          <div className="swipe-card__top">
            <AnimalAvatar animal={profile.animal} size={88} />
            <h2 className="swipe-card__name">{profile.nickname}</h2>
            <p className="swipe-card__intro">{profile.intro}</p>
            {profile.isMock && <p className="test-label">테스트용 가상 프로필</p>}
          </div>
        </article>
      </div>

      <Sheet
        open={pendingYes !== null}
        title={`${pendingYes?.nickname ?? ''} 님의 AI 페르소나와 대화해 볼까요?`}
        onClose={() => setPendingYes(null)}
      >
        <Notice title="대화 전 안내">
          <ul className="plain-list">
            <li>
              먼저 상대의 <b>AI 페르소나</b>와 최대 5번 이야기할 수 있어요.
            </li>
            <li>AI 페르소나는 실제 상대와 다를 수 있어요.</li>
            <li>실제 대화를 시작하기 전까지 이 대화는 나만 볼 수 있어요.</li>
            <li>AI 페르소나는 연애·심리 상담사가 아니에요.</li>
          </ul>
        </Notice>
        <div className="bottom-actions bottom-actions--stack">
          <button
            className="btn btn--primary btn--block"
            onClick={() => {
              const p = pendingYes;
              setPendingYes(null);
              if (p) onSwipe(p.id, true);
            }}
          >
            AI 페르소나와 대화 시작
          </button>
          <button className="btn btn--ghost btn--block" onClick={() => setPendingYes(null)}>
            조금 더 고민할게요
          </button>
        </div>
      </Sheet>
    </section>
  );
}
