import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, type Api, type RoomView } from '../api';
import { ReportBlockSheets } from '../components/ReportBlockSheets';
import { AnimalAvatar, Notice, SafetyTipList, Sheet } from '../components/ui';
import { haptic, prefersReducedMotion } from '../lib/motion';
import { markRoomRead } from '../lib/unread';
import type { ChatMessage } from '../types';

const MSG_MAX = 300;

function merge(list: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const seen = new Set(list.map((m) => m.id));
  const added = incoming.filter((m) => !seen.has(m.id));
  return added.length ? [...list, ...added] : list;
}

export function ChatRoomScreen({
  api,
  roomId,
  myNickname,
  onBack,
  onLeave,
  onClosed,
}: {
  api: Api;
  roomId: string;
  myNickname: string;
  onBack: () => void;
  onLeave: () => void;
  /** 요청 거절·신고·차단으로 방이 닫힌 뒤 (알림 문구와 함께) */
  onClosed: (message: string) => void;
}) {
  const [room, setRoom] = useState<RoomView | null>(null);
  const [all, setAll] = useState<ChatMessage[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const [awaiting, setAwaiting] = useState<null | 'persona' | 'partner'>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<
    null | 'switch' | 'leave' | 'menu' | 'pii' | 'requested' | 'decline' | 'report' | 'block'
  >(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [roleToast, setRoleToast] = useState(false);
  const [unreadBelow, setUnreadBelow] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);
  const isNearBottomRef = useRef(true);
  const forceScrollRef = useRef(true);

  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  const reload = useCallback(async () => {
    try {
      const r = await api.getRoom(roomId);
      setRoom(r.room);
      setAll(r.messages);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '대화방을 불러오지 못했어요.');
    }
  }, [api, roomId]);

  useEffect(() => {
    void reload();
    const off = api.subscribe((e) => {
      if (e.roomId !== roomId) return;
      if (e.type === 'room') return void reload();
      setAll((list) => merge(list, [e.message]));
      if (!isNearBottomRef.current && e.message.sender !== 'me') {
        setUnreadBelow((n) => n + 1);
      }
      if (e.message.sender === 'persona') {
        setAwaiting(null);
      }
      if (e.message.sender === 'partner') setAwaiting(null);
    });
    const t = timers.current;
    return () => {
      off();
      t.forEach((id) => window.clearTimeout(id));
    };
  }, [api, roomId, reload]);

  useEffect(() => {
    isNearBottomRef.current = true;
    forceScrollRef.current = true;
    setUnreadBelow(0);
  }, [roomId]);

  useEffect(() => {
    if (!room) return;
    const latestTs = all[all.length - 1]?.createdAt ?? 0;
    markRoomRead(roomId, Math.max(Date.now(), latestTs));
  }, [roomId, room, all]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (forceScrollRef.current || isNearBottomRef.current) {
      forceScrollRef.current = false;
      el.scrollTo({
        top: el.scrollHeight,
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    }
  }, [all.length, pending, awaiting]);

  // 첫 마디 추천: 방이 열릴 때와 실제 대화로 넘어갈 때 한 번씩 받아 둔다
  const roomKey = room ? `${room.id}:${room.mode}` : null;
  useEffect(() => {
    if (!roomKey) return;
    let alive = true;
    api
      .icebreakers(roomKey.split(':')[0])
      .then((items) => alive && setSuggestions(items))
      .catch(() => alive && setSuggestions([]));
    return () => {
      alive = false;
    };
  }, [api, roomKey]);

  if (loadError) {
    return (
      <main className="screen screen--center">
        <Notice tone="warn">{loadError}</Notice>
        <button className="btn btn--primary btn--block" onClick={onBack}>
          대화방 목록으로
        </button>
      </main>
    );
  }
  if (!room) {
    return (
      <main className="screen screen--center">
        <p className="center muted">불러오는 중…</p>
      </main>
    );
  }

  const profile = room.partner;
  const isPersona = room.mode === 'persona';
  const isInitiator = room.role === 'initiator';
  const canPersona = isPersona && room.personaTurns < room.maxPersonaTurns;
  /** 내가 '대화하기'로 요청을 보냈고 아직 수락 전 */
  const requestSent = isPersona && isInitiator && !!room.realRequestedAt;
  /** 상대가 나에게 실제 대화를 요청했고 내 답을 기다리는 중 (partner는 요청받은 방만 볼 수 있다) */
  const requestReceived = isPersona && !isInitiator;
  const inputDisabled = (isPersona && !canPersona) || pending;
  // 내가 아직 첫 마디를 하지 않았을 때만 추천한다. 이미 보낸 문장은 다시 추천하지 않는다
  const freshSuggestions = suggestions.filter((s) => !all.some((m) => m.sender === 'me' && m.text === s));
  const showSuggestions =
    freshSuggestions.length > 0 &&
    !requestReceived &&
    !inputDisabled &&
    (isPersona
      ? isInitiator && !all.some((m) => m.sender === 'me')
      : !all.some((m) => m.phase === 'real' && m.sender === 'me'));
  const messages = all;
  const typing = pending || awaiting !== null;

  const send = async (force = false) => {
    const value = text.trim();
    if (!value || inputDisabled) return;
    setError(null);
    forceScrollRef.current = true;
    setUnreadBelow(0);
    setPending(true);
    try {
      const res = await api.send(room.id, value, force);
      setText('');
      setRoom(res.room);
      setAll((list) => merge(list, res.messages));
      if (res.messages.some((m) => m.kind === 'role' && m.ownerOnly)) {
        setRoleToast(true);
        later(() => setRoleToast(false), 4500);
      }
      const answered = res.messages.some((m) => m.sender === 'persona');
      if (isPersona && !answered) setAwaiting('persona');
      if (!isPersona && profile.isMock) setAwaiting('partner');
      later(() => setAwaiting(null), 6000);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'personal_info_confirm') setSheet('pii');
      else if (err instanceof ApiError && err.code === 'persona_turn_limit') void reload();
      else setError(err instanceof Error ? err.message : '보내지 못했어요.');
    } finally {
      setPending(false);
    }
  };

  const confirmSwitch = async () => {
    setSheet(null);
    forceScrollRef.current = true;
    setUnreadBelow(0);
    setPending(true);
    try {
      const res = await api.switchToReal(room.id);
      setRoom(res.room);
      setAll((list) => merge(list, res.messages));
      // 실제 사람에게는 요청만 간다 — 수락하면 이 방에서 실제 대화가 시작된다
      if (res.room.mode !== 'real') {
        setSheet('requested');
        return;
      }
      if (profile.isMock && !res.messages.some((m) => m.sender === 'partner')) setAwaiting('partner');
      later(() => setAwaiting(null), 6000);
    } catch (err) {
      setError(err instanceof Error ? err.message : '요청하지 못했어요.');
    } finally {
      setPending(false);
    }
  };

  const acceptRequest = async () => {
    setError(null);
    setPending(true);
    try {
      const res = await api.acceptReal(room.id);
      forceScrollRef.current = true;
      setRoom(res.room);
      setAll(res.messages);
    } catch (err) {
      setError(err instanceof Error ? err.message : '수락하지 못했어요.');
    } finally {
      setPending(false);
    }
  };

  const declineRequest = async () => {
    setSheetError(null);
    setPending(true);
    try {
      await api.declineReal(room.id);
      setSheet(null);
      onClosed('요청을 거절했어요. 이 대화방은 닫혔어요.');
    } catch (err) {
      setSheetError(err instanceof Error ? err.message : '거절하지 못했어요.');
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="chat">
      <header className="chat__header">
        <button className="btn btn--ghost btn--sm" onClick={onBack} aria-label="뒤로">
          ←
        </button>
        <AnimalAvatar animal={profile.animal} size={36} />
        <div className="chat__who">
          <strong>{profile.nickname}</strong>
          <span className="small muted">
            {requestReceived ? '실제 대화 요청' : isPersona ? '상대의 AI 페르소나' : '실제 상대'}
          </span>
        </div>
        <button className="btn btn--ghost btn--sm" onClick={() => setSheet('menu')} aria-label="메뉴">
          ⋯
        </button>
      </header>

      {/* CLAUDE.md: 페르소나 대화 중 "AI 페르소나" 배지를 화면에 고정 노출 */}
      {isPersona && !requestReceived && (
        <div className="chat__status chat__status--ai" role="status">
          <span className="pill pill--ai">🤖 AI 페르소나</span>
          <span>
            모의 대화 {room.personaTurns}/{room.maxPersonaTurns} · 나만 보는 대화{requestSent ? ' · 💌 요청 보냄' : ''}
          </span>
        </div>
      )}
      {requestReceived && (
        <div className="chat__status chat__status--ai" role="status">
          <span>💌 실제 대화 요청을 받았어요</span>
        </div>
      )}
      {!isPersona && (
        <div className="chat__status chat__status--real" role="status">
          <span className="real-badge">👤 실제 상대와 대화 중</span>
        </div>
      )}
      {roleToast && (
        <div className="toast" role="alert">
          ℹ️ AI 페르소나는 상담사가 아니라 소개용이에요.
        </div>
      )}

      {requestReceived && (
        <div className="chat__body">
          <div className="chat__list">
            <Notice title={`💌 ${profile.nickname} 님이 실제 대화를 요청했어요`}>
              {profile.nickname} 님은 나의 <b>AI 페르소나</b>와 미리 대화해 봤어요. 수락하면 <b>이 채팅방</b>에서 실제
              대화가 시작되고, 그동안 나눈 페르소나 대화를 두 사람 모두 볼 수 있어요.
            </Notice>
            {profile.intro && <p className="muted center">“{profile.intro}”</p>}
            <Notice tone="safe" title="🛡️ 만남 전 안전 수칙">
              <SafetyTipList />
            </Notice>
            {error && <p className="field__help field__help--error">{error}</p>}
            <div className="bottom-actions bottom-actions--stack">
              <button className="btn btn--primary btn--block" onClick={() => void acceptRequest()} disabled={pending}>
                수락하고 대화 시작
              </button>
              <button
                className="btn btn--ghost btn--block"
                onClick={() => {
                  setSheetError(null);
                  setSheet('decline');
                }}
                disabled={pending}
              >
                이번엔 거절할게요
              </button>
            </div>
          </div>
        </div>
      )}

      {!requestReceived && (
      <div className="chat__body">
        <div
          className="chat__list"
          ref={listRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
            isNearBottomRef.current = nearBottom;
            if (nearBottom) setUnreadBelow(0);
          }}
        >
          {messages.map((m) => (
            <MessageBubble
              key={m.id}
              m={m}
              partnerName={profile.nickname}
              myName={myNickname}
              ownPersona={!isInitiator}
            />
          ))}
          {typing && (
            <div className={`bubble-row bubble-row--them`}>
              <div className={`bubble bubble--${isPersona ? 'persona' : 'partner'} typing`}>
                <span />
                <span />
                <span />
              </div>
            </div>
          )}
        </div>

        {unreadBelow > 0 && (
          <button
            type="button"
            className="chat__jump"
            onClick={() => {
              haptic(8);
              setUnreadBelow(0);
              forceScrollRef.current = true;
              listRef.current?.scrollTo({
                top: listRef.current.scrollHeight,
                behavior: prefersReducedMotion() ? 'auto' : 'smooth',
              });
            }}
          >
            새 메시지 {unreadBelow > 1 ? `${unreadBelow}개 ` : ''}↓
          </button>
        )}
      </div>

      )}

      {!requestReceived && (
      <footer className="chat__footer">
        {isPersona &&
          (requestSent ? (
            <button className="btn btn--talk btn--block" onClick={() => setSheet('requested')}>
              💌 요청 보냄 · 상대의 수락을 기다리는 중
            </button>
          ) : (
            <button className="btn btn--talk btn--block" onClick={() => setSheet('switch')}>
              💬 대화하기
            </button>
          ))}
        {showSuggestions && (
          <div className="suggest" aria-label="첫 마디 추천">
            <span className="suggest__label">💡 이렇게 말을 걸어 보세요</span>
            <div className="suggest__list">
              {freshSuggestions.map((s) => (
                <button key={s} type="button" className="suggest__item" onClick={() => setText(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {error && <p className="field__help field__help--error">{error}</p>}
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <input
            className="input composer__input"
            value={text}
            maxLength={MSG_MAX}
            disabled={inputDisabled}
            onChange={(e) => {
              setText(e.target.value);
              if (error) setError(null);
            }}
            placeholder={
              isPersona
                ? canPersona
                  ? `AI 페르소나에게 말 걸기 (남은 ${room.maxPersonaTurns - room.personaTurns}회)`
                  : "모의 대화를 모두 사용했어요. '대화하기'를 눌러 보세요"
                : '메시지 보내기'
            }
            aria-label="메시지 입력"
          />
          <button className="btn btn--primary composer__send" type="submit" disabled={inputDisabled || !text.trim()}>
            전송
          </button>
        </form>
      </footer>
      )}

      <Sheet open={sheet === 'menu'} title="대화방 메뉴" onClose={() => setSheet(null)}>
        <div className="menu-list">
          <button className="menu-item menu-item--danger" onClick={() => setSheet('leave')}>
            🚪 방 나가기
          </button>
          <button className="menu-item menu-item--danger" onClick={() => setSheet('block')}>
            🚫 차단하기
          </button>
          <button className="menu-item menu-item--danger" onClick={() => setSheet('report')}>
            🚨 신고하기
          </button>
        </div>
      </Sheet>

      <ReportBlockSheets
        api={api}
        open={sheet === 'report' || sheet === 'block' ? sheet : null}
        profile={profile}
        roomId={room.id}
        onClose={() => setSheet(null)}
        onDone={(message) => {
          setSheet(null);
          onClosed(message);
        }}
      />

      <Sheet open={sheet === 'switch'} title="실제 상대와 대화를 시작할까요?" centerTitle onClose={() => setSheet(null)}>
        {/* CLAUDE.md: AI 페르소나는 실제 상대와 다를 수 있음 안내 + 실제 대화 전환 시 오프라인 안전 수칙 */}
        <ul className="plain-list">
          <li>지금까지는 AI 페르소나와의 대화였어요. 실제 상대는 페르소나와 다를 수 있어요.</li>
          <li>새 방이 아닌 이 채팅방에서 이어지며, 지금까지의 페르소나 대화가 상대에게도 보여요.</li>
          <li>
            {profile.isMock
              ? '테스트용 가상 프로필은 요청을 바로 수락해요.'
              : `${profile.nickname} 님이 수락하면 실제 대화가 시작돼요.`}
          </li>
        </ul>
        <Notice tone="safe" title="🛡️ 만남 전 안전 수칙">
          <SafetyTipList />
        </Notice>
        <div className="bottom-actions bottom-actions--stack">
          <button className="btn btn--primary btn--block" onClick={confirmSwitch}>
            확인했어요, 실제 대화 요청하기
          </button>
          <button className="btn btn--ghost btn--block" onClick={() => setSheet(null)}>
            아직은 페르소나와 더 이야기할래요
          </button>
        </div>
      </Sheet>

      <Sheet open={sheet === 'pii'} title="개인정보가 포함된 것 같아요" onClose={() => setSheet(null)}>
        <p>
          연락처·주소 같은 정보는 충분히 대화하고 신뢰가 쌓인 뒤에 신중하게 공유해 주세요. 앱 밖에서의 일에는
          서비스가 관여할 수 없어요.
        </p>
        <div className="bottom-actions bottom-actions--stack">
          <button className="btn btn--primary btn--block" onClick={() => setSheet(null)}>
            다시 쓸게요
          </button>
          <button
            className="btn btn--ghost btn--block"
            onClick={() => {
              setSheet(null);
              void send(true);
            }}
          >
            그래도 보내기
          </button>
        </div>
      </Sheet>

      <Sheet open={sheet === 'requested'} title="실제 대화를 요청했어요" onClose={() => setSheet(null)}>
        <ul className="plain-list">
          <li>{profile.nickname} 님이 수락하면 이 채팅방에서 실제 대화가 시작돼요.</li>
          <li>기다리는 동안에도 AI 페르소나와 남은 모의 대화를 이어갈 수 있어요.</li>
          <li>상대가 이번엔 거절하면 이 방은 닫혀요.</li>
        </ul>
        <button className="btn btn--primary btn--block" onClick={() => setSheet(null)}>
          확인
        </button>
      </Sheet>

      <Sheet open={sheet === 'decline'} title="이번 요청을 거절할까요?" onClose={() => setSheet(null)}>
        <ul className="plain-list">
          <li>이 채팅방이 닫히고, 상대에게는 방이 닫힌 것으로만 보여요.</li>
          <li>상대가 나의 AI 페르소나와 나눈 대화는 보지 않게 돼요.</li>
        </ul>
        {sheetError && <Notice tone="warn">{sheetError}</Notice>}
        <div className="bottom-actions bottom-actions--stack">
          <button className="btn btn--danger btn--block" onClick={() => void declineRequest()} disabled={pending}>
            거절하기
          </button>
          <button className="btn btn--ghost btn--block" onClick={() => setSheet(null)}>
            취소
          </button>
        </div>
      </Sheet>

      <Sheet open={sheet === 'leave'} title="방을 나갈까요?" onClose={() => setSheet(null)}>
        <p>방을 나가면 이 대화는 목록에서 사라지고, 다음 프로필을 둘러볼 수 있어요.</p>
        <div className="bottom-actions bottom-actions--stack">
          <button className="btn btn--danger btn--block" onClick={onLeave}>
            나가고 다음 프로필 보기
          </button>
          <button className="btn btn--ghost btn--block" onClick={() => setSheet(null)}>
            취소
          </button>
        </div>
      </Sheet>
    </div>
  );
}

function MessageBubble({
  m,
  partnerName,
  myName,
  ownPersona,
}: {
  m: ChatMessage;
  partnerName: string;
  myName: string;
  /** 내가 페르소나의 주인인 방 (상대가 내 페르소나와 대화했던 방) */
  ownPersona: boolean;
}) {
  if (m.sender === 'system') {
    return (
      <div className={`sys sys--${m.kind ?? 'notice'}`} role={m.kind === 'transition' ? 'status' : undefined}>
        {m.ownerOnly && <span className="sys__private">나만 보기</span>}
        {m.text}
      </div>
    );
  }
  const mine = m.sender === 'me' || (ownPersona && m.sender === 'persona');
  const label =
    m.sender === 'persona'
      ? ownPersona
        ? '🤖 내 AI 페르소나'
        : `🤖 ${partnerName}의 AI 페르소나`
      : m.sender === 'partner'
        ? partnerName
        : myName;
  return (
    <div className={`bubble-row ${mine ? 'bubble-row--me' : 'bubble-row--them'}`}>
      {(!mine || m.sender === 'persona') && <span className="bubble__label">{label}</span>}
      <div className={`bubble bubble--${m.sender}`}>{m.text}</div>
    </div>
  );
}
