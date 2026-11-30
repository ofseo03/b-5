import { getMockProfile } from '../data/mockProfiles';
import { AnimalAvatar } from '../components/ui';
import type { ChatRoom } from '../types';

export function ChatList({ rooms, onOpen }: { rooms: ChatRoom[]; onOpen: (roomId: string) => void }) {
  if (rooms.length === 0) {
    return (
      <section className="tab-body tab-body--center">
        <div className="empty">
          <div className="empty__emoji">💬</div>
          <h2>아직 대화방이 없어요</h2>
          <p className="muted">마음에 드는 프로필에 Yes를 누르면 AI 페르소나와 대화를 시작할 수 있어요.</p>
        </div>
      </section>
    );
  }
  const sorted = [...rooms].sort(
    (a, b) => (b.messages.at(-1)?.createdAt ?? b.createdAt) - (a.messages.at(-1)?.createdAt ?? a.createdAt),
  );
  return (
    <section className="tab-body">
      <h1 className="screen__title">대화방</h1>
      <ul className="room-list">
        {sorted.map((r) => {
          const p = getMockProfile(r.partnerId);
          if (!p) return null;
          const last = [...r.messages].reverse().find((m) => m.sender !== 'system');
          return (
            <li key={r.id}>
              <button className="room-item" onClick={() => onOpen(r.id)}>
                <AnimalAvatar animal={p.animal} size={48} />
                <div className="room-item__body">
                  <div className="room-item__top">
                    <strong>{p.nickname}</strong>
                    {r.mode === 'persona' ? (
                      <span className="pill pill--ai">🤖 AI 페르소나</span>
                    ) : (
                      <span className="pill pill--real">👤 실제 대화</span>
                    )}
                  </div>
                  <p className="room-item__last">{last?.text ?? '대화를 시작해 보세요'}</p>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
