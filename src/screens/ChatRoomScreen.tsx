import { useEffect, useRef, useState } from 'react';
import { getMockProfile } from '../data/mockProfiles';
import { AnimalAvatar, Notice, SafetyTipList, Sheet } from '../components/ui';
import {
  addMessages,
  canTalkToPersona,
  makeMessage,
  personaHasSpoken,
  remainingPersonaTurns,
  startRealChat,
  visibleMessages,
} from '../lib/chatRoom';
import { MAX_PERSONA_TURNS, replyAsPersona, simulatePartnerReply } from '../lib/personaChat';
import { CRISIS_NOTICE, ROLE_NOTICE, detectPersonalInfo, isCrisisSignal } from '../lib/safety';
import type { ChatMessage, ChatRoom } from '../types';

const MSG_MAX = 300;

export function ChatRoomScreen({
  room,
  myNickname,
  onUpdate,
  onBack,
  onLeave,
}: {
  room: ChatRoom;
  myNickname: string;
  onUpdate: (roomId: string, fn: (r: ChatRoom) => ChatRoom) => void;
  onBack: () => void;
  onLeave: (roomId: string) => void;
}) {
  const profile = getMockProfile(room.partnerId);
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<null | 'switch' | 'safety' | 'leave' | 'menu' | 'pii'>(null);
  const [roleToast, setRoleToast] = useState(false);
  const [partnerView, setPartnerView] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);

  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [room.messages.length, typing, partnerView]);

  if (!profile) return null;

  const isPersona = room.mode === 'persona';
  const canPersona = canTalkToPersona(room);
  const inputDisabled = (isPersona && !canPersona) || partnerView;
  const messages = visibleMessages(room, partnerView ? 'partner' : 'me');
  const realCount = room.messages.filter((m) => m.sender === 'partner').length;

  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  const send = (force = false) => {
    const value = text.trim();
    if (!value || inputDisabled) return;
    const pii = detectPersonalInfo(value);
    if (pii.length > 0) {
      if (isPersona) {
        setError(`${pii.join(', ')}(으)로 보이는 내용이 있어요. 토키에게는 개인정보를 보내지 않아도 돼요.`);
        return;
      }
      if (!force) {
        setSheet('pii');
        return;
      }
    }
    setError(null);
    setText('');

    if (isPersona) {
      const turn = room.personaTurns;
      const reply = replyAsPersona(profile, value, turn, personaHasSpoken(room));
      const extras: ChatMessage[] = [];
      if (reply.roleNotice) {
        extras.push(makeMessage('system', ROLE_NOTICE, 'persona', { kind: 'role', ownerOnly: true }));
        setRoleToast(true);
        later(() => setRoleToast(false), 4500);
      }
      if (isCrisisSignal(value)) {
        extras.push(makeMessage('system', CRISIS_NOTICE, 'persona', { kind: 'role', ownerOnly: true }));
      }
      onUpdate(room.id, (r) => ({
        ...addMessages(r, makeMessage('me', value, 'persona'), ...extras),
        personaTurns: r.personaTurns + 1,
      }));
      setTyping(true);
      later(() => {
        setTyping(false);
        onUpdate(room.id, (r) => {
          const next = addMessages(r, makeMessage('persona', reply.text, 'persona'));
          if (next.personaTurns >= MAX_PERSONA_TURNS) {
            return addMessages(
              next,
              makeMessage(
                'system',
                `프리톡 ${MAX_PERSONA_TURNS}회를 모두 사용했어요. '대화하기'로 실제 상대와 이어가거나, 방을 나가 다음 프로필을 볼 수 있어요.`,
                'persona',
                { kind: 'notice', ownerOnly: true },
              ),
            );
          }
          return next;
        });
      }, 900 + Math.min(value.length * 15, 900));
      return;
    }

    const extras: ChatMessage[] = isCrisisSignal(value)
      ? [makeMessage('system', CRISIS_NOTICE, 'real', { kind: 'role', ownerOnly: true })]
      : [];
    onUpdate(room.id, (r) => addMessages(r, makeMessage('me', value, 'real'), ...extras));
    setTyping(true);
    later(() => {
      setTyping(false);
      onUpdate(room.id, (r) =>
        addMessages(r, makeMessage('partner', simulatePartnerReply(profile, value, realCount), 'real')),
      );
    }, 1400);
  };

  const confirmSwitch = () => {
    setSheet(null);
    onUpdate(room.id, (r) =>
      addMessages(
        startRealChat(r),
        makeMessage(
          'system',
          '데모 버전에서는 실제 상대의 응답을 테스트용 가상 데이터로 보여 드려요.',
          'real',
          { kind: 'notice', ownerOnly: true },
        ),
      ),
    );
    setTyping(true);
    later(() => {
      setTyping(false);
      onUpdate(room.id, (r) => addMessages(r, makeMessage('partner', simulatePartnerReply(profile, '', 0), 'real')));
    }, 1600);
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
          <span className="small muted">{isPersona ? '상대의 토키' : '실제 상대'}</span>
        </div>
        <button className="btn btn--ghost btn--sm" onClick={() => setSheet('menu')} aria-label="메뉴">
          ⋯
        </button>
      </header>

      {isPersona ? (
        <div className="chat__status chat__status--ai" role="status">
          <span className="chat__phase">프리톡</span>
          <span>
            {room.personaTurns}/{MAX_PERSONA_TURNS}회 · 🔒 나만 보는 대화
          </span>
        </div>
      ) : (
        <div className="chat__status chat__status--real" role="status">
          <span className="real-badge">👤 실제 상대와 대화 중</span>
          <button className="link-btn" onClick={() => setSheet('safety')}>
            🛡️ 안전 수칙
          </button>
        </div>
      )}

      {partnerView && (
        <div className="partner-view-banner">
          👀 상대에게 보이는 화면 미리보기
          {isPersona && ' — 실제 대화 전이라 아무것도 보이지 않아요.'}
          <button className="link-btn" onClick={() => setPartnerView(false)}>
            닫기
          </button>
        </div>
      )}

      {roleToast && (
        <div className="toast" role="alert">
          ℹ️ 토키는 상담사가 아니라 소개용이에요.
        </div>
      )}

      <div className="chat__list" ref={listRef}>
        {messages.map((m) => (
          <MessageBubble key={m.id} m={m} partnerName={profile.nickname} myName={myNickname} partnerView={partnerView} />
        ))}
        {messages.length === 0 && partnerView && <p className="muted small center">표시할 메시지가 없어요</p>}
        {typing && !partnerView && (
          <div className={`bubble-row bubble-row--them`}>
            <div className={`bubble bubble--${isPersona ? 'persona' : 'partner'} typing`}>
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
      </div>

      <footer className="chat__footer">
        {isPersona && (
          <button className="btn btn--talk btn--block" onClick={() => setSheet('switch')}>
            💬 대화하기 <span className="small">— 실제 상대와 이 방에서 이어가기</span>
          </button>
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
              partnerView
                ? '미리보기 중에는 보낼 수 없어요'
                : isPersona
                  ? canPersona
                    ? `토키에게 말 걸기 (남은 ${remainingPersonaTurns(room)}회)`
                    : "프리톡을 모두 사용했어요. '대화하기'를 눌러 보세요"
                  : '메시지 보내기'
            }
            aria-label="메시지 입력"
          />
          <button className="btn btn--primary composer__send" type="submit" disabled={inputDisabled || !text.trim()}>
            전송
          </button>
        </form>
      </footer>

      <Sheet open={sheet === 'menu'} title="대화방 메뉴" onClose={() => setSheet(null)}>
        <div className="menu-list">
          <button
            className="menu-item"
            onClick={() => {
              setPartnerView(true);
              setSheet(null);
            }}
          >
            👀 상대에게 보이는 화면 미리보기
          </button>
          <button className="menu-item" onClick={() => setSheet('safety')}>
            🛡️ 만남 전 안전 수칙
          </button>
          <button className="menu-item menu-item--danger" onClick={() => setSheet('leave')}>
            🚪 방 나가기
          </button>
        </div>
      </Sheet>

      <Sheet open={sheet === 'switch'} title="실제 상대와 대화를 시작할까요?" onClose={() => setSheet(null)}>
        <Notice tone="warn" title="전환 전에 확인해 주세요">
          <ul className="plain-list">
            <li>
              지금까지는 AI가 만든 <b>토키</b>와의 대화였어요. 실제 상대는 토키와 다를 수 있어요.
            </li>
            <li>
              새 방이 아닌 <b>이 채팅방</b>에서 이어지며, 지금까지의 프리톡이 <b>상대에게도 공개</b>돼요.
            </li>
          </ul>
        </Notice>
        <Notice tone="safe" title="🛡️ 안전 수칙">
          <SafetyTipList />
        </Notice>
        <div className="bottom-actions bottom-actions--stack">
          <button className="btn btn--primary btn--block" onClick={confirmSwitch}>
            확인했어요, 실제 대화 시작
          </button>
          <button className="btn btn--ghost btn--block" onClick={() => setSheet(null)}>
            아직은 토키와 더 이야기할래요
          </button>
        </div>
      </Sheet>

      <Sheet open={sheet === 'safety'} title="만남 전 안전 수칙" onClose={() => setSheet(null)}>
        <SafetyTipList />
        <button className="btn btn--primary btn--block" onClick={() => setSheet(null)}>
          확인
        </button>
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
              send(true);
            }}
          >
            그래도 보내기
          </button>
        </div>
      </Sheet>

      <Sheet open={sheet === 'leave'} title="방을 나갈까요?" onClose={() => setSheet(null)}>
        <p>방을 나가면 이 대화는 목록에서 사라지고, 다음 프로필을 둘러볼 수 있어요.</p>
        <div className="bottom-actions bottom-actions--stack">
          <button className="btn btn--danger btn--block" onClick={() => onLeave(room.id)}>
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
  partnerView,
}: {
  m: ChatMessage;
  partnerName: string;
  myName: string;
  partnerView: boolean;
}) {
  if (m.sender === 'system') {
    return (
      <div className={`sys sys--${m.kind ?? 'notice'}`} role={m.kind === 'transition' ? 'status' : undefined}>
        {m.ownerOnly && <span className="sys__private">나만 보기</span>}
        {m.text}
      </div>
    );
  }
  // 미리보기에서는 상대 입장(상대 = 나, 나 = 상대)으로 좌우를 뒤집는다
  const mine = partnerView ? m.sender !== 'me' : m.sender === 'me';
  const label =
    m.sender === 'persona'
      ? `${partnerName} 님의 토키`
      : m.sender === 'partner'
        ? partnerName
        : myName;
  return (
    <div className={`bubble-row ${mine ? 'bubble-row--me' : 'bubble-row--them'}`}>
      {!mine && <span className="bubble__label">{label}</span>}
      <div className={`bubble bubble--${m.sender}`}>{m.text}</div>
    </div>
  );
}
