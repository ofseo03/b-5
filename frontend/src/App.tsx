import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, createApi, type Recommendation, type DailyQuota, type RoomView, type Session } from './api';
import { Notice } from './components/ui';
import { ScreenTransition, type TrDir } from './components/Transition';
import { ChatList } from './screens/ChatList';
import { ChatRoomScreen } from './screens/ChatRoomScreen';
import { resetGuides } from './lib/guide';
import { deferProfile, orderWithDeferred } from './lib/queue';
import { clearReadRooms } from './lib/unread';
import { AdminSurvey } from './screens/AdminSurvey';
import { Explore } from './screens/Explore';
import { useSurvey } from './components/SurveySheet';
import { MyPage } from './screens/MyPage';
import { Onboarding } from './screens/Onboarding';
import { PersonaCreate } from './screens/PersonaCreate';
import { PersonaOpener } from './screens/PersonaOpener';
import { Questionnaire } from './screens/Questionnaire';
import type { Gender } from './types';

type Tab = 'explore' | 'chats' | 'me';
type View =
  | { name: 'loading' }
  | { name: 'onboarding' }
  | { name: 'create' }
  | { name: 'questions' }
  | { name: 'opener' }
  | { name: 'main'; tab: Tab }
  /** 관리자 모드: 비밀번호를 넣으면 설문 결과를 한 번 보여 준다 */
  | { name: 'admin' }
  | { name: 'chat'; roomId: string };

/** 로그인·복원 뒤 갈 곳: 토키가 없으면 '토키 만들기' 화면(fallback), 첫마디를 아직 안 썼으면 첫마디 쓰기 */
function homeOf(s: Session | null, fallback: View): View {
  if (!s?.hasPersona) return fallback;
  return s.hasOpener ? { name: 'main', tab: 'explore' } : { name: 'opener' };
}

/** 뷰 전환 방향: 온보딩 → 질문 → 메인 → 채팅방 순서의 push/pop */
const VIEW_ORDER: Record<string, number> = {
  onboarding: 0,
  create: 0.5,
  questions: 1,
  opener: 1.5,
  main: 2,
  chat: 3,
  admin: 3,
};

