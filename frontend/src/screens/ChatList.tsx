import { AnimalAvatar } from '../components/ui';
import type { RoomView } from '../api';

export function ChatList({ rooms, onOpen }: { rooms: RoomView[]; onOpen: (roomId: string) => void }) {
  if (rooms.length === 0) {
    return (
      <section className="tab-body tab-body--center">
        <div className="empty">
          <div className="empty__emoji">💬</div>
          <h2>아직 대화방이 없어요</h2>
          <p className="muted">마음에 드는 프로필에 Like를 누르면 AI 페르소나와 대화를 시작할 수 있어요.</p>
        </div>
      </section>
    );
  }
  const sorted = [...rooms].sort(
    (a, b) => (b.lastMessage?.createdAt ?? b.createdAt) - (a.lastMessage?.createdAt ?? a.createdAt),
  );
  return (
    <section className="tab-body">
      <h1 className="screen__title">대화방</h1>
      <ul className="room-list">
        {sorted.map((r) => {
          const p = r.partner;
          const last = r.lastMessage;
          return (
            <li key={r.id}>
              <button className="room-item" onClick={() => onOpen(r.id)}>
                <AnimalAvatar animal={p.animal} size={48} />
                <div className="room-item__body">
                  <div className="room-item__top">
                    <strong>{p.nickname}</strong>
                    {r.mode === 'real' ? (
                      <span className="pill pill--real">👤 실제 대화</span>
                    ) : r.role === 'partner' ? (
                      <span className="pill pill--real">💌 대화 요청</span>
                    ) : (
                      <span className="pill pill--ai">🤖 AI 페르소나{r.realRequestedAt ? ' · 요청 보냄' : ''}</span>
                    )}
                  </div>
                  <p className="room-item__last">
                    {r.mode === 'persona' && r.role === 'partner'
                      ? '실제 대화를 요청했어요. 눌러서 수락하거나 거절할 수 있어요.'
                      : (last?.text ?? '대화를 시작해 보세요')}
                  </p>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
