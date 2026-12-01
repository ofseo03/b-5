// 마이: 내 프로필, 안전 수칙·페르소나 바로가기, 로그아웃, 데이터 전부 지우기.
import { useState } from "react";
import { AnimalAvatar } from "../components/AnimalAvatar";
import { PageHeader } from "../components/PageHeader";
import { Button } from "../components/ui/Button";
import { Badge } from "../components/ui/Display";
import { Sheet } from "../components/ui/Sheet";
import { useAuth, useMe } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, errorMessage } from "../lib/api";
import { Link, useRouter } from "../lib/router";

export function MyPage() {
  const me = useMe();
  const { setMe, logout } = useAuth();
  const toast = useToast();
  const { navigate } = useRouter();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  /** 백엔드 DELETE /api/me: 가입 답변·페르소나·대화방·메시지를 모두 지운다 */
  const deleteAccount = async () => {
    setBusy(true);
    try {
      await api.deleteAccount();
      setMe(null);
      navigate("/", { replace: true });
    } catch (err) {
      toast.show(errorMessage(err), "error");
      setBusy(false);
    }
  };

  return (
    <main className={`page ${me.persona_ready ? "page--with-nav" : ""}`}>
      <PageHeader title="마이" back={me.persona_ready ? undefined : "/onboarding"} />
      <div className="page__body">
        <section className="card row">
          <AnimalAvatar animal={me.animal} size="lg" />
          <div className="grow stack" style={{ gap: 4 }}>
            <p className="title-md">{me.nickname}</p>
            <div className="row">{me.persona_ready ? <Badge tone="persona">AI 페르소나 있음</Badge> : <Badge>가입 질문 진행 중</Badge>}</div>
          </div>
        </section>

        <div className="list">
          <Link to="/safety" className="list__item">
            🛡️ 만남 전 안전 수칙
          </Link>
          {me.persona_ready ? (
            <Link to="/persona" className="list__item">
              🤖 내 AI 페르소나
            </Link>
          ) : null}
          <button
            type="button"
            className="list__item"
            onClick={async () => {
              await logout();
              navigate("/", { replace: true });
            }}
          >
            👋 로그아웃
          </button>
          <button type="button" className="list__item" style={{ color: "var(--color-danger)" }} onClick={() => setDeleteOpen(true)}>
            모든 데이터 지우고 탈퇴
          </button>
        </div>
      </div>

      <Sheet
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="정말 탈퇴할까요?"
        actions={
          <>
            <Button variant="ghost" onClick={() => setDeleteOpen(false)}>
              취소
            </Button>
            <Button variant="danger" loading={busy} onClick={deleteAccount}>
              모두 지우고 탈퇴
            </Button>
          </>
        }
      >
        <p className="small muted">가입 답변, 페르소나, 대화방과 메시지가 모두 지워지고 되돌릴 수 없어요.</p>
      </Sheet>
    </main>
  );
}
