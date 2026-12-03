import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, createApi, type Recommendation, type DailyQuota, type RoomView, type Session } from './api';
import { Notice } from './components/ui';
import { ScreenTransition, type TrDir } from './components/Transition';
import { ChatList } from './screens/ChatList';
import { ChatRoomScreen } from './screens/ChatRoomScreen';
import { resetExploreGuide } from './lib/guide';
import { clearReadRooms } from './lib/unread';
import { Explore } from './screens/Explore';
import { MyPage } from './screens/MyPage';
import { Onboarding } from './screens/Onboarding';
import { PersonaEditor } from './screens/PersonaEditor';
import { Questionnaire } from './screens/Questionnaire';
import type { AnimalId, PersonaCard } from './types';

type Tab = 'explore' | 'chats' | 'me';
type View =
  | { name: 'loading' }
  | { name: 'onboarding' }
  | { name: 'questions' }
  | { name: 'main'; tab: Tab }
  | { name: 'editCard' }
  | { name: 'chat'; roomId: string };

/** 뷰 전환 방향: 온보딩 → 질문 → 메인 → 채팅방 순서의 push/pop */
const VIEW_ORDER: Record<string, number> = {
  onboarding: 0,
  questions: 1,
  main: 2,
  editCard: 3,
  chat: 3,
};

function viewDirOf(from: string, to: string): TrDir {
  if (from === 'loading' || to === 'loading') return 'fade';
  const a = VIEW_ORDER[from];
  const b = VIEW_ORDER[to];
  if (a === undefined || b === undefined) return 'fade';
  if (from === 'main' && to === 'questions') return 'forward'; // 페르소나 다시 답변
  return b > a ? 'forward' : 'back';
}

/** 탭 전환 방향: 위로 스와이프=마이(from-bottom), 아래로=채팅(from-top) */
function tabDirOf(from: string, to: string): TrDir {
  if (from === to) return 'fade';
  if (to === 'me') return 'up';
  if (to === 'chats') return 'down';
  return from === 'me' ? 'up-back' : 'down-back'; // 둘러보기로 복귀(pop)
}

