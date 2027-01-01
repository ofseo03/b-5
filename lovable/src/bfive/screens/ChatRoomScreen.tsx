import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { ComposerInput } from '../components/ComposerInput';
import { ApiError, type Api, type RoomView } from '../api';
import { ReportBlockSheets } from '../components/ReportBlockSheets';
import { useSurvey } from '../components/SurveySheet';
import { FOLLOWUP_MESSAGE_THRESHOLD, POST_MESSAGE_THRESHOLD, type SurveyPhase } from '../lib/survey';
import { GuideTour } from '../components/GuideTour';
import {
  CHAT_PERSONA_STEPS,
  CHAT_REAL_STEPS,
  CHAT_REQUEST_STEPS,
} from '../components/guideSteps';
import { ProfileAvatar, Notice, SafetyTipList, Sheet } from '../components/ui';
import { isMyToki, tokiSideOf, withOutgoing } from '../lib/chatRoom';
import { enqueueOutgoing, nextLocalKey, outboxQueue, takeOutboxDraft, watchOutbox, type OutboxItem } from '../lib/outbox';
import { markGuideSeen, shouldShowGuide, type GuideId } from '../lib/guide';
import { SWIPE_THRESHOLD, haptic, prefersReducedMotion } from '../lib/motion';
import { PERSONA_MESSAGE_MAX } from '../lib/personaChat';
import { markRoomRead } from '../lib/unread';
import type { ChatMessage } from '../types';

const MSG_MAX = 300;

function merge(list: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const seen = new Set(list.map((m) => m.id));
  const added = incoming.filter((m) => !seen.has(m.id));
  if (!added.length) return list;
  // 보낸 시각 순으로 둔다. 내 메시지는 서버 응답을 기다린 뒤에, 상대 메시지는 오는 즉시 들어와서
  // 도착한 순서대로만 붙이면 앞뒤가 바뀌어 보일 수 있다 (시각이 같으면 들어온 순서 그대로)
  return [...list, ...added].sort((a, b) => a.createdAt - b.createdAt);
}

