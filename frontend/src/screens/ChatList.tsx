import { useRef, useState } from 'react';
import { AnimalAvatar, ExplorePeek, StarDust } from '../components/ui';
import type { PublicProfile, RoomView } from '../api';

const NAV_THRESHOLD = 90;
const REVEAL_MAX = 200;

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
  const startY = useRef<number | null>(null);
  const [dy, setDy] = useState(0);

  /** 위로 스와이프: 화면이 위로 밀리며 아래쪽에서 둘러보기가 점점 드러난다 */
  const nav = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      startY.current = e.clientY;
      setDy(0);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      if (startY.current !== null) setDy(e.clientY - startY.current);
    },
    onPointerUp: () => {
      if (startY.current === null) return;
      const d = dy;
      startY.current = null;
      setDy(0);
      // 목록이 스크롤 중이면 브라우저가 제스처를 가져간다 (pointercancel). 여기까지 온 경우에만 판정
      if (d < -NAV_THRESHOLD && window.scrollY <= 0) onBack();
    },
    onPointerCancel: () => {
      startY.current = null;
      setDy(0);
    },
  };

  const up = Math.min(-dy, REVEAL_MAX);
  const revealPx = dy < -24 ? Math.max(0, up) : 0;
  const offsetY = -revealPx;
  const dragging = revealPx > 0;

  if (rooms.length === 0) {
    return (
      <section className="tab-body tab-body--center" {...nav}>
        {dragging && (
          <div
            className="nav-preview nav-preview--bottom nav-preview--fixed"
            style={{ clipPath: `inset(calc(100% - ${revealPx}px) 0 0 0)` }}
            aria-hidden
          >
            <span className="nav-preview__title">둘러보기</span>
            {exploreProfile && (
              <ExplorePeek nickname={exploreProfile.nickname} animal={exploreProfile.animal} intro={exploreProfile.intro} />
            )}
          </div>
        )}
        <div className="nav-content" style={{ transform: `translateY(${offsetY}px)` }}>
          <div className="empty">
            <div className="empty__emoji">💬</div>
            <h2>아직 대화방이 없어요</h2>
            <p className="muted">마음에 드는 프로필에 Yes를 누르면 AI 페르소나와 대화를 시작할 수 있어요.</p>
            <button className="btn btn--ghost" onClick={onBack}>
              ← 둘러보기
            </button>
          </div>
        </div>
      </section>
    );
  }
  const sorted = [...rooms].sort(
    (a, b) => (b.lastMessage?.createdAt ?? b.createdAt) - (a.lastMessage?.createdAt ?? a.createdAt),
  );
  return (
    <section className="tab-body" {...nav}>
      {dragging && (
        <div
          className="nav-preview nav-preview--bottom nav-preview--fixed"
          style={{ clipPath: `inset(calc(100% - ${revealPx}px) 0 0 0)` }}
          aria-hidden
        >
          <span className="nav-preview__title">둘러보기</span>
          {exploreProfile && (
            <ExplorePeek nickname={exploreProfile.nickname} animal={exploreProfile.animal} intro={exploreProfile.intro} />
          )}
        </div>
      )}
      <div className="nav-content" style={{ transform: `translateY(${offsetY}px)` }}>
        <h1 className="screen__title">대화방</h1>
        <ul className="room-list">
          {sorted.map((r) => {
            const p = r.partner;
            const last = r.lastMessage;
            return (
              <li key={r.id}>
                <button className="room-item" onClick={() => onOpen(r.id)}>
                  <StarDust count={8} />
                  <AnimalAvatar animal={p.animal} size={48} />
                  <div className="room-item__body">
                    <div className="room-item__top">
                      <strong>{p.nickname}</strong>
                    </div>
                    <p className="room-item__last">{last?.text ?? '대화를 시작해 보세요'}</p>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
