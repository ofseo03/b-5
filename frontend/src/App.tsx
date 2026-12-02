import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ApiError,
  createApi,
  type DailyQuota,
  type PersonaView,
  type Recommendation,
  type RoomView,
  type Session,
} from './api';
import { ChatIcon, HeartIcon, HomeIcon, LogoStar, UserIcon } from './components/icons';
import { Notice } from './components/ui';
import { ChatList } from './screens/ChatList';
import { ChatRoomScreen } from './screens/ChatRoomScreen';
import { Explore } from './screens/Explore';
import { Likes } from './screens/Likes';
import { MyPage } from './screens/MyPage';
import { Onboarding } from './screens/Onboarding';
import { PersonaEditor } from './screens/PersonaEditor';
import { PersonaResult } from './screens/PersonaResult';
import { Questionnaire } from './screens/Questionnaire';
import type { AnimalId } from './types';

type Tab = 'explore' | 'likes' | 'chats' | 'me';
type View =
  | { name: 'loading' }
  | { name: 'onboarding' }
  | { name: 'questions' }
  | { name: 'result' }
  | { name: 'editCard'; back: 'result' | 'me' }
  | { name: 'main'; tab: Tab }
  | { name: 'chat'; roomId: string };

export default function App() {
  const api = useMemo(() => createApi(), []);
  const [session, setSession] = useState<Session | null>(null);
  const [view, setView] = useState<View>({ name: 'loading' });
  const [queue, setQueue] = useState<Recommendation[]>([]);
  const [daily, setDaily] = useState<DailyQuota | null>(null);
  const [rooms, setRooms] = useState<RoomView[]>([]);
  const [hasPassed, setHasPassed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fail = (err: unknown) => {
    if (err instanceof ApiError && err.status === 401) {
      setSession(null);
      setView({ name: 'onboarding' });
      return;
    }
    setError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.');
  };

  useEffect(() => {
    api
      .restore()
      .then((s) => {
        setSession(s);
        // 가입만 하고 질문을 다 마치지 못했다면 이어서 답한다
        setView(s?.persona ? { name: 'main', tab: 'explore' } : s ? { name: 'questions' } : { name: 'onboarding' });
      })
      .catch((err) => {
        setView({ name: 'onboarding' });
        fail(err);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const loadBlocks = useCallback(() => api.listBlocks(), [api]);

  const refresh = useCallback(async () => {
    if (!session?.persona) return;
    try {
      const [q, r] = await Promise.all([api.recommendations(), api.listRooms()]);
      setQueue(q.items);
      setDaily(q.daily);
      setRooms(r);
    } catch (err) {
      fail(err);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, session?.persona]);

  useEffect(() => {
    if (view.name === 'main') void refresh();
  }, [view, refresh]);

  // 상대가 실제 대화를 시작하면 대화방 목록에 새 방이 생긴다
  useEffect(
    () =>
      api.subscribe((e) => {
        if (view.name === 'main') void api.listRooms().then(setRooms).catch(() => {});
        void e;
      }),
    [api, view.name],
  );

  const handleOnboarding = async (nickname: string, animal: AnimalId, password: string) => {
    const user = await api.signUp(nickname, animal, password);
    setSession({ user, persona: null });
    setView({ name: 'questions' });
  };

  const handleLogin = async (nickname: string, password: string) => {
    const s = await api.login(nickname, password);
    setSession(s);
    setView(s.persona ? { name: 'main', tab: 'explore' } : { name: 'questions' });
  };

  const handlePersona = (persona: PersonaView) => {
    setSession((s) => (s ? { ...s, persona } : s));
    setView({ name: 'result' });
  };

  const onboardingScreen = <Onboarding onDone={handleOnboarding} onLogin={handleLogin} accounts={api.accounts} />;

  const handleSwipe = async (profileId: string, liked: boolean) => {
    try {
      const room = await api.swipe(profileId, liked);
      if (!liked) setHasPassed(true);
      setQueue((q) => q.filter((x) => x.profile.id !== profileId));
      setDaily((d) => (d ? { ...d, used: d.used + 1, remaining: Math.max(0, d.remaining - 1) } : d));
      if (room) setView({ name: 'chat', roomId: room.id });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'daily_limit') {
        setQueue([]);
        setDaily((d) => (d ? { ...d, used: d.limit, remaining: 0 } : d));
        return;
      }
      fail(err);
    }
  };

  const handleReset = async () => {
    try {
      await api.deleteAll();
    } catch (err) {
      fail(err);
    }
    setSession(null);
    setQueue([]);
    setRooms([]);
    setView({ name: 'onboarding' });
  };

  let content: ReactNode;
  switch (view.name) {
    case 'loading':
      content = (
        <main className="screen screen--center">
          <p className="center muted">불러오는 중…</p>
        </main>
      );
      break;
    case 'onboarding':
      content = onboardingScreen;
      break;
    case 'questions':
      content = (
        <Questionnaire
          start={() => api.startOnboarding()}
          answer={(a) => api.answerOnboarding(a)}
          onDone={handlePersona}
          onBack={session?.persona ? () => setView({ name: 'main', tab: 'me' }) : undefined}
        />
      );
      break;
    case 'result':
      content =
        session?.persona ? (
          <PersonaResult
            user={session.user}
            persona={session.persona}
            onContinue={() => setView({ name: 'main', tab: 'explore' })}
            onRetry={() => setView({ name: 'questions' })}
            onEdit={() => setView({ name: 'editCard', back: 'result' })}
          />
        ) : null;
      break;
    case 'editCard': {
      const back = view.back;
      const goBack = () => setView(back === 'result' ? { name: 'result' } : { name: 'main', tab: 'me' });
      content = session?.persona ? (
        <PersonaEditor
          user={session.user}
          persona={session.persona}
          onSave={(card) => api.updatePersona(card)}
          onDone={(persona) => {
            setSession((s) => (s ? { ...s, persona } : s));
            setNotice('카드를 고쳤어요.');
            goBack();
          }}
          onCancel={goBack}
        />
      ) : null;
      break;
    }
    case 'chat':
      content = session ? (
        <ChatRoomScreen
          api={api}
          roomId={view.roomId}
          myNickname={session.user.nickname}
          onBack={() => setView({ name: 'main', tab: 'chats' })}
          onBlocked={(message) => {
            setNotice(message);
            setView({ name: 'main', tab: 'explore' });
          }}
          onLeave={async () => {
            try {
              await api.leave(view.roomId);
            } catch (err) {
              fail(err);
            }
            setView({ name: 'main', tab: 'explore' });
          }}
        />
      ) : null;
      break;
    case 'main': {
      if (!session?.persona) {
        content = onboardingScreen;
        break;
      }
      const tab = view.tab;
      content = (
        <div className="main">
          {tab === 'explore' && (
            <Explore
              api={api}
              onBlocked={(profileId, message) => {
                setQueue((q) => q.filter((x) => x.profile.id !== profileId));
                setNotice(message);
              }}
              queue={queue}
              daily={daily}
              onSwipe={handleSwipe}
              hasPassed={hasPassed}
              onResetPassed={async () => {
                await api.resetPassed().catch(fail);
                setHasPassed(false);
                void refresh();
              }}
            />
          )}
          {tab === 'likes' && (
            <>
              <header className="brandbar">
                <LogoStar size={30} />
                <span className="brandbar__name">B-Five</span>
              </header>
              <Likes
                rooms={rooms}
                onOpenRoom={(id) => setView({ name: 'chat', roomId: id })}
                loadBlocks={loadBlocks}
                onUnblock={async (id) => {
                  await api.unblock(id);
                  void refresh();
                }}
                onResetPassed={async () => {
                  await api.resetPassed().catch(fail);
                  setHasPassed(false);
                  setView({ name: 'main', tab: 'explore' });
                }}
              />
            </>
          )}
          {tab === 'chats' && <ChatList rooms={rooms} onOpen={(id) => setView({ name: 'chat', roomId: id })} />}
          {tab === 'me' && (
            <MyPage
              user={session.user}
              persona={session.persona}
              mode={api.mode}
              onRetakeQuestions={() => setView({ name: 'questions' })}
              onEdit={() => setView({ name: 'editCard', back: 'me' })}
              onChangePassword={(current, next) => api.changePassword(current, next)}
              loadBlocks={loadBlocks}
              onUnblock={async (id) => {
                await api.unblock(id);
                void refresh();
              }}
              onReset={handleReset}
            />
          )}
          <nav className="tabbar" aria-label="주요 메뉴">
            {(
              [
                ['explore', HomeIcon, '둘러보기'],
                ['likes', HeartIcon, '좋아요'],
                ['chats', ChatIcon, '대화방'],
                ['me', UserIcon, '내 카드'],
              ] as const
            ).map(([id, Icon, label]) => (
              <button
                key={id}
                className={`tabbar__item${tab === id ? ' is-active' : ''}`}
                aria-current={tab === id ? 'page' : undefined}
                onClick={() => setView({ name: 'main', tab: id })}
              >
                <Icon size={26} filled={tab === id && id !== 'chats'} />
                <span className="tabbar__label">{label}</span>
                {id === 'chats' && rooms.length > 0 && <i className="tabbar__dot">{rooms.length}</i>}
              </button>
            ))}
          </nav>
        </div>
      );
      break;
    }
  }

  return (
    <div className="app">
      {error && (
        <div className="app-error" role="alert">
          <Notice tone="warn">
            {error}{' '}
            <button className="link-btn" onClick={() => setError(null)}>
              닫기
            </button>
          </Notice>
        </div>
      )}
      {notice && (
        <div className="app-error" role="status">
          <Notice tone="safe">
            {notice}{' '}
            <button className="link-btn" onClick={() => setNotice(null)}>
              닫기
            </button>
          </Notice>
        </div>
      )}
      {content}
    </div>
  );
}