/** 방이 닫혔거나(410) 더는 없는(404) 경우 */
function isGone(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 410 || err.status === 404);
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
  /** ← 대화방 목록으로 */
  onBack: () => void;
  /** 방 나가기. 실패하면 오류를 던진다 (나가기 시트에 그대로 보여 준다) */
  onLeave: () => void | Promise<void>;
  /** 요청 거절·신고·차단으로 방이 닫힌 뒤 (알림 문구와 함께) */
  onClosed: (message: string) => void;
}) {
  const [room, setRoom] = useState<RoomView | null>(null);
  const [all, setAll] = useState<ChatMessage[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** 한 번 불러온 뒤 다시 불러오다 실패했을 때: 보던 대화는 그대로 두고 알린다 */
  const [syncError, setSyncError] = useState<string | null>(null);
  /** 보는 중에 방이 닫혔다 (상대가 나감·차단 등). 보던 대화와 쓰던 글은 그대로 둔다 */
  const [closed, setClosed] = useState(false);
  const loadedRef = useRef(false);
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  /** 메시지를 보내고 답을 기다리는 중 (수락·거절 등 다른 요청과 구분한다) */
  const [sending, setSending] = useState(false);
  /**
   * 보내는 중인 내 메시지 (누른 순서): 서버 응답(토키 답 포함)을 기다리지 않고 바로 대화에 보여 준다.
   * 토키 대화는 한 번에 하나, 실제 대화는 앞 메시지의 응답을 기다리는 중에도 이어서 줄을 세운다.
   * 줄 자체는 lib/outbox.ts가 방마다 들고 보낸다 (화면을 나가도 끝까지 보낸다). 여기는 그 줄을 비춰 보여 줄 뿐이다
   */
  const [queue, setQueue] = useState<OutboxItem[]>(() => outboxQueue(api, roomId));
  /** 서버 메시지 id → 임시 말풍선 key: 임시 말풍선이 서버 메시지로 바뀌어도 같은 말풍선으로 남는다 (나타나는 애니메이션이 다시 돌지 않는다) */
  const keysRef = useRef<ReadonlyMap<string, string>>(new Map());
  const [awaiting, setAwaiting] = useState<null | 'persona' | 'partner'>(null);
  /**
   * 요청받은 방에서 'AI 토키와 대화하기'를 눌러 요청한 사람의 토키와 대화하는 화면으로 넘어왔는지.
   * 이미 토키에게 말을 건 방은 다시 들어와도 그 화면에서 시작한다 (tokiChatting)
   */
  const [tokiOpen, setTokiOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<
    null | 'switch' | 'leave' | 'menu' | 'requested' | 'accept' | 'decline' | 'report' | 'block'
  >(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  /** 요청받은 대화를 옆으로 미는 중: 오른쪽 = 수락, 왼쪽 = 거절 */
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number; axis: 'x' | 'y' | null } | null>(null);
  const [unreadBelow, setUnreadBelow] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);
  const isNearBottomRef = useRef(true);
  const forceScrollRef = useRef(true);
  /**
   * 새로 온 메시지가 대화 맨 아래에 붙는지. 요청받은 방에서 요청한 사람의 토키와 대화하는 화면이면,
   * 상대가 내 토키와 이어 가는 대화는 위쪽 묶음에 들어가므로 '새 메시지' 알림과 답장 대기 표시에 넣지 않는다
   */
  const arrivesBelowRef = useRef<(m: ChatMessage) => boolean>(() => true);
  /** 설문: 사전 설문('대화하기' 직전), 사후 설문(내가 보낸 실제 메시지 3개 이후), 후속 설문(실제 메시지 10개 이후) */
  const survey = useSurvey(api);
  /** 사후·후속 설문을 이 화면에서 이미 물어봤는지 (서버도 매칭당 한 번만 받는다) */
  const askedRef = useRef<Set<SurveyPhase>>(new Set());
  /** 설문 시트는 한 번에 하나만: 사후 → 후속 순서로 이어서 띄운다 */
  const surveyQueueRef = useRef<Promise<void>>(Promise.resolve());

  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  const reload = useCallback(async () => {
    try {
      const r = await api.getRoom(roomId);
      loadedRef.current = true;
      setRoom(r.room);
      setAll(r.messages);
      setLoadError(null);
      setSyncError(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : '대화방을 불러오지 못했어요.';
      // 처음 불러오기가 실패했을 때만 오류 화면으로 바꾼다
      if (!loadedRef.current) return setLoadError(message);
      // 보던 대화는 지우지 않는다: 닫힌 방이면 닫혔다고 알리고, 잠깐의 실패면 다시 불러올 수 있게 한다
      if (isGone(err)) setClosed(true);
      else setSyncError(message);
    }
  }, [api, roomId]);

  useEffect(() => {
    void reload();
    const off = api.subscribe((e) => {
      // 실시간 연결이 끊겼다가 다시 이어졌다: 그사이 놓친 메시지·수락을 다시 불러온다
      if (e.type === 'sync') return void reload();
      if (e.roomId !== roomId) return;
      if (e.type === 'room') return void reload();
      setAll((list) => merge(list, [e.message]));
      if (!arrivesBelowRef.current(e.message)) return;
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
    return () => {
      // 다른 방으로 바뀌면 처음부터 다시 불러온다
      loadedRef.current = false;
      setClosed(false);
      setSyncError(null);
      setTokiOpen(false);
    };
  }, [roomId]);

  // 보내는 줄: 이 방에 아직 줄 서 있는 메시지를 다시 보여 주고, 나간 사이 보내지 못한 글은 입력창에 되돌린다.
  // 화면을 나가도 줄은 비우지 않는다 (원래 방으로 끝까지 나간다)
  useEffect(() => {
    const waiting = outboxQueue(api, roomId);
    setQueue(waiting);
    if (waiting.some((o) => o.message.phase === 'persona')) {
      setPending(true);
      setSending(true);
    }
    const draft = takeOutboxDraft(api, roomId);
    if (draft) setText((cur) => (cur.trim() ? `${draft} ${cur}` : draft));
    return watchOutbox(api, roomId, {
      onSent(item, res, rest) {
        // 이 응답의 내 메시지를 임시 말풍선과 짝짓는다 (실시간 알림으로 먼저 도착해 이미 짝지어졌으면 그대로)
        const keys = keysRef.current;
        const mine = res.messages.find((m) => m.sender === 'me' && !keys.has(m.id));
        if (mine && ![...keys.values()].includes(item.key)) {
          keysRef.current = new Map(keys).set(mine.id, item.key);
        }
        setQueue(rest);
        setRoom(res.room);
        setAll((list) => merge(list, res.messages));
        const toki = item.message.phase === 'persona';
        const answered = res.messages.some((m) => m.sender === 'persona');
        if (toki && !answered) setAwaiting('persona');
        if (!toki && res.room.partner.isMock) setAwaiting('partner');
        timers.current.push(window.setTimeout(() => setAwaiting(null), 6000));
      },
      onFailed(unsent, err) {
        // 보내지 못하면 그 메시지와 아직 보내지 않은 글을 모두 입력창에 되돌린다 (그사이 이어서 쓴 글은 뒤에 붙인다)
        setQueue([]);
        setText((cur) => (cur.trim() ? `${unsent} ${cur}` : unsent));
        const message = err instanceof Error ? err.message : '보내지 못했어요.';
        if (err instanceof ApiError && (err.code === 'persona_turn_limit' || err.code === 'phase_changed')) {
          // 화면이 옛 상태였다: 다시 불러와 맞추고, 쓴 글은 그대로 둔 채 이유를 알린다
          void reload().then(() => setError(message));
        } else if (isGone(err)) {
          setClosed(true);
        } else {
          setError(message);
        }
      },
      onSettled(item) {
        if (item.message.phase !== 'persona') return;
        setPending(false);
        setSending(false);
      },
    });
  }, [api, roomId, reload]);

  // 앱을 뒤로 보냈다가 돌아오거나 인터넷이 다시 이어지면 그사이 변화를 다시 불러온다
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && loadedRef.current) void reload();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
    };
  }, [reload]);

  useEffect(() => {
    if (!room) return;
    const latestTs = all[all.length - 1]?.createdAt ?? 0;
    markRoomRead(roomId, Math.max(Date.now(), latestTs));
  }, [roomId, room, all]);

  /** 처음 들어온 대화방 종류마다 한 번: 버튼 위치 안내 (토키 대화방 / 요청받은 대화방) */
  const guideKind: GuideId | null = !room
    ? null
    : room.mode === 'real'
      ? 'chat-real'
      : room.role === 'initiator'
        ? 'chat-persona'
        : 'chat-request';
  const [guideOpen, setGuideOpen] = useState<GuideId | null>(null);
  useEffect(() => {
    if (guideKind && shouldShowGuide(guideKind)) setGuideOpen(guideKind);
  }, [guideKind]);

  // 상대가 요청을 수락해 실제 대화가 시작되면, 떠 있던 '요청했어요' 안내를 닫는다
  useEffect(() => {
    if (room?.mode === 'real') setSheet((s) => (s === 'requested' ? null : s));
  }, [room?.mode]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    // 받은 요청은 대화를 처음부터 읽어 보도록 맨 위에서 시작한다.
    // 요청한 사람의 토키와 대화하는 화면으로 넘어간 뒤에는 보통 대화방처럼 새 메시지를 따라 내려간다
    if (room?.mode === 'persona' && room.role === 'partner' && !room.partnerPersonaTurns && !tokiOpen && !sending) return;
    if (forceScrollRef.current || isNearBottomRef.current) {
      forceScrollRef.current = false;
      el.scrollTo({
        top: el.scrollHeight,
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    }
  }, [all.length, queue.length, pending, sending, awaiting, tokiOpen, room?.mode, room?.role, room?.partnerPersonaTurns]);

  // 사후 설문: 실제 대화에서 내가 메시지를 3개 이상 보내면 한 번 띄운다 (A·B 모두, 상대 메시지는 세지 않는다).
  // 후속 설문: 두 사람이 주고받은 메시지가 10개 이상이면 한 번 띄운다.
  // 요청한 사람과 요청을 받은 사람 모두 같은 위치에서 받는다.
  // 띄울지 여부(내 역할의 처음 3번인지, 이미 답했는지, 후속은 내가 토키와 대화한 B 매칭인지)는 서버가 정한다
  const realCount = all.filter((m) => m.phase === 'real' && (m.sender === 'me' || m.sender === 'partner')).length;
  const myRealCount = all.filter((m) => m.phase === 'real' && m.sender === 'me').length;
  useEffect(() => {
    if (room?.mode !== 'real') return;
    const roomId = room.id;
    const reached: [SurveyPhase, boolean][] = [
      ['post', myRealCount >= POST_MESSAGE_THRESHOLD],
      ['followup', realCount >= FOLLOWUP_MESSAGE_THRESHOLD],
    ];
    for (const [phase, ok] of reached) {
      if (askedRef.current.has(phase) || !ok) continue;
      askedRef.current.add(phase);
      surveyQueueRef.current = surveyQueueRef.current.then(() => survey.ask(roomId, phase));
    }
  }, [room?.id, room?.mode, realCount, myRealCount, survey]);

  if (loadError) {
    return (
      <main className="screen screen--center">
        <div role="alert">
          <Notice tone="warn">{loadError}</Notice>
        </div>
        <div className="bottom-actions--stack">
          <button
            className="btn btn--primary btn--block"
            onClick={() => {
              setLoadError(null);
              void reload();
            }}
          >
            다시 불러오기
          </button>
          <button className="btn btn--ghost btn--block" onClick={onBack}>
            대화방 목록으로
          </button>
        </div>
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
  const role = room.role;
  const isInitiator = role === 'initiator';
  /**
   * 내가 상대의 AI 토키에게 보낸 메시지 수. 말을 건 사람은 personaTurns,
   * 요청을 받은 사람은 partnerPersonaTurns (요청한 사람의 토키와 나눈 대화, 따로 센다)
   */
  const myTurns = isInitiator ? room.personaTurns : (room.partnerPersonaTurns ?? 0);
  const canPersona = isPersona && myTurns < room.maxPersonaTurns;
  /** 내가 '대화하기'로 요청을 보냈고 아직 수락 전 */
  const requestSent = isPersona && isInitiator && !!room.realRequestedAt;
  /**
   * 상대가 나에게 실제 대화를 요청했고 내 답을 기다리는 중 (partner는 요청받은 방만 볼 수 있고, 대화를 보고 정한다).
   * 정하기 전에 요청한 사람의 AI 토키와 대화해 볼 수 있다
   */
  const requestReceived = isPersona && !isInitiator;
  /**
   * 요청받은 방의 두 화면:
   *  - requestReview: 요청한 사람이 내 토키와 나눈 대화를 읽어 보는 화면 ('AI 토키와 대화하기'·'거절'·'실제 상대와 대화하기')
   *  - tokiChatting : 'AI 토키와 대화하기'로 넘어온, 요청한 사람의 토키와 대화하는 화면 ('거절'·'실제 상대와 대화하기')
   */
  const tokiChatting = requestReceived && (tokiOpen || myTurns > 0);
  const requestReview = requestReceived && !tokiChatting;
  /** 실제 대화 상대가 테스트용 가상 프로필이면 '실제 상대'라고 부르지 않는다 */
  const realLabel = profile.isMock ? '가상 프로필 (테스트용)' : '실제 상대';
  /** 요청받은 방에서 수락으로 가는 버튼 (요청한 사람의 '대화하기'와 같은 뜻) */
  const realTalkLabel = profile.isMock ? '가상 프로필과 대화하기' : '실제 상대와 대화하기';
  // 보내는 동안에도 입력창은 잠그지 않는다 (잠그면 휴대폰 키보드가 닫히고, 컴퓨터에서는 입력창 선택이 풀린다)
  const inputDisabled = (isPersona && !canPersona) || closed;
  /** 말을 건 사람이 토키에게 한 번이라도 말을 걸었는지. 안 걸고 바로 '대화하기'를 누르면(설문 실험 A) 안내 문구에서 '토키 대화'를 말하지 않는다 */
  const talkedWithToki = room.personaTurns > 0;
  // 요청받은 화면에서는 메시지를 보낼 때만 답장 대기 표시를 띄운다 (수락·거절을 보내는 중에는 띄우지 않는다)
  // 실제 대화에서는 내 메시지를 보내는 중에 띄우지 않는다 (가상 프로필의 답을 기다릴 때만)
  const typing = (isPersona && (requestReceived ? sending : pending)) || awaiting !== null;

  // 토키 대화는 둘일 수 있다. 섞어 보여 주지 않고 대화별로 묶는다:
  // 말을 건 사람이 상대 토키와 나눈 대화가 먼저, 요청을 받은 사람이 요청한 사람의 토키와 나눈 대화가 그다음, 실제 대화가 마지막
  const myTalk: ChatMessage[] = []; // 내가 상대의 토키와 나눈 대화 (나에게만 띄운 안내 포함)
  const theirTalk: ChatMessage[] = []; // 상대가 내 토키와 나눈 대화
  const realTalk: ChatMessage[] = [];
  const placed = withOutgoing(all, queue, keysRef.current);
  keysRef.current = placed.keys;
  for (const m of placed.list) {
    if (m.phase !== 'persona') realTalk.push(m);
    else if ((tokiSideOf(m, role) ?? (m.ownerOnly || isInitiator ? 'mine' : 'theirs')) === 'mine') myTalk.push(m);
    else theirTalk.push(m);
  }
  const tokiTalks: ['mine' | 'theirs', ChatMessage[]][] = isInitiator
    ? [['mine', myTalk], ['theirs', theirTalk]]
    : [['theirs', theirTalk], ['mine', myTalk]];
  /** 두 대화가 모두 있을 때만 어느 대화인지 제목을 붙인다 */
  const captioned = myTalk.length > 0 && theirTalk.length > 0;
  const talkCaption = (side: 'mine' | 'theirs') =>
    side === 'mine'
      ? myTalk.some((m) => m.sender === 'me')
        ? `내가 ${profile.nickname} 님의 AI 토키와 나눈 대화`
        : `${profile.nickname} 님의 AI 토키가 건넨 첫마디`
      : theirTalk.some((m) => m.sender === 'partner')
        ? `${profile.nickname} 님이 내 AI 토키와 나눈 대화`
        : `내 AI 토키가 ${profile.nickname} 님에게 건넨 첫마디`;
  // 읽어 보는 화면에는 상대가 내 토키와 나눈 대화만 있다: 그 대화에 붙는 메시지만 센다 (위 묶음 나누기와 같은 기준)
  arrivesBelowRef.current = (m) =>
    requestReview
      ? m.phase === 'persona' && (tokiSideOf(m, role) ?? (m.ownerOnly ? 'mine' : 'theirs')) === 'theirs'
      : !tokiChatting || tokiSideOf(m, role) !== 'theirs';
  const bubble = (m: ChatMessage) => (
    <MessageBubble key={keysRef.current.get(m.id) ?? m.id} m={m} partnerName={profile.nickname} myName={myNickname} myToki={isMyToki(m, role)} />
  );
  const messageList = (
    <>
      {tokiTalks.map(([side, list]) =>
        list.length ? (
          <Fragment key={side}>
            {captioned && <p className="thread-divider">{talkCaption(side)}</p>}
            {list.map(bubble)}
          </Fragment>
        ) : null,
      )}
      {realTalk.map(bubble)}
      {typing && (
        <div className="bubble-row bubble-row--them">
          <div className={`bubble bubble--${isPersona ? 'persona' : 'partner'} typing`}>
            <span />
            <span />
            <span />
          </div>
        </div>
      )}
    </>
  );
  const onListScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    isNearBottomRef.current = nearBottom;
    if (nearBottom) setUnreadBelow(0);
  };
  const jumpButton =
    unreadBelow > 0 ? (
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
    ) : null;

  const send = () => {
    const raw = text;
    const value = raw.trim();
    // 토키 대화는 한 번에 하나씩, 실제 대화는 앞 메시지의 응답을 기다리는 중에도 이어서 보낸다
    if (!value || inputDisabled || (isPersona && pending)) return;
    setError(null);
    forceScrollRef.current = true;
    setUnreadBelow(0);
    if (isPersona) {
      setPending(true);
      setSending(true);
    }
    // 내 메시지는 바로 보이고 입력창도 바로 비운다 (답은 뒤따라 온다)
    const key = nextLocalKey();
    setText('');
    // 줄은 화면 밖(lib/outbox.ts)에서 누른 순서대로 하나씩 보낸다: 이 화면을 나가도 이 방으로 끝까지 나간다
    setQueue(
      enqueueOutgoing(api, roomId, {
        key,
        raw,
        knownIds: new Set(all.map((m) => m.id)),
        message: { id: key, sender: 'me', text: value, createdAt: Date.now(), phase: room.mode },
      }),
    );
  };

  const confirmSwitch = async () => {
    setSheet(null);
    // 사전 설문: 실제 대화를 요청하기 직전에 모두에게 (토키와 대화했든 안 했든, 성별과 상관없이 같다).
    // 처음 3번의 매칭이 아니거나 이미 답했으면 바로 간다.
    // 토키와 한 번도 대화하지 않고 여기까지 오면 이 매칭은 A, 토키와 대화했으면 이미 B로 정해져 있다 (서버가 기록)
    await survey.ask(room.id, 'pre');
    forceScrollRef.current = true;
    setUnreadBelow(0);
    setPending(true);
    try {
      const res = await api.switchToReal(room.id);
      setRoom(res.room);
      setAll((list) => merge(list, res.messages));
      // 요청만 간다 — 상대가 수락(동의)하면 이 방에서 실제 대화가 시작된다 (가상 상대도 같음)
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
    if (pending) return;
    setSheetError(null);
    setSheet(null);
    // 설문을 확인하고 답하는 동안에도 수락·거절을 다시 누르지 못하게 먼저 잠근다
    setPending(true);
    try {
      // 사전 설문: 요청을 받은 사람은 수락하기 직전에 (요청한 사람이 '대화하기'를 누를 때와 같은 위치).
      // 내가 받은 처음 3번의 요청이 아니거나 이미 답했으면 바로 간다.
      // 요청한 사람의 토키와 대화하지 않고 여기까지 오면 내 그룹은 A, 대화했으면 이미 B로 정해져 있다 (서버가 기록)
      await survey.ask(room.id, 'pre');
      const res = await api.acceptReal(room.id);
      forceScrollRef.current = true;
      setRoom(res.room);
      setAll(res.messages);
      if (profile.isMock && !res.messages.some((m) => m.sender === 'partner' && m.phase === 'real')) setAwaiting('partner');
      later(() => setAwaiting(null), 6000);
    } catch (err) {
      if (isGone(err)) setClosed(true);
      else {
        // 설문을 띄우느라 닫아 둔 수락 창을 다시 열어 오류를 보여 준다
        setSheet('accept');
        setSheetError(err instanceof Error ? err.message : '수락하지 못했어요.');
      }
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
      if (isGone(err)) {
        setSheet(null);
        setClosed(true);
      } else setSheetError(err instanceof Error ? err.message : '거절하지 못했어요.');
    } finally {
      setPending(false);
    }
  };

  /** 방 나가기: 두 번 눌러도 한 번만 보내고, 실패하면 이 화면에 남아 이유를 보여 준다 */
  const leaveRoom = async () => {
    if (pending) return;
    setSheetError(null);
    setPending(true);
    try {
      await onLeave();
    } catch (err) {
      setSheetError(err instanceof Error ? err.message : '나가지 못했어요. 잠시 뒤 다시 해 주세요.');
    } finally {
      setPending(false);
    }
  };

  const openDecision = (kind: 'accept' | 'decline') => {
    setSheetError(null);
    setSheet(kind);
  };

  /** 'AI 토키와 대화하기': 같은 방에서 요청한 사람의 AI 토키와 대화하는 화면으로 넘어간다 (보통 대화방처럼 맨 아래에서 시작) */
  const openToki = () => {
    forceScrollRef.current = true;
    isNearBottomRef.current = true;
    setUnreadBelow(0);
    setTokiOpen(true);
  };

  // 요청받은 대화 밀기: 가로로 움직일 때만 잡고, 세로 움직임은 대화 스크롤에 맡긴다
  const endDrag = (decide: boolean) => {
    const d = drag.current;
    drag.current = null;
    if (decide && d?.axis === 'x') {
      if (dragX >= SWIPE_THRESHOLD) {
        haptic(12);
        openDecision('accept');
      } else if (dragX <= -SWIPE_THRESHOLD) {
        haptic(12);
        openDecision('decline');
      }
    }
    setDragging(false);
    setDragX(0);
  };
  /** 보는 중에 닫힌 방: 대화와 쓰던 글은 남겨 두고, 나갈 때를 사용자가 정한다 */
  const closedNotice = closed ? (
    <div role="alert" className="bottom-actions--stack">
      <Notice tone="warn" title="이 대화방은 닫혔어요">
        상대가 방을 나갔거나 대화가 끝났어요. 더는 메시지를 보낼 수 없어요.
        {text.trim() ? ' 쓰던 글은 아래에 그대로 있어요.' : ''}
      </Notice>
      <button className="btn btn--primary btn--block" onClick={onBack}>
        대화방 목록으로
      </button>
    </div>
  ) : null;
  /** 다시 불러오기가 잠깐 실패했을 때: 보던 대화는 그대로 */
  const syncNotice =
    syncError && !closed ? (
      <p className="field__help field__help--error" role="alert">
        {syncError}{' '}
        <button type="button" className="link-btn" onClick={() => void reload()}>
          다시 불러오기
        </button>
      </p>
    ) : null;
  /** 상대 AI 토키에게 쓸 수 있는 남은 글자 수 (토키 대화에서만 보여 준다) */
  const showCount = isPersona && canPersona && !closed;
  const charsLeft = Math.max(0, PERSONA_MESSAGE_MAX - text.length);
  const composer = (
    <form
      className={`composer${showCount ? ' composer--counted' : ''}`}
      data-tour="chat-composer"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      {/* Enter로 보내고, Shift+Enter로 줄을 바꾼다. 글이 길어지면 입력창이 세로로 늘어난다 */}
      <ComposerInput
        value={text}
        onSend={() => void send()}
        // 상대 AI 토키에게는 한 번에 100자까지, 실제 대화는 300자까지 (서버와 같은 규칙)
        maxLength={isPersona ? PERSONA_MESSAGE_MAX : MSG_MAX}
        // 닫힌 방에서는 쓰던 글을 골라 복사할 수 있게 잠그지 않고 읽기 전용으로 둔다
        disabled={inputDisabled && !closed}
        readOnly={closed}
        onChange={(e) => {
          setText(e.target.value);
          if (error) setError(null);
        }}
        placeholder={
          closed
            ? '닫힌 대화방이에요'
            : !isPersona
              ? '메시지 보내기'
              : canPersona
                ? `AI 토키에게 말 걸기 (남은 ${room.maxPersonaTurns - myTurns}회)`
                : requestReceived
                  ? '모의 대화를 모두 사용했어요. 이제 정해 주세요'
                  : "모의 대화를 모두 사용했어요. '대화하기'를 눌러 보세요"
        }
        aria-label="메시지 입력"
      />
      <button className="btn btn--primary composer__send" type="submit" disabled={inputDisabled || (isPersona && pending) || !text.trim()}>
        전송
      </button>
      {showCount && (
        <span className="composer__count" aria-label={`남은 글자 수 ${charsLeft}자, 최대 ${PERSONA_MESSAGE_MAX}자`}>
          {charsLeft}/{PERSONA_MESSAGE_MAX}
        </span>
      )}
    </form>
  );
  const stampDir = dragX > 16 ? 'yes' : dragX < -16 ? 'no' : null;
  const stampProgress = Math.min(1, Math.max(0, (Math.abs(dragX) - 16) / (SWIPE_THRESHOLD - 16)));

  return (
    <div className="chat">
      <GuideTour
        open={guideOpen !== null}
        steps={
          guideOpen === 'chat-request'
            ? CHAT_REQUEST_STEPS
            : guideOpen === 'chat-real'
              ? CHAT_REAL_STEPS
              : CHAT_PERSONA_STEPS
        }
        label="대화방 사용법"
        onClose={() => {
          if (guideOpen) markGuideSeen(guideOpen);
          setGuideOpen(null);
        }}
      />
      <header className="chat__header">
        <button className="btn btn--ghost btn--sm" data-tour="chat-back" onClick={onBack} aria-label="뒤로">
          ←
        </button>
        <ProfileAvatar animal={profile.animal} photo={profile.photo} size={36} />
        <div className="chat__who">
          <strong>
            {profile.nickname}
            {profile.age != null && <span className="profile-age">{profile.age}세</span>}
          </strong>
          <span className="small muted">
            {requestReview ? '실제 대화 요청' : isPersona ? '상대의 AI 토키' : realLabel}
          </span>
        </div>
        <button
          className="btn btn--ghost btn--sm chat__icon-btn"
          data-tour="chat-help"
          onClick={() => guideKind && setGuideOpen(guideKind)}
          aria-label="이 화면 사용법 다시 보기"
        >
          ?
        </button>
        <button className="btn btn--ghost btn--sm chat__icon-btn" data-tour="chat-menu" onClick={() => setSheet('menu')} aria-label="메뉴">
          ⋯
        </button>
      </header>

      {/* CLAUDE.md: 토키 대화 중 "AI 토키" 배지를 화면에 고정 노출 */}
      {requestReview && (
        <div className="chat__status chat__status--ai" role="status">
          <span className="pill pill--ai">내 AI 토키</span>
          <span>읽어 보고 정해 주세요</span>
        </div>
      )}
      {!isPersona && (
        <div className="chat__status chat__status--real" role="status">
          <span className="real-badge">{profile.isMock ? '가상 프로필과 대화 중 · 테스트용 응답이에요' : '실제 상대와 대화 중'}</span>
        </div>
      )}
      {requestReview && (
        <div className="chat__body">
          {/* 대화를 보고 정한다: 오른쪽으로 밀면 수락, 왼쪽으로 밀면 거절 (둘러보기의 Yes/No와 같은 방향) */}
          <div
            className={`request-card${dragging ? ' is-dragging' : ''}`}
            data-tour="request-card"
            style={{ transform: `translateX(${dragX}px) rotate(${dragX / 40}deg)` }}
            onPointerDown={(e) => {
              // 이미 끌고 있으면 다른 손가락은 무시한다
              if (pending || sheet || closed || drag.current) return;
              drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, axis: null };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d || d.id !== e.pointerId) return;
              const dx = e.clientX - d.x;
              const dy = e.clientY - d.y;
              if (!d.axis) {
                if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                  d.axis = 'x';
                  e.currentTarget.setPointerCapture?.(e.pointerId);
                  setDragging(true);
                } else if (Math.abs(dy) > 10) {
                  d.axis = 'y';
                }
              }
              if (d.axis === 'x') setDragX(dx);
            }}
            onPointerUp={(e) => {
              if (drag.current?.id === e.pointerId) endDrag(true);
            }}
            onPointerCancel={(e) => {
              if (drag.current?.id === e.pointerId) endDrag(false);
            }}
          >
            {stampDir && (
              <span
                className={`stamp stamp--${stampDir}${stampProgress >= 1 ? ' is-ready' : ''}`}
                style={{ opacity: stampProgress }}
                aria-hidden="true"
              >
                {stampDir === 'yes' ? 'YES' : 'NO'}
              </span>
            )}
            <div
              className="chat__list"
              ref={listRef}
              // 화면 낭독기: 새로 온 메시지를 읽어 준다
              role="log"
              aria-live="polite"
              aria-label="대화 내용"
              onScroll={onListScroll}
            >
              {!talkedWithToki ? (
                // 상대가 토키와 이야기하지 않고 바로 요청했다: '나눈 대화'라고 하지 않는다 (보이는 것은 내 토키의 첫마디뿐)
                <Notice title={`${profile.nickname} 님이 실제 대화를 요청했어요`}>
                  {profile.nickname} 님이 내 <b>AI 토키</b>와 이야기하지 않고 바로 대화를 요청했어요. 아래는 내 토키가 건넨
                  첫마디예요. 수락하면 <b>이 채팅방</b>에서 실제 대화가 시작돼요. 정하기 전에 아래{' '}
                  <b>AI 토키와 대화하기</b>로 {profile.nickname} 님의 AI 토키와 먼저 이야기해 볼 수도 있어요. 그때 내가 쓴
                  말에서 드러난 내 이야기는 내 토키가 배워요.
                </Notice>
              ) : (
                <Notice title={`${profile.nickname} 님이 실제 대화를 요청했어요`}>
                  {profile.nickname} 님이 나의 <b>AI 토키</b>와 나눈 대화예요. AI 토키의 말은 실제 내 생각과 다를
                  수 있어요. 수락하면 <b>이 채팅방</b>에서 실제 대화가 이어져요. 정하기 전에 아래{' '}
                  <b>AI 토키와 대화하기</b>로 {profile.nickname} 님의 AI 토키와 먼저 이야기해 볼 수도 있어요. 그때 내가 쓴
                  말에서 드러난 내 이야기는 내 토키가 배워요.
                </Notice>
              )}
              {/* 이 화면에서는 읽어 볼 대화(상대가 내 토키와 나눈 대화)만 보여 준다. 요청한 사람의 토키와 나눈 대화는 다음 화면에서 */}
              {theirTalk.map(bubble)}
            </div>
          </div>
          {jumpButton}
        </div>
      )}

      {!requestReview && (
      <div className="chat__body">
        <div
          className="chat__list"
          ref={listRef}
          // 화면 낭독기: 새로 온 메시지를 읽어 준다
          role="log"
          aria-live="polite"
          aria-label="대화 내용"
          onScroll={onListScroll}
        >
          {messageList}
        </div>

        {jumpButton}
      </div>

      )}

      {!requestReview && (
      <footer className="chat__footer">
        {closedNotice}
        {syncNotice}
        {isPersona &&
          !closed &&
          (requestReceived ? (
            // 요청한 사람의 AI 토키와 대화하는 화면: 여기서도 언제든 거절하거나 실제 대화로 넘어갈 수 있다
            <div className="request-bar" data-tour="request-bar">
              <button className="btn btn--ghost request-bar__btn" onClick={() => openDecision('decline')} disabled={pending}>
                거절
              </button>
              <button className="btn btn--talk request-bar__btn request-bar__btn--wide" onClick={() => openDecision('accept')} disabled={pending}>
                {realTalkLabel}
              </button>
            </div>
          ) : requestSent ? (
            <button className="btn btn--talk btn--block" data-tour="chat-talk" onClick={() => setSheet('requested')}>
              요청 보냄 · 상대의 수락을 기다리는 중
            </button>
          ) : (
            <button className="btn btn--talk btn--block" data-tour="chat-talk" onClick={() => setSheet('switch')}>
              대화하기
            </button>
          ))}
        {error && (
          <p className="field__help field__help--error" role="alert">
            {error}
          </p>
        )}
        {composer}
      </footer>
      )}

      {requestReview && (
        <footer className="chat__footer">
          {closedNotice}
          {syncNotice}
          {!closed && (
            <>
              <p className="request-bar__hint">{talkedWithToki ? '대화를 읽어 보고, 옆으로 밀거나 버튼으로 정해 주세요' : '옆으로 밀거나 버튼으로 정해 주세요'}</p>
              {/* 정하기 전에 요청한 사람의 AI 토키와 이야기해 볼 수 있다 (최대 8회, 수락 전까지 나만 본다). 하지 않고 바로 정해도 된다 */}
              <button className="btn btn--primary btn--block" data-tour="request-toki" onClick={openToki} disabled={pending}>
                AI 토키와 대화하기
              </button>
              <div className="request-bar" data-tour="request-bar">
                <button className="btn btn--ghost request-bar__btn" onClick={() => openDecision('decline')} disabled={pending}>
                  ← 거절
                </button>
                <button className="btn btn--talk request-bar__btn request-bar__btn--wide" onClick={() => openDecision('accept')} disabled={pending}>
                  {realTalkLabel} →
                </button>
              </div>
            </>
          )}
          {error && (
            <p className="field__help field__help--error" role="alert">
              {error}
            </p>
          )}
        </footer>
      )}

      {survey.sheet}

      <Sheet open={sheet === 'menu'} title="대화방 메뉴" onClose={() => setSheet(null)}>
        <div className="menu-list">
          <button
            className="menu-item menu-item--danger"
            onClick={() => {
              setSheetError(null);
              setSheet('leave');
            }}
          >
            방 나가기
          </button>
          <button className="menu-item menu-item--danger" onClick={() => setSheet('block')}>
            차단하기
          </button>
          <button className="menu-item menu-item--danger" onClick={() => setSheet('report')}>
            신고하기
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

      <Sheet open={sheet === 'switch'} title={`${profile.nickname} 님에게 실제 대화를 요청할까요?`} centerTitle onClose={() => setSheet(null)}>
        {/* CLAUDE.md: AI 토키는 실제 상대와 다를 수 있음 안내 + 실제 대화 전환 시 오프라인 안전 수칙 */}
        <ul className="plain-list">
          {talkedWithToki ? (
            <>
              <li>지금까지는 AI 토키와의 대화였어요. 실제 상대는 토키와 다를 수 있어요.</li>
              <li>새 방이 아닌 이 채팅방에서 이어지며, 지금까지의 토키 대화가 상대에게도 보여요.</li>
              <li>{profile.nickname} 님이 이 대화를 읽어 보고 수락해야 실제 대화가 시작돼요. 수락 전에는 실제 대화로 넘어가지 않아요.</li>
            </>
          ) : (
            <>
              <li>토키와 이야기하지 않고 바로 요청해요. 실제 상대는 AI 토키와 다를 수 있어요.</li>
              <li>새 방이 아닌 이 채팅방에서 이어져요.</li>
              <li>{profile.nickname} 님이 수락해야 실제 대화가 시작돼요. 수락 전에는 실제 대화로 넘어가지 않아요.</li>
            </>
          )}
          {!profile.isMock && (
            <li>
              요청을 받은 {profile.nickname} 님도 정하기 전에 내 AI 토키와 이야기해 볼 수 있어요. 그 대화는 수락한 뒤에 나도
              볼 수 있어요.
            </li>
          )}
        </ul>
        <Notice tone="safe" title="만남 전 안전 수칙">
          <SafetyTipList />
        </Notice>
        <div className="bottom-actions bottom-actions--stack">
          <button className="btn btn--primary btn--block" onClick={confirmSwitch}>
            확인했어요, 실제 대화 요청하기
          </button>
          <button className="btn btn--ghost btn--block" onClick={() => setSheet(null)}>
            {talkedWithToki ? '아직은 토키와 더 이야기할래요' : '먼저 토키와 이야기해 볼래요'}
          </button>
        </div>
      </Sheet>

      <Sheet open={sheet === 'requested'} title="실제 대화를 요청했어요" onClose={() => setSheet(null)}>
        <ul className="plain-list">
          <li>
            {talkedWithToki
              ? `${profile.nickname} 님이 지금까지의 토키 대화를 읽어 보고 수락할지 정해요.`
              : `${profile.nickname} 님이 요청을 보고 수락할지 정해요.`}
          </li>
          <li>수락하면 이 채팅방에서 실제 대화가 시작돼요.</li>
          <li>기다리는 동안에도 AI 토키와 남은 모의 대화를 이어갈 수 있고, 그 대화도 상대에게 보여요.</li>
          {!profile.isMock && (
            <li>{profile.nickname} 님도 정하기 전에 내 AI 토키와 이야기해 볼 수 있어요. 그 대화는 수락한 뒤에 나도 볼 수 있어요.</li>
          )}
          <li>상대가 이번엔 거절하면 이 방은 닫혀요.</li>
          {profile.isMock && <li>테스트용 가상 상대는 잠시 뒤 요청을 수락해요.</li>}
        </ul>
        <button className="btn btn--primary btn--block" onClick={() => setSheet(null)}>
          확인
        </button>
      </Sheet>

      <Sheet open={sheet === 'accept'} title="실제 대화를 시작할까요?" centerTitle onClose={() => setSheet(null)}>
        {/* CLAUDE.md: 전환 알림 + 실제 대화 전환 시 오프라인 안전 수칙 */}
        <ul className="plain-list">
          <li>수락하면 새 방이 아닌 이 채팅방에서 {profile.nickname} 님과 실제 대화가 이어져요.</li>
          <li>지금까지는 내 AI 토키가 대신 이야기했어요. 토키의 말은 실제 나와 다를 수 있어요.</li>
          {myTurns > 0 && <li>내가 {profile.nickname} 님의 AI 토키와 나눈 대화도 수락하면 상대에게 보여요.</li>}
        </ul>
        <Notice tone="safe" title="만남 전 안전 수칙">
          <SafetyTipList />
        </Notice>
        {sheetError && <Notice tone="warn">{sheetError}</Notice>}
        <div className="bottom-actions bottom-actions--stack">
          <button className="btn btn--primary btn--block" onClick={() => void acceptRequest()} disabled={pending}>
            수락하고 대화 시작
          </button>
          <button className="btn btn--ghost btn--block" onClick={() => setSheet(null)}>
            조금 더 읽어 볼게요
          </button>
        </div>
      </Sheet>

      <Sheet open={sheet === 'decline'} title="이번 요청을 거절할까요?" onClose={() => setSheet(null)}>
        <ul className="plain-list">
          <li>이 채팅방이 닫히고, 상대에게는 방이 닫힌 것으로만 보여요.</li>
          <li>닫힌 뒤에는 두 사람 모두 이 대화를 다시 볼 수 없어요.</li>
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
        <ul className="plain-list">
          <li>이 채팅방이 닫히고, 나와 상대 모두 이 대화를 다시 볼 수 없어요.</li>
          <li>나간 뒤에는 되돌릴 수 없어요.</li>
        </ul>
        {sheetError && <Notice tone="warn">{sheetError}</Notice>}
        <div className="bottom-actions bottom-actions--stack">
          <button className="btn btn--danger btn--block" onClick={() => void leaveRoom()} disabled={pending}>
            나가고 둘러보기로 돌아가기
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
  myToki,
}: {
  m: ChatMessage;
  partnerName: string;
  myName: string;
  /** 토키 말일 때: 내 토키가 한 말인지 (상대가 내 토키와 나눈 대화), 아니면 상대의 토키가 한 말 */
  myToki: boolean;
}) {
  if (m.sender === 'system') {
    return (
      <div className={`sys sys--${m.kind ?? 'notice'}`} role={m.kind === 'transition' ? 'status' : undefined}>
        {m.ownerOnly && <span className="sys__private">나만 보기</span>}
        {m.text}
      </div>
    );
  }
  const mine = m.sender === 'me' || (myToki && m.sender === 'persona');
  const hideLabel = mine && m.sender !== 'persona';
  const label =
    m.sender === 'persona'
      ? myToki
        ? '내 AI 토키'
        : `${partnerName}의 AI 토키`
      : m.sender === 'partner'
        ? partnerName
        : myName;
  return (
    <div className={`bubble-row ${mine ? 'bubble-row--me' : 'bubble-row--them'}`}>
      <span className="bubble__label" aria-hidden={hideLabel || undefined}>
        {hideLabel ? '\u00a0' : label}
      </span>
      <div className={`bubble bubble--${m.sender}`}>{m.text}</div>
    </div>
  );
}
