import { Link, useRouter } from "../lib/router";

const TABS = [
  { to: "/discover", icon: "🔍", label: "탐색" },
  { to: "/chats", icon: "💬", label: "대화" },
  { to: "/persona", icon: "🤖", label: "내 페르소나" },
  { to: "/me", icon: "🙂", label: "마이" },
];

/** 아래쪽 탭 메뉴. 백엔드에 읽음 기록이 없어 안 읽은 메시지 수는 표시하지 않는다 */
export function BottomNav() {
  const { path } = useRouter();
  return (
    <nav className="bottom-nav" aria-label="주요 메뉴">
      {TABS.map((tab) => {
        const active = path === tab.to || path.startsWith(`${tab.to}/`);
        return (
          <Link key={tab.to} to={tab.to} className={`bottom-nav__item ${active ? "bottom-nav__item--active" : ""}`} aria-current={active ? "page" : undefined}>
            <span className="bottom-nav__icon" aria-hidden>
              {tab.icon}
            </span>
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
