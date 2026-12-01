// 내 AI 페르소나: 다른 사람에게 보이는 내 카드와, 가입 질문 다시 하기.
// 백엔드에 카드 직접 수정 API가 없으므로 고치려면 가입 질문에 다시 답한다.
import { useEffect, useState } from "react";
import { PageHeader } from "../components/PageHeader";
import { PersonaCard } from "../components/PersonaCard";
import { Button } from "../components/ui/Button";
import { ErrorState, Loading, Notice } from "../components/ui/Display";
import { Sheet } from "../components/ui/Sheet";
import { useAuth, useMe } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, errorMessage } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useRouter } from "../lib/router";

export function PersonaPage() {
  const me = useMe();
  const { setMe } = useAuth();
  const toast = useToast();
  const { navigate } = useRouter();
  const { data, error, loading, reload } = useAsync(() => api.persona(), []);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  // 최신 내 정보로 맞춘다 (다른 기기에서 다시 답한 경우 등)
  useEffect(() => {
    if (data?.me) setMe(data.me);
  }, [data?.me, setMe]);

  if (loading && !data) return <Loading />;
  if (error || !data) return <ErrorState message={error ?? "불러오지 못했어요."} onRetry={reload} />;

  const restart = async () => {
    setBusy(true);
    try {
      await api.restartOnboarding();
      navigate("/onboarding");
    } catch (err) {
      toast.show(errorMessage(err), "error");
      setBusy(false);
    }
  };

  return (
    <main className="page page--with-nav">
      <PageHeader title="내 AI 페르소나" />
      <div className="page__body">
        {data.persona ? (
          <PersonaCard nickname={me.nickname} animal={me.animal} persona={data.persona} mine />
        ) : (
          <Notice>아직 페르소나가 없어요. 가입 질문에 답하면 만들어져요.</Notice>
        )}
        <Notice tone="info" icon="💡">
          다른 사람이 내 AI 페르소나와 대화할 때 이 카드 내용을 바탕으로 답해요. 카드에 없는 사실은 지어내지 않도록 되어 있어요.
        </Notice>
        <Button variant="ghost" block onClick={() => setConfirm(true)}>
          가입 질문 다시 답하고 페르소나 새로 만들기
        </Button>
      </div>

      <Sheet
        open={confirm}
        onClose={() => setConfirm(false)}
        title="가입 질문을 다시 할까요?"
        actions={
          <>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              취소
            </Button>
            <Button variant="primary" loading={busy} onClick={restart}>
              다시 하기
            </Button>
          </>
        }
      >
        <p className="small muted">새 답변으로 페르소나를 완성하기 전까지는 지금 페르소나가 그대로 쓰여요.</p>
      </Sheet>
    </main>
  );
}
