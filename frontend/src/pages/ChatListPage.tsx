// 대화 목록: 실제 대화 중인 방과 AI 페르소나와 대화 중인 방을 나눠 보여 준다.
// 공개 규칙: 상대(페르소나 주인)에게는 실제 대화가 시작된 방만 보인다 (백엔드 listRooms가 거른다).
import { useCallback, useRef } from "react";
import { AnimalAvatar } from "../components/AnimalAvatar";
import { PageHeader } from "../components/PageHeader";
import { Badge, EmptyState, ErrorState, Loading } from "../components/ui/Display";
import { api } from "../lib/api";
import { ellipsis, formatListTime } from "../lib/format";
import { useAsync } from "../lib/hooks";
import { useRealtime } from "../lib/realtime";
import { Link } from "../lib/router";
import type { RoomSummary } from "../lib/types";

function roomTitle(room: RoomSummary): string {
  if (room.role === "owner" && room.status === "persona") return `${room.partner.nickname}님의 AI 페르소나`;
  return room.partner.nickname;
}

/** 마지막 메시지 미리보기. 페르소나가 한 말은 🤖로 구분한다 */
function preview(room: RoomSummary): string {
  const m = room.last_message;
  if (!m) return "";
  const prefix = m.author === "me" ? "나: " : m.author === "partner_persona" || m.author === "my_persona" ? "🤖 " : "";
  return prefix + ellipsis(m.content.replace(/\s+/g, " "), 36);
}

const SECTIONS: { key: string; title: string; filter: (r: RoomSummary) => boolean }[] = [
  { key: "active", title: "대화 중", filter: (r) => r.status === "active" },
  { key: "persona", title: "AI 페르소나와 대화", filter: (r) => r.status === "persona" },
];

function RoomRow({ room }: { room: RoomSummary }) {
  const isPersona = room.status === "persona";
  const turnsLeft = Math.max(0, room.persona_turn_limit - room.persona_turns_used);
  return (
    <Link to={`/chats/${room.id}`} className="list__item">
      <AnimalAvatar animal={room.partner.animal} size="md" />
      <div className="grow">
        <div className="row" style={{ gap: 6 }}>
          <span className="list__title">{roomTitle(room)}</span>
          {isPersona ? <Badge tone="persona">AI</Badge> : null}
        </div>
        <p className="list__sub">{isPersona ? `남은 대화 ${turnsLeft}/${room.persona_turn_limit} · ${preview(room)}` : preview(room)}</p>
      </div>
      <div className="room-item__meta">
        <span className="xsmall subtle">{room.last_message ? formatListTime(room.last_message.created_at) : ""}</span>
      </div>
    </Link>
  );
}

export function ChatListPage() {
  const { data, error, loading, reload } = useAsync(() => api.rooms(), []);
  const timer = useRef<number | undefined>(undefined);
  /** 이벤트가 몰려 와도 0.25초에 한 번만 다시 불러온다 */
  const refresh = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void reload(), 250);
  }, [reload]);
  useRealtime("message", refresh);
  useRealtime("room", refresh);
  useRealtime("ready", refresh);

  const rooms = data?.rooms ?? [];
  return (
    <main className="page page--with-nav">
      <PageHeader title="대화" />
      <div className="page__body">
        {loading && !data ? (
          <Loading />
        ) : error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : rooms.length === 0 ? (
          <EmptyState
            icon="💬"
            title="아직 대화가 없어요"
            action={
              <Link to="/discover" className="btn btn--primary btn--sm">
                탐색하러 가기
              </Link>
            }
          >
            탐색에서 마음에 드는 프로필을 고르면 그 사람의 AI 페르소나와 먼저 대화할 수 있어요.
          </EmptyState>
        ) : (
          SECTIONS.map((section) => {
            const items = rooms.filter(section.filter);
            if (!items.length) return null;
            return (
              <section key={section.key} className="stack" style={{ gap: 8 }}>
                <h2 className="section-title">
                  {section.title} {items.length}
                </h2>
                <div className="list">
                  {items.map((room) => (
                    <RoomRow key={room.id} room={room} />
                  ))}
                </div>
              </section>
            );
          })
        )}
      </div>
    </main>
  );
}
