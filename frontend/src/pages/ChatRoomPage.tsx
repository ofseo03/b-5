// 대화방: 상대 AI 페르소나와 모의 대화(최대 5회) → '대화하기'로 같은 방에서 실제 대화.
// 공개 규칙은 백엔드가 적용한다. 화면은 받은 메시지만 보여 준다 (실제 대화 전 페르소나 대화는 나만, 전환 후 양쪽 모두).
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimalAvatar } from "../components/AnimalAvatar";
import { Button, IconButton } from "../components/ui/Button";
import { Badge, ErrorState, Loading, Notice } from "../components/ui/Display";
import { Sheet } from "../components/ui/Sheet";
import { SAFETY_TIPS } from "../config/copy";
import { useToast } from "../context/ToastContext";
import { api, ApiError, errorMessage, toMessage } from "../lib/api";
import { STATUS_LABEL } from "../lib/format";
import { useRealtime } from "../lib/realtime";
import { Link, useRouter } from "../lib/router";
import type { Message, RoomDetail } from "../lib/types";
import { MessageList } from "./chat/MessageList";
import { LeaveSheet, MESSAGE_MAX, SwitchSheet } from "./chat/RoomSheets";

type SheetName = "menu" | "switch" | "leave";

/** 새로 받은 메시지를 합친다. 같은 id는 한 번만, 순서는 보낸 시각 순 */
function mergeMessages(prev: Message[], incoming: Message[]): Message[] {
  if (!incoming.length) return prev;
  const map = new Map(prev.map((m) => [m.id, m]));
  for (const m of incoming) map.set(m.id, m);
  return [...map.values()].sort((a, b) => a.created_at.localeCompare(b.created_at));
}

const safetyKey = (roomId: string) => `bfive:safety-dismissed:${roomId}`;
function readFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}
function writeFlag(key: string): void {
  try {
    window.localStorage.setItem(key, "1");
  } catch {
    /* 저장소를 못 써도 기능에는 문제없음 (다음에 안전 수칙이 다시 보일 뿐) */
  }
}

