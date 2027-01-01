import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, createApi, type Recommendation, type DailyQuota, type RoomView, type Session } from './api';
import { Notice } from './components/ui';
import { Ambience } from './components/Ambience';
import { ScreenTransition, type TrDir } from './components/Transition';
import { ChatList } from './screens/ChatList';
import { setOutboxOwner } from './lib/outbox';
import { ChatRoomScreen } from './screens/ChatRoomScreen';
import { resetGuides } from './lib/guide';
import { deferProfile, orderWithDeferred } from './lib/queue';
import { clearReadRooms } from './lib/unread';
import { initTheme } from './lib/theme';
import { AdminSurvey } from './screens/AdminSurvey';
import { Explore } from './screens/Explore';
import { MyPage } from './screens/MyPage';
import { Onboarding } from './screens/Onboarding';
import { PersonaOpener } from './screens/PersonaOpener';
import { AgeGate } from './screens/AgeGate';
import { PersonaCreate } from './screens/PersonaCreate';
import { Questionnaire } from './screens/Questionnaire';
import type { Gender } from './types';

type Tab = 'explore' | 'chats' | 'me';
type View =
  /** failed: 로그인 상태를 확인하지 못했다 (연결 문제). 로그인 화면으로 보내지 않고 다시 시도하게 한다 */
  | { name: 'loading'; failed?: string }
  | { name: 'onboarding' }
  | { name: 'create' }
  | { name: 'questions' }
  | { name: 'opener' }
  | { name: 'main'; tab: Tab }
  /** 관리자 모드: 비밀번호를 넣으면 설문 결과와 안전 기록을 한 번 보여 준다 */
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
  // 계정이 바뀌거나 로그아웃하면 보내려고 줄 세워 둔 메시지와 되돌릴 글을 버린다 (다른 계정으로 넘어가지 않게)
  const accountId = session?.user.id ?? null;
  useEffect(() => setOutboxOwner(accountId), [accountId]);
  const swipingIds = useRef(new Set<string>());
  /** 추천 목록·대화방 목록을 마지막으로 요청한 순번 (늦게 온 옛 응답을 버린다) */
  const refreshSeq = useRef(0);
  const roomsSeq = useRef(0);
  /** '조금 더 고민할게요'로 미룬 프로필 (미룬 순서). 목록을 새로 받아도 맨 뒤에 둔다 */
  const deferredIds = useRef<string[]>([]);
  /** 설문 (불확실성 감소 이론 A/B 실험): 띄울 단계면 바텀시트를 띄우고 끝나면 다음 화면으로 */

  /** 계정이 바뀌거나 사라질 때 이전 계정의 목록이 남아 보이지 않게 비운다 */
  const clearLists = () => {
    refreshSeq.current++;
    roomsSeq.current++;
    deferredIds.current = [];
    setQueue([]);
    setRooms([]);
    setDaily(null);
    setHasPassed(false);
  };

  const fail = (err: unknown) => {
    if (err instanceof ApiError && err.status === 401) {
      // 쓸 수 없게 된 로그인 정보와 실시간 연결을 정리한다 (남겨 두면 계속 401만 받는다)
      api.logout();
      clearLists();
      setSession(null);
      setView({ name: 'onboarding' });
      // 다른 기기에서 비밀번호를 바꿔 로그아웃된 경우에는 그 이유를, 아니면 다시 로그인해 달라고 알린다
      setError(err.code === 'session_expired' ? err.message : '로그인이 풀렸어요. 다시 로그인해 주세요.');
      return;
    }
    setError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.');
  };

  const restore = useCallback(() => {
    setView({ name: 'loading' });
    initTheme();
    api
      .restore()
      .then((s) => {
        setSession(s);
        // 로그인은 돼 있는데 토키가 아직 없으면 '토키 만들기' 화면부터
        setView(s ? homeOf(s, { name: 'create' }) : { name: 'onboarding' });
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) {
          setView({ name: 'onboarding' });
          if (err.code === 'session_expired') setError(err.message);
          return;
        }
        // 연결 문제로 확인하지 못했을 뿐이다: 로그인된 사람을 로그인 화면으로 보내지 않고 다시 시도하게 한다
        setView({ name: 'loading', failed: err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.' });
      });
  }, [api]);

  useEffect(() => {
    restore();
  }, [restore]);

  /**
   * 목록 다시 읽기. 화면을 바꿀 때·새 알림이 올 때·앱으로 돌아올 때 겹쳐서 부르므로,
   * 늦게 도착한 옛 응답이 새 목록을 덮어쓰지 않게 가장 마지막에 보낸 요청의 응답만 쓴다.
   */
  const loadRooms = useCallback(async () => {
    const seq = ++roomsSeq.current;
    try {
      const r = await api.listRooms();
      if (seq === roomsSeq.current) setRooms(r);
    } catch {
      /* 다음 새로 읽기에서 다시 받는다 */
    }
  }, [api]);

  const refresh = useCallback(async () => {
    // 연령을 아직 넣지 않은 이전 가입자는 연령 입력 화면부터
    if (!session?.hasPersona || session.user.age == null) return;
    const seq = ++refreshSeq.current;
    const rseq = ++roomsSeq.current;
    try {
      const [q, r] = await Promise.all([api.recommendations(), api.listRooms()]);
      if (seq === refreshSeq.current) {
        setQueue(orderWithDeferred(q.items, deferredIds.current));
        setDaily(q.daily);
      }
      if (rseq === roomsSeq.current) setRooms(r);
    } catch (err) {
      if (seq === refreshSeq.current) fail(err);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, session?.hasPersona, session?.user.age]);

  useEffect(() => {
    if (view.name === 'main') void refresh();
  }, [view, refresh]);

  // 상대가 실제 대화를 시작하면 대화방 목록에 새 방이 생긴다
  useEffect(
    () =>
      api.subscribe((e) => {
        if (view.name !== 'main') return;
        // 실시간 연결이 끊겼다가 다시 이어졌으면 추천까지 모두 다시 읽는다
        if (e.type === 'sync') void refresh();
        else void loadRooms();
      }),
    [api, view.name, refresh, loadRooms],
  );

  // 켜 둔 화면이 옛 상태로 멈추지 않게: 앱으로 돌아오거나 인터넷이 다시 이어질 때,
  // 그리고 한국 시간 자정(하루 프로필 수가 다시 채워지는 때)이 지나면 다시 읽는다
  const [dayTick, setDayTick] = useState(0);
  useEffect(() => {
    if (view.name !== 'main') return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    const DAY = 86_400_000;
    const untilMidnight = DAY - ((Date.now() + 9 * 3_600_000) % DAY) + 1500;
    const timer = window.setTimeout(() => {
      void refresh();
      setDayTick((n) => n + 1);
    }, untilMidnight);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
      window.clearTimeout(timer);
    };
  }, [view.name, refresh, dayTick]);

  /**
   * 회원가입: 계정만 만들고 바로 토키 질문으로 넘어가지 않는다.
   * 로그아웃 상태로 두고 로그인 화면으로 보낸다 (Onboarding이 로그인 단계로 바꾼다).
   * 로그인하면 '토키 만들기' 화면에서 시작한다.
   */
  const handleSignUp = async (nickname: string, photo: string, password: string, gender: Gender, age: number) => {
    await api.signUp(nickname, photo, password, gender, age);
    api.logout();
    resetGuides(); // 새로 가입하면 사용법 가이드를 처음부터 보여 준다
    setHasPassed(false);
    deferredIds.current = [];
    setSession(null);
  };

  /** 로그아웃: 이 기기에서만 나간다 (계정은 그대로). 첫 화면으로 */
  const handleLogout = () => {
    api.logout();
    clearLists();
    setSession(null);
    setView({ name: 'onboarding' });
  };

  const handleLogin = async (nickname: string, password: string) => {
    const s = await api.login(nickname, password);
    clearLists();
    setSession(s);
    setView(homeOf(s, { name: 'create' }));
  };

  const handleAnswers = async () => {
    setSession((s) => (s ? { ...s, hasPersona: true } : s));
  };

  /** 고민 선택도 서버에서 하루 열람 횟수를 사용한 뒤 카드를 맨 뒤로 보낸다. */
  const handleDefer = async (profileId: string): Promise<boolean> => {
    if (swipingIds.current.has(profileId)) return false;
    swipingIds.current.add(profileId);
    try {
      const quota = await api.deferProfile(profileId);
      refreshSeq.current++;
      setDaily(quota);
      deferredIds.current = deferProfile(deferredIds.current, profileId);
      setQueue((q) => quota.remaining === 0 ? [] : orderWithDeferred(q, deferredIds.current));
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'daily_limit') {
        refreshSeq.current++;
        setQueue([]);
        setDaily((d) => d ? { ...d, used: d.limit, remaining: 0 } : d);
      } else {
        if (err instanceof ApiError && err.status === 404) {
          refreshSeq.current++;
          setQueue((q) => q.filter((x) => x.profile.id !== profileId));
        }
        fail(err);
      }
      return false;
    } finally {
      swipingIds.current.delete(profileId);
    }
  };

  const handleSwipe = async (profileId: string, liked: boolean): Promise<boolean> => {
    if (swipingIds.current.has(profileId)) return false;
    swipingIds.current.add(profileId);
    try {
      const room = await api.swipe(profileId, liked);
      // 넘기기 전에 보낸 목록 요청이 늦게 도착해 방금 넘긴 카드와 남은 수를 되살리지 않게 한다
      refreshSeq.current++;
      if (!liked) setHasPassed(true);
      setDaily((d) => (d ? { ...d, used: d.used + 1, remaining: Math.max(0, d.remaining - 1) } : d));
      // 설문은 대화방에서 띄운다 (사전: '대화하기'를 누를 때, 사후·후속: 실제 대화 중)
      if (room) setView({ name: 'chat', roomId: room.id });
      setQueue((q) => q.filter((x) => x.profile.id !== profileId));
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'daily_limit') {
        setQueue([]);
        setDaily((d) => (d ? { ...d, used: d.limit, remaining: 0 } : d));
        return false;
      }
      // 서버가 이 카드를 받지 않았다 (상대가 탈퇴·차단했거나 이미 대화를 나눈 사람): 맨 앞에 계속 남지 않게 뺀다
      if (err instanceof ApiError && (err.status === 404 || err.code === 'not_available' || err.code === 'already_swiped')) {
        refreshSeq.current++;
        setQueue((q) => q.filter((x) => x.profile.id !== profileId));
      }
      fail(err);
      return false;
    } finally {
      swipingIds.current.delete(profileId);
    }
  };

  /** 탈퇴. 실패하면 오류를 던지고 화면은 그대로 둔다 (지워지지 않았는데 지운 것처럼 첫 화면으로 보내지 않는다) */
  const handleReset = async () => {
    try {
      await api.deleteAll();
    } catch (err) {
      // 이미 로그인이 풀린 경우에만 첫 화면으로 보낸다
      if (err instanceof ApiError && err.status === 401) return fail(err);
      throw err;
    }
    resetGuides(); // 새로 시작하면 사용법 가이드도 다시 보여 준다
    clearReadRooms();
    clearLists();
    setSession(null);
    setView({ name: 'onboarding' });
  };

  /** 연령을 입력한 적 없는 이전 가입자: 로그인하면 연령을 넣어야 계속 쓸 수 있다 */
  const needsAge = session !== null && session.user.age == null && view.name !== 'loading' && view.name !== 'onboarding';

  let content: ReactNode;
  switch (view.name) {
    case 'loading':
      content = view.failed ? (
        <main className="screen screen--center">
          <div role="alert">
            <Notice tone="warn">{view.failed}</Notice>
          </div>
          <button className="btn btn--primary btn--block" onClick={restore}>
            다시 시도
          </button>
        </main>
      ) : (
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
          continueLabel={session?.hasOpener ? '프로필 둘러보기' : '토키 첫마디 쓰러 가기'}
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
          onBack={() => setView({ name: 'main', tab: 'chats' })}
          onLeave={async () => {
            try {
              await api.leave(view.roomId);
            } catch (err) {
              // 이미 닫혔거나 없는 방이면 나간 것과 같다. 그 밖의 실패는 이 방에 남아 알린다 (방이 그대로인데 나간 것처럼 보이지 않게)
              const gone = err instanceof ApiError && (err.status === 404 || err.status === 410);
              if (!gone) {
                if (err instanceof ApiError && err.status === 401) return fail(err);
                throw err;
              }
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
              onLogout={handleLogout}
              onAdmin={() => setView({ name: 'admin' })}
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

  if (needsAge && session) {
    content = (
      <AgeGate
        api={api}
        nickname={session.user.nickname}
        onDone={(user) => setSession((s) => (s ? { ...s, user } : s))}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <div className="app">
      <Ambience />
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
      <ScreenTransition changeKey={needsAge ? 'age' : view.name} dirOf={viewDirOf}>
        {content}
      </ScreenTransition>
    </div>
  );
}