export default function App() {
  const api = useMemo(() => createApi(), []);
  const [session, setSession] = useState<Session | null>(null);
  const [view, setView] = useState<View>({ name: 'loading' });
  const [queue, setQueue] = useState<Recommendation[]>([]);
  const [rooms, setRooms] = useState<RoomView[]>([]);
  const [hasPassed, setHasPassed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 처리 결과 알림 (신고·차단·요청 거절 등) */
  const [notice, setNotice] = useState<string | null>(null);
  /** 오늘 남은 프로필 수 (서버 하루 제한) */
  const [daily, setDaily] = useState<DailyQuota | null>(null);
  const [myStatus, setMyStatus] = useState('');
  const swipingIds = useRef(new Set<string>());

  useEffect(() => {
    void api
      .getStatus()
      .then(setMyStatus)
      .catch(() => undefined);
  }, [api]);

  const handleSetStatus = async (text: string) => {
    await api.setStatus(text);
    setMyStatus(text);
  };

  const fail = (err: unknown) => {
    if (err instanceof ApiError && err.status === 401) {
      setSession(null);
      setView({ name: 'onboarding' });
      // 다른 기기에서 비밀번호를 바꿔 로그아웃된 경우에는 이유를 알려 준다
      if (err.code === 'session_expired') setError(err.message);
      return;
    }
    setError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.');
  };

  useEffect(() => {
    api
      .restore()
      .then((s) => {
        setSession(s);
        setView(s?.persona ? { name: 'main', tab: 'explore' } : { name: 'onboarding' });
      })
      .catch((err) => {
        setView({ name: 'onboarding' });
        fail(err);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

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

  const handleSignUp = async (nickname: string, animal: AnimalId, password: string) => {
    const user = await api.signUp(nickname, animal, password);
    setHasPassed(false);
    setMyStatus('');
    setSession({ user, persona: null });
    setView({ name: 'questions' });
  };

  const handleLogin = async (nickname: string, password: string) => {
    const s = await api.login(nickname, password);
    setHasPassed(false);
    void api
      .getStatus()
      .then(setMyStatus)
      .catch(() => setMyStatus(''));
    setSession(s);
    setView(s.persona ? { name: 'main', tab: 'explore' } : { name: 'questions' });
  };

  const handleAnswers = async (persona: PersonaCard) => {
    setSession((s) => (s ? { ...s, persona } : s));
  };

  const handleSwipe = async (profileId: string, liked: boolean): Promise<boolean> => {
    if (swipingIds.current.has(profileId)) return false;
    swipingIds.current.add(profileId);
    try {
      const room = await api.swipe(profileId, liked);
      if (!liked) setHasPassed(true);
      setQueue((q) => q.filter((x) => x.profile.id !== profileId));
      setDaily((d) => (d ? { ...d, used: d.used + 1, remaining: Math.max(0, d.remaining - 1) } : d));
      if (room) setView({ name: 'chat', roomId: room.id });
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'daily_limit') {
        setQueue([]);
        setDaily((d) => (d ? { ...d, used: d.limit, remaining: 0 } : d));
        return false;
      }
      fail(err);
      return false;
    } finally {
      swipingIds.current.delete(profileId);
    }
  };

  const handleReset = async () => {
    try {
      await api.deleteAll();
    } catch (err) {
      fail(err);
    }
    resetExploreGuide(); // 새로 시작하면 둘러보기 가이드도 다시 보여준다
    clearReadRooms();
    setSession(null);
    setQueue([]);
    setRooms([]);
    setMyStatus('');
    setHasPassed(false);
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
      content = <Onboarding onSignUp={handleSignUp} onLogin={handleLogin} />;
      break;
    case 'questions':
      content = session ? (
        <Questionnaire
          api={api}
          animal={session.user.animal}
          nickname={session.user.nickname}
          onDone={handleAnswers}
          onBack={() => setView(session?.persona ? { name: 'main', tab: 'me' } : { name: 'onboarding' })}
          onContinue={() => setView({ name: 'main', tab: 'explore' })}
        />
      ) : null;
      break;
    case 'editCard':
      content = session?.persona ? (
        <PersonaEditor
          user={session.user}
          persona={{ ...session.persona, intro: myStatus }}
          onSave={(card) => api.updatePersona(card)}
          onDone={(card) => {
            const { intro, ...persona } = card;
            setSession((s) => (s ? { ...s, persona } : s));
            setMyStatus(intro);
            setNotice('카드를 고쳤어요.');
            setView({ name: 'main', tab: 'me' });
          }}
          onCancel={() => setView({ name: 'main', tab: 'me' })}
        />
      ) : null;
      break;
    case 'chat':
      content = session ? (
        <ChatRoomScreen
          api={api}
          roomId={view.roomId}
          myNickname={session.user.nickname}
          onBack={() => setView({ name: 'main', tab: 'chats' })}
          onLeave={async () => {
            try {
              await api.leave(view.roomId);
            } catch (err) {
              fail(err);
            }
            setView({ name: 'main', tab: 'explore' });
          }}
          onClosed={(message) => {
            setNotice(message);
            setView({ name: 'main', tab: 'chats' });
          }}
        />
      ) : null;
      break;
    case 'main': {
      if (!session?.persona) {
        content = <Onboarding onSignUp={handleSignUp} onLogin={handleLogin} />;
        break;
      }
      const tab = view.tab;
      content = (
        <div className="main">
          <ScreenTransition changeKey={tab} dirOf={tabDirOf}>
          {tab === 'explore' && (
            <Explore
              api={api}
              daily={daily}
              onBlocked={(profileId, message) => {
                setQueue((q) => q.filter((x) => x.profile.id !== profileId));
                setNotice(message);
              }}
              queue={queue}
              rooms={rooms}
              me={session ? { nickname: session.user.nickname, animal: session.user.animal, status: myStatus } : null}
              onSwipe={handleSwipe}
              hasPassed={hasPassed}
              onResetPassed={async () => {
                await api.resetPassed().catch(fail);
                setHasPassed(false);
                void refresh();
              }}
              onSwipeUp={() => setView({ name: 'main', tab: 'me' })}
              onSwipeDown={() => setView({ name: 'main', tab: 'chats' })}
            />
          )}
          {tab === 'chats' && (
            <ChatList
              rooms={rooms}
              exploreProfile={queue[0]?.profile ?? null}
              onOpen={(id) => setView({ name: 'chat', roomId: id })}
              onBack={() => setView({ name: 'main', tab: 'explore' })}
            />
          )}
          {tab === 'me' && (
            <MyPage
              nickname={session.user.nickname}
              animal={session.user.animal}
              status={myStatus}
              exploreProfile={queue[0]?.profile ?? null}
              onSetStatus={handleSetStatus}
              onBack={() => setView({ name: 'main', tab: 'explore' })}
              onRetakeQuestions={() => setView({ name: 'questions' })}
              onReset={handleReset}
              onEditCard={() => setView({ name: 'editCard' })}
              accounts={api.mode === 'remote'}
              onChangePassword={(current, next) => api.changePassword(current, next)}
              loadBlocks={() => api.listBlocks()}
              onUnblock={async (id) => {
                await api.unblock(id);
                void refresh();
              }}
            />
          )}
          </ScreenTransition>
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
      <ScreenTransition changeKey={view.name} dirOf={viewDirOf}>
        {content}
      </ScreenTransition>
    </div>
  );
}