function viewDirOf(from: string, to: string): TrDir {
  if (from === 'loading' || to === 'loading') return 'fade';
  const a = VIEW_ORDER[from];
  const b = VIEW_ORDER[to];
  if (a === undefined || b === undefined) return 'fade';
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
  const swipingIds = useRef(new Set<string>());
  /** '조금 더 고민할게요'로 미룬 프로필 (미룬 순서). 목록을 새로 받아도 맨 뒤에 둔다 */
  const deferredIds = useRef<string[]>([]);
  /** 설문 (불확실성 감소 이론 A/B 실험): 띄울 단계면 바텀시트를 띄우고 끝나면 다음 화면으로 */
  const survey = useSurvey(api);
  /** 설문 실험 그룹. A·없음: 토키와 먼저 대화, B: 바로 실제 대화 */
  const group = session?.user.group ?? null;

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
        // 로그인은 돼 있는데 토키가 아직 없으면 '토키 만들기' 화면부터
        setView(s ? homeOf(s, { name: 'create' }) : { name: 'onboarding' });
      })
      .catch((err) => {
        setView({ name: 'onboarding' });
        fail(err);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const refresh = useCallback(async () => {
    if (!session?.hasPersona) return;
    try {
      const [q, r] = await Promise.all([api.recommendations(), api.listRooms()]);
      setQueue(orderWithDeferred(q.items, deferredIds.current));
      setDaily(q.daily);
      setRooms(r);
    } catch (err) {
      fail(err);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, session?.hasPersona]);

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

  /**
   * 회원가입: 계정만 만들고 바로 토키 질문으로 넘어가지 않는다.
   * 로그아웃 상태로 두고 로그인 화면으로 보낸다 (Onboarding이 로그인 단계로 바꾼다).
   * 로그인하면 '토키 만들기' 화면에서 시작한다.
   */
  const handleSignUp = async (nickname: string, photo: string, password: string, gender: Gender) => {
    await api.signUp(nickname, photo, password, gender);
    api.logout();
    resetGuides(); // 새로 가입하면 사용법 가이드를 처음부터 보여 준다
    setHasPassed(false);
    deferredIds.current = [];
    setSession(null);
  };

  /** 로그아웃: 이 기기에서만 나간다 (계정은 그대로). 첫 화면으로 */
  const handleLogout = () => {
    api.logout();
    setSession(null);
    setView({ name: 'onboarding' });
  };

  const handleLogin = async (nickname: string, password: string) => {
    const s = await api.login(nickname, password);
    setHasPassed(false);
    deferredIds.current = [];
    setSession(s);
    setView(homeOf(s, { name: 'create' }));
  };

  const handleAnswers = async () => {
    setSession((s) => (s ? { ...s, hasPersona: true } : s));
  };

  /** '조금 더 고민할게요': 넘긴 것으로 기록하지 않고, 그 프로필을 맨 뒤로 보내 다음 프로필을 보여 준다 */
  const handleDefer = (profileId: string) => {
    deferredIds.current = deferProfile(deferredIds.current, profileId);
    setQueue((q) => orderWithDeferred(q, deferredIds.current));
  };

  const handleSwipe = async (profileId: string, liked: boolean): Promise<boolean> => {
    if (swipingIds.current.has(profileId)) return false;
    swipingIds.current.add(profileId);
    try {
      const room = await api.swipe(profileId, liked);
      if (!liked) setHasPassed(true);
      setQueue((q) => q.filter((x) => x.profile.id !== profileId));
      setDaily((d) => (d ? { ...d, used: d.used + 1, remaining: Math.max(0, d.remaining - 1) } : d));
      if (room) {
        // A그룹: 토키 채팅이 열리기 전에 사전 설문 / B그룹: 실제 채팅방으로 가기 전에 사후 설문
        // (처음 3번의 매칭이 아니거나 이미 답했으면 띄우지 않고 바로 간다)
        await survey.ask(room.id, group === 'B' ? 'post' : 'pre');
        setView({ name: 'chat', roomId: room.id });
      }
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
    resetGuides(); // 새로 시작하면 사용법 가이드도 다시 보여 준다
    clearReadRooms();
    deferredIds.current = [];
    setSession(null);
    setQueue([]);
    setRooms([]);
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
    case 'create':
      content = session ? (
        <PersonaCreate
          nickname={session.user.nickname}
          animal={session.user.animal}
          photo={session.user.photo}
          onStart={() => setView({ name: 'questions' })}
          onLogout={handleLogout}
        />
      ) : null;
      break;
    case 'questions':
      content = session ? (
        <Questionnaire
          api={api}
          animal={session.user.animal}
          photo={session.user.photo}
          nickname={session.user.nickname}
          onDone={handleAnswers}
          onBack={() => setView(session?.hasPersona ? { name: 'main', tab: 'me' } : { name: 'create' })}
          onContinue={() => setView(session?.hasOpener ? { name: 'main', tab: 'explore' } : { name: 'opener' })}
        />
      ) : null;
      break;
    case 'opener':
      content = session ? (
        <PersonaOpener
          api={api}
          animal={session.user.animal}
          photo={session.user.photo}
          nickname={session.user.nickname}
          onDone={() => {
            setSession((s) => (s ? { ...s, hasOpener: true } : s));
            setView({ name: 'main', tab: 'explore' });
          }}
        />
      ) : null;
      break;
    case 'admin':
      // 닫으면 마이로 돌아가고 화면이 사라지므로, 다음에는 비밀번호를 다시 넣어야 한다
      content = <AdminSurvey api={api} onExit={() => setView({ name: 'main', tab: 'me' })} />;
      break;
    case 'chat':
      content = session ? (
        <ChatRoomScreen
          api={api}
          roomId={view.roomId}
          myNickname={session.user.nickname}
          group={group}
          onBack={() => setView({ name: 'main', tab: 'chats' })}
          onClose={() => setView({ name: 'main', tab: 'explore' })}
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
      if (!session?.hasPersona) {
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
              me={session ? { nickname: session.user.nickname, animal: session.user.animal, photo: session.user.photo } : null}
              group={group}
              onSwipe={handleSwipe}
              onDefer={handleDefer}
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
          photo={session.user.photo}
              exploreProfile={queue[0]?.profile ?? null}
              introApi={api}
              onBack={() => setView({ name: 'main', tab: 'explore' })}
              onReset={handleReset}
              onAdmin={() => setView({ name: 'admin' })}
              onReplayGuide={() => {
                // 모든 화면 가이드를 다시 켜고, 둘러보기에서 연습 카드부터 시작한다
                resetGuides();
                setView({ name: 'main', tab: 'explore' });
              }}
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
      {survey.sheet}
    </div>
  );
}
