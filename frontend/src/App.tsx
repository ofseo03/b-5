// 화면 목록과 접근 규칙(로그인·페르소나 여부)을 정한다.
import type { ReactElement } from "react";
import { BottomNav } from "./components/BottomNav";
import { Loading } from "./components/ui/Display";
import { useAuth } from "./context/AuthContext";
import { matchPath, Redirect, useRouter } from "./lib/router";
import { ChatListPage } from "./pages/ChatListPage";
import { ChatRoomPage } from "./pages/ChatRoomPage";
import { DiscoverPage } from "./pages/DiscoverPage";
import { LoginPage } from "./pages/LoginPage";
import { MyPage } from "./pages/MyPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { OnboardingPage } from "./pages/OnboardingPage";
import { PersonaPage } from "./pages/PersonaPage";
import { SafetyPage } from "./pages/SafetyPage";
import { SignupPage } from "./pages/SignupPage";
import { WelcomePage } from "./pages/WelcomePage";

/**
 * guard
 *  - guest:  로그인하지 않은 사람만 (로그인했으면 탐색으로)
 *  - auth:   로그인한 사람
 *  - ready:  페르소나까지 만든 사람 (아니면 가입 질문으로)
 *  - public: 누구나
 */
type Guard = "guest" | "auth" | "ready" | "public";
interface RouteDef {
  path: string;
  guard: Guard;
  /** 아래쪽 탭 메뉴를 보여 줄지 */
  nav?: boolean;
  render: (params: Record<string, string>) => ReactElement;
}

const ROUTES: RouteDef[] = [
  { path: "/", guard: "guest", render: () => <WelcomePage /> },
  { path: "/login", guard: "guest", render: () => <LoginPage /> },
  { path: "/signup", guard: "guest", render: () => <SignupPage /> },
  { path: "/onboarding", guard: "auth", render: () => <OnboardingPage /> },
  { path: "/discover", guard: "ready", nav: true, render: () => <DiscoverPage /> },
  { path: "/chats", guard: "ready", nav: true, render: () => <ChatListPage /> },
  // 대화방 id는 백엔드 UUID 문자열 그대로 쓴다
  { path: "/chats/:id", guard: "ready", render: (p) => <ChatRoomPage key={p.id} roomId={p.id} /> },
  { path: "/persona", guard: "ready", nav: true, render: () => <PersonaPage /> },
  { path: "/me", guard: "auth", nav: true, render: () => <MyPage /> },
  { path: "/safety", guard: "public", render: () => <SafetyPage /> },
];

export function App() {
  const { me, loading } = useAuth();
  const { path } = useRouter();

  if (loading) {
    return (
      <div className="app-shell">
        <Loading text="B-Five를 여는 중이에요" />
      </div>
    );
  }

  let matched: { route: RouteDef; params: Record<string, string> } | null = null;
  for (const route of ROUTES) {
    const params = matchPath(route.path, path);
    if (params) {
      matched = { route, params };
      break;
    }
  }
  if (!matched) {
    return (
      <div className="app-shell">
        <NotFoundPage />
      </div>
    );
  }

  const { route, params } = matched;
  const home = me ? (me.persona_ready ? "/discover" : "/onboarding") : "/";
  if (route.guard === "guest" && me) return <Redirect to={home} />;
  if ((route.guard === "auth" || route.guard === "ready") && !me) return <Redirect to={`/login?next=${encodeURIComponent(path)}`} />;
  if (route.guard === "ready" && me && !me.persona_ready) return <Redirect to="/onboarding" />;

  const showNav = Boolean(route.nav && me?.persona_ready);
  return (
    <div className="app-shell">
      {route.render(params)}
      {showNav ? <BottomNav /> : null}
    </div>
  );
}
