import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { MOCK_PROFILES } from './data/mockProfiles';
import { createRoom } from './lib/chatRoom';
import { uid } from './lib/id';
import { rankProfiles } from './lib/matching';
import { buildPersona } from './lib/persona';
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

  const queue = useMemo(() => {
    if (!state.user) return [];
    return rankProfiles(
      state.user.persona,
      MOCK_PROFILES,
      state.swiped.map((s) => s.profileId),
    );
  }, [state.user, state.swiped]);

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
    }));
    setView({ name: 'result' });
  };

  const handleSwipe = (profileId: string, liked: boolean) => {
    if (!liked) {
      setState((s) => ({ ...s, swiped: [...s.swiped, { profileId, liked }] }));
      return;
    }
    const existing = state.rooms.find((r) => r.partnerId === profileId);
    const room = existing ?? createRoom(profileId);
    setState((s) => ({
      ...s,
      swiped: [...s.swiped, { profileId, liked }],
      rooms: existing ? s.rooms : [...s.rooms, room],
    }));
    setView({ name: 'chat', roomId: room.id });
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
          onContinue={() => setView({ name: 'main', tab: 'explore' })}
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
      const tab = view.tab;
      content = (
        <div className="main">
          {tab === 'explore' && (
            <Explore
              queue={queue}
              onSwipe={handleSwipe}
              hasPassed={state.swiped.some((s) => !s.liked)}
              onResetPassed={() => setState((s) => ({ ...s, swiped: s.swiped.filter((x) => x.liked) }))}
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
