import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { MOCK_PROFILES, getMockProfile } from './data/mockProfiles';
import { createRoom } from './lib/chatRoom';
import { uid } from './lib/id';
import { buildQueue, canResetPassed, pushUndo, shuffleDeck } from './lib/deck';
import { buildPersona } from './lib/persona';
import { personaGreeting } from './lib/personaChat';
import { EMPTY_STATE, clearState, loadState, saveState, type AppState } from './lib/storage';
import { ChatList } from './screens/ChatList';
import { ChatRoomScreen } from './screens/ChatRoomScreen';
import { Explore } from './screens/Explore';
import { MyPage } from './screens/MyPage';
import { Onboarding } from './screens/Onboarding';
import { PersonaResult } from './screens/PersonaResult';
import { Questionnaire } from './screens/Questionnaire';
import type { AnimalId, Answer, ChatRoom } from './types';

type Tab = 'explore' | 'chats' | 'me';
type View =
  | { name: 'onboarding' }
  | { name: 'questions' }
  | { name: 'result' }
  | { name: 'main'; tab: Tab }
  | { name: 'chat'; roomId: string };

export default function App() {
  const [state, setState] = useState<AppState>(() => loadState());
  const [draft, setDraft] = useState<{ nickname: string; animal: AnimalId } | null>(null);
  const [view, setView] = useState<View>(() =>
    loadState().user ? { name: 'main', tab: 'explore' } : { name: 'onboarding' },
  );

  useEffect(() => saveState(state), [state]);

  // 예전에 저장된 상태처럼 순서가 없으면 한 번 섞어 둔다
  useEffect(() => {
    if (state.user && state.order.length === 0) {
      const persona = state.user.persona;
      setState((s) => ({ ...s, order: shuffleDeck(persona, MOCK_PROFILES) }));
    }
  }, [state.user, state.order.length]);

  const queue = useMemo(() => {
    if (!state.user) return [];
    return buildQueue(
      state.user.persona,
      MOCK_PROFILES,
      state.order,
      state.swiped.map((s) => s.profileId),
    );
  }, [state.user, state.order, state.swiped]);

  const passedCount = state.swiped.filter((s) => !s.liked).length;
  const resetAvailable = canResetPassed({
    passedCount,
    passesSinceReset: state.passesSinceReset,
    queue,
  });

  const updateRoom = useCallback((roomId: string, fn: (r: ChatRoom) => ChatRoom) => {
    setState((s) => ({ ...s, rooms: s.rooms.map((r) => (r.id === roomId ? fn(r) : r)) }));
  }, []);

  const handleOnboarding = (nickname: string, animal: AnimalId) => {
    setDraft({ nickname, animal });
    setView({ name: 'questions' });
  };

  const handleAnswers = (answers: Answer[]) => {
    const base = draft ?? (state.user ? { nickname: state.user.nickname, animal: state.user.animal } : null);
    if (!base) return setView({ name: 'onboarding' });
    const persona = buildPersona(answers);
    setState((s) => ({
      ...s,
      user: { id: s.user?.id ?? uid('user'), ...base, persona, createdAt: Date.now() },
      // 페르소나가 바뀌면 일치도도 바뀌므로 순서를 새로 섞는다
      order: shuffleDeck(persona, MOCK_PROFILES),
    }));
    setView({ name: 'result' });
  };

  const handleSwipe = (profileId: string, liked: boolean) => {
    if (!liked) {
      setState((s) => ({
        ...s,
        swiped: [...s.swiped, { profileId, liked }],
        undo: pushUndo(s.undo, profileId),
        passesSinceReset: s.passesSinceReset + 1,
      }));
      return;
    }
    const existing = state.rooms.find((r) => r.partnerId === profileId);
    const partner = getMockProfile(profileId);
    // 대화를 시작하면 페르소나가 먼저 인사한다
    const room =
      existing ??
      createRoom(profileId, Date.now(), partner ? personaGreeting(partner, state.rooms.length) : undefined);
    setState((s) => ({
      ...s,
      swiped: [...s.swiped, { profileId, liked }],
      rooms: existing ? s.rooms : [...s.rooms, room],
    }));
    setView({ name: 'chat', roomId: room.id });
  };

  /** 가장 최근에 넘긴(No) 프로필을 다시 맨 앞으로 가져온다 */
  const handleUndo = () => {
    setState((s) => {
      const last = s.undo[s.undo.length - 1];
      if (!last) return s;
      const index = s.swiped.map((x) => x.profileId === last && !x.liked).lastIndexOf(true);
      return {
        ...s,
        swiped: index >= 0 ? s.swiped.filter((_, i) => i !== index) : s.swiped,
        undo: s.undo.slice(0, -1),
        order: [last, ...s.order.filter((id) => id !== last)],
        passesSinceReset: Math.max(0, s.passesSinceReset - 1),
      };
    });
  };

  /** 넘긴(No) 프로필을 다시 볼 수 있게 하고 순서를 새로 섞는다. Yes로 대화를 시작한 프로필은 그대로 둔다 */
  const handleResetPassed = () => {
    setState((s) => ({
      ...s,
      swiped: s.swiped.filter((x) => x.liked),
      undo: [],
      passesSinceReset: 0,
      order: s.user ? shuffleDeck(s.user.persona, MOCK_PROFILES) : s.order,
    }));
  };

  const handleLeave = (roomId: string) => {
    setState((s) => ({ ...s, rooms: s.rooms.filter((r) => r.id !== roomId) }));
    setView({ name: 'main', tab: 'explore' });
  };

  const handleReset = () => {
    clearState();
    setState(EMPTY_STATE);
    setDraft(null);
    setView({ name: 'onboarding' });
  };

  let content: ReactNode;
  switch (view.name) {
    case 'onboarding':
      content = <Onboarding onDone={handleOnboarding} />;
      break;
    case 'questions':
      content = (
        <Questionnaire
          onDone={handleAnswers}
          onBack={() => setView(state.user ? { name: 'main', tab: 'me' } : { name: 'onboarding' })}
        />
      );
      break;
    case 'result':
      content = state.user ? (
        <PersonaResult
          user={state.user}
          onContinue={() => {
            setState((s) => (s.user ? { ...s, user: { ...s.user, aiConfirmedAt: Date.now() } } : s));
            setView({ name: 'main', tab: 'explore' });
          }}
          onRetry={() => setView({ name: 'questions' })}
        />
      ) : null;
      break;
    case 'chat': {
      const room = state.rooms.find((r) => r.id === view.roomId);
      content =
        room && state.user ? (
          <ChatRoomScreen
            room={room}
            myNickname={state.user.nickname}
            onUpdate={updateRoom}
            onBack={() => setView({ name: 'main', tab: 'chats' })}
            onLeave={handleLeave}
          />
        ) : (
          <ChatList rooms={state.rooms} onOpen={(id) => setView({ name: 'chat', roomId: id })} />
        );
      break;
    }
    case 'main': {
      if (!state.user) {
        content = <Onboarding onDone={handleOnboarding} />;
        break;
      }
      // 토키가 AI로 만든 캐릭터라는 안내를 아직 확인하지 않았다면 (예전 버전 사용자 포함) 먼저 확인받는다
      if (!state.user.aiConfirmedAt) {
        content = (
          <PersonaResult
            user={state.user}
            onContinue={() =>
              setState((s) => (s.user ? { ...s, user: { ...s.user, aiConfirmedAt: Date.now() } } : s))
            }
            onRetry={() => setView({ name: 'questions' })}
          />
        );
        break;
      }
      const tab = view.tab;
      content = (
        <div className="main">
          {tab === 'explore' && (
            <Explore
              queue={queue}
              onSwipe={handleSwipe}
              undoCount={state.undo.length}
              onUndo={handleUndo}
              canResetPassed={resetAvailable}
              passedCount={passedCount}
              onResetPassed={handleResetPassed}
            />
          )}
          {tab === 'chats' && (
            <ChatList rooms={state.rooms} onOpen={(id) => setView({ name: 'chat', roomId: id })} />
          )}
          {tab === 'me' && (
            <MyPage
              user={state.user}
              onRetakeQuestions={() => setView({ name: 'questions' })}
              onReset={handleReset}
            />
          )}
          <nav className="tabbar" aria-label="주요 메뉴">
            {(
              [
                ['explore', '🐾', '둘러보기'],
                ['chats', '💬', '대화방'],
                ['me', '🪪', '내 카드'],
              ] as const
            ).map(([id, icon, label]) => (
              <button
                key={id}
                className={`tabbar__item${tab === id ? ' is-active' : ''}`}
                aria-current={tab === id ? 'page' : undefined}
                onClick={() => setView({ name: 'main', tab: id })}
              >
                <span aria-hidden>{icon}</span>
                {label}
                {id === 'chats' && state.rooms.length > 0 && <i className="tabbar__dot">{state.rooms.length}</i>}
              </button>
            ))}
          </nav>
        </div>
      );
      break;
    }
  }

  return <div className="app">{content}</div>;
}