export function ChatRoomPage({ roomId }: { roomId: string }) {
  const toast = useToast();
  const { navigate, back } = useRouter();
  const [room, setRoom] = useState<RoomDetail | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const [safetyDismissed, setSafetyDismissed] = useState(() => readFlag(safetyKey(roomId)));
  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  // 실시간 메시지를 화면용으로 바꿀 때 내 역할이 필요하다 (페르소나 메시지의 주인 구분)
  const roleRef = useRef(room?.role);
  roleRef.current = room?.role;

  /** 방 정보와 메시지 전체를 다시 불러온다 */
  const load = useCallback(async () => {
    try {
      const res = await api.room(roomId);
      setRoom(res.room);
      setMessages((prev) => mergeMessages(prev, res.messages));
      setError(null);
    } catch (err) {
      // 없는 방(공개 전 상대 시점 포함)이거나 이미 나간 방이면 목록으로 돌아간다
      if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
        toast.show(err.message, "error");
        navigate("/chats", { replace: true });
      } else setError(errorMessage(err));
    }
  }, [roomId, navigate, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  // 실시간: 이 방의 새 메시지는 바로 붙이고, 방 상태가 바뀌면(실제 대화 전환) 전체를 다시 불러온다
  useRealtime("message", (data) => {
    if (data.room_id !== roomId || !roleRef.current) return;
    setMessages((prev) => mergeMessages(prev, [toMessage(data.message, roleRef.current!)]));
  });
  useRealtime("room", (data) => {
    if (data.room_id === roomId) void load();
  });
  useRealtime("ready", (data) => {
    if (data.reconnected) void load();
  });

  // 스크롤: 맨 아래에 있을 때만 새 메시지를 따라간다
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, pending, sending]);
  const onScroll = () => {
    const el = scroller.current;
    if (el) stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  if (error) return <ErrorState message={error} onRetry={() => void load()} />;
  if (!room) return <Loading />;

  const isOwner = room.role === "owner";
  const name = room.partner.nickname;
  const personaPhase = room.status === "persona";
  const turnsLeft = Math.max(0, room.persona_turn_limit - room.persona_turns_used);
  const title = isOwner && personaPhase ? `${name}님의 AI 페르소나` : name;
  const subtitle = personaPhase ? `AI 페르소나 · 남은 대화 ${turnsLeft}/${room.persona_turn_limit}` : STATUS_LABEL[room.status];

  const send = async () => {
    const content = text.trim();
    if (!content || sending) return;
    setSending(true);
    setText("");
    stickToBottom.current = true;
    if (personaPhase) setPending(content);
    try {
      const res = await api.send(roomId, content);
      setMessages((prev) => mergeMessages(prev, res.messages));
      setRoom(res.room);
    } catch (err) {
      setText(content);
      toast.show(errorMessage(err), "error");
    } finally {
      setPending(null);
      setSending(false);
    }
  };

  /** 대화하기: 같은 방을 실제 대화로 바꾸고, 첫 메시지가 있으면 이어서 보낸다 */
  const switchToReal = async (firstMessage: string) => {
    try {
      const res = await api.switchToReal(roomId);
      setRoom(res.room);
      setMessages((prev) => mergeMessages(prev, res.messages));
      setSheet(null);
      stickToBottom.current = true;
      toast.show(`지금부터 실제 ${name}님과의 대화예요.`, "success");
      if (firstMessage) {
        const sent = await api.send(roomId, firstMessage);
        setMessages((prev) => mergeMessages(prev, sent.messages));
        setRoom(sent.room);
      }
    } catch (err) {
      toast.show(errorMessage(err), "error");
    }
  };

  const leave = async () => {
    try {
      await api.leave(roomId);
      navigate("/chats", { replace: true });
    } catch (err) {
      toast.show(errorMessage(err), "error");
    }
  };

  const showSafety = room.status === "active" && !safetyDismissed;
  // 입력창 안내는 한 줄로 짧게 (자세한 이유는 위쪽 안내·시스템 메시지에 있음)
  const placeholder = room.can_send
    ? personaPhase
      ? `AI 페르소나에게 말 걸기 (남은 ${turnsLeft}회)`
      : "메시지를 입력하세요"
    : personaPhase
      ? isOwner
        ? "대화 횟수를 모두 썼어요. '대화하기'로 이어 가 보세요"
        : "실제 대화가 시작되면 보낼 수 있어요"
      : "보낼 수 없어요";

  // 실제 대화로 바뀐 안내(transition) 바로 아래에 한 번 보여 주는 오프라인 안전 수칙 카드
  const safetyCard = (
    <div className="card card--warning inline-card stack" style={{ gap: 8 }}>
      <p className="card__title" style={{ margin: 0 }}>
        🛡️ 만나기 전에 꼭 확인해요
      </p>
      <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
        {SAFETY_TIPS.slice(0, 3).map((tip) => (
          <li key={tip.title}>{tip.title}</li>
        ))}
      </ul>
      <div className="row">
        <Link to="/safety" className="btn btn--ghost btn--sm grow">
          안전 수칙 전체 보기
        </Link>
        <Button
          size="sm"
          variant="text"
          onClick={() => {
            writeFlag(safetyKey(roomId));
            setSafetyDismissed(true);
          }}
        >
          확인했어요
        </Button>
      </div>
    </div>
  );

  return (
    <main className="chat">
      <header className="page-header">
        <IconButton label="뒤로" onClick={() => back("/chats")}>
          ←
        </IconButton>
        <AnimalAvatar animal={room.partner.animal} size="sm" />
        <div className="grow">
          <div className="row" style={{ gap: 6 }}>
            <h1 className="page-header__title" style={{ flex: "0 1 auto", paddingLeft: 0 }}>
              {title}
            </h1>
            {/* 페르소나 대화 중에는 'AI 페르소나' 배지를 화면 위쪽에 고정해 둔다 */}
            {personaPhase ? <Badge tone="persona">AI 페르소나</Badge> : null}
          </div>
          <p className="xsmall muted">{subtitle}</p>
        </div>
        <IconButton label="메뉴" onClick={() => setSheet("menu")}>
          ⋯
        </IconButton>
      </header>

      {personaPhase && isOwner ? (
        <div className="chat__banner">
          <Notice tone="persona" icon="🤖">
            지금은 <strong>AI 페르소나</strong>와 대화 중이에요. AI 페르소나는 실제 {name}님과 다를 수 있고, 연애·심리 상담사가 아니에요. 실제 {name}님은 아직 이 대화를 볼 수 없어요.
          </Notice>
        </div>
      ) : null}

      <div className="chat__messages" ref={scroller} onScroll={onScroll}>
        <MessageList
          messages={messages}
          partnerAnimal={room.partner.animal}
          pending={pending}
          personaTyping={sending && personaPhase}
          renderAfter={(m) => (m.kind === "transition" && showSafety ? safetyCard : null)}
        />
      </div>

      {/* '대화하기'는 페르소나 대화 중 항상 누를 수 있다 (횟수를 다 써도) */}
      {room.can_switch ? (
        <div className="chat__cta">
          <Button variant="primary" size="sm" className="grow" onClick={() => setSheet("switch")}>
            💬 대화하기
          </Button>
        </div>
      ) : null}

      <form
        className="chat__composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          className="chat__input"
          rows={1}
          value={text}
          maxLength={MESSAGE_MAX}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // 한글 조합 중 Enter는 무시한다 (글자가 두 번 들어가는 것 방지)
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={placeholder}
          disabled={!room.can_send || sending}
          aria-label="메시지"
        />
        <button type="submit" className="chat__send" aria-label="보내기" disabled={!room.can_send || sending || !text.trim()}>
          ➤
        </button>
      </form>

      <Sheet open={sheet === "menu"} onClose={() => setSheet(null)} title={name}>
        <div className="menu-list">
          <Link to="/safety" className="menu-list__item">
            🛡️ 안전 수칙
          </Link>
          <button type="button" className="menu-list__item menu-list__item--danger" onClick={() => setSheet("leave")}>
            🚪 {personaPhase ? "페르소나 대화 끝내기" : "대화방 나가기"}
          </button>
        </div>
      </Sheet>
      <SwitchSheet open={sheet === "switch"} room={room} onClose={() => setSheet(null)} onSubmit={switchToReal} />
      <LeaveSheet open={sheet === "leave"} room={room} onClose={() => setSheet(null)} onLeave={leave} />
    </main>
  );
}
