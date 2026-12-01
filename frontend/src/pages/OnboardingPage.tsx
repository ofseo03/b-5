// 가입 질문: 질문 하나씩 답하면 백엔드의 카드 작성 에이전트가 섹션을 채우고, 필요하면 꼬리 질문(최대 2개)을 한다.
// 흐름: 소개 → 질문(꼬리 질문 포함) → 마지막 답 → 완성된 페르소나 카드
import { useEffect, useState } from "react";
import { PageHeader } from "../components/PageHeader";
import { PersonaCard } from "../components/PersonaCard";
import { Button } from "../components/ui/Button";
import { Badge, ErrorState, Loading, Notice, ProgressBar } from "../components/ui/Display";
import { TextArea } from "../components/ui/Field";
import { PRIVACY_NOTICE } from "../config/copy";
import { useAuth, useMe } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { api, errorMessage } from "../lib/api";
import { useAsync } from "../lib/hooks";
import { useRouter } from "../lib/router";
import type { InterviewState, Persona } from "../lib/types";

/** 백엔드가 받는 답변 최대 길이 (backend/src/service.ts TEXT_MAX) */
const ANSWER_MAX = 200;
const ANSWER_MIN = 2;

export function OnboardingPage() {
  const me = useMe();
  const { setMe } = useAuth();
  const { navigate } = useRouter();
  const toast = useToast();
  const { data: state, setData: setState, error, loading, reload } = useAsync<InterviewState>(() => api.onboarding(), []);
  const [started, setStarted] = useState(false);
  const [answer, setAnswer] = useState("");
  const [answerError, setAnswerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [result, setResult] = useState<Persona | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  // 질문이 바뀌면 입력칸을 비운다
  useEffect(() => {
    setAnswer("");
    setAnswerError(null);
  }, [state?.question?.key]);

  if (loading && !state) return <Loading />;
  if (error || !state) return <ErrorState message={error ?? "불러오지 못했어요."} onRetry={reload} />;

  const submit = async () => {
    if (busy || answer.trim().length < ANSWER_MIN) return;
    setBusy(true);
    setAnswerError(null);
    try {
      setState(await api.answer(answer.trim()));
    } catch (err) {
      setAnswerError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  /** 마지막 답을 보내면 카드는 이미 저장돼 있다. 결과 카드와 바뀐 내 정보(persona_ready)를 받아 온다 */
  const showResult = async () => {
    setGenerating(true);
    try {
      const res = await api.completeOnboarding();
      setResult(res.persona);
      setMe(res.me);
    } catch (err) {
      toast.show(errorMessage(err), "error");
    } finally {
      setGenerating(false);
    }
  };

  const restart = async () => {
    setBusy(true);
    try {
      setState(await api.restartOnboarding());
      setStarted(true);
    } catch (err) {
      toast.show(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  // 결과: 새로 만든 페르소나 카드
  if (result) {
    return (
      <main className="page">
        <PageHeader title="내 AI 페르소나가 생겼어요" />
        <div className="page__body">
          <Notice tone="persona" icon="🤖">
            다른 사람에게는 이 카드가 보여요. 답변에서 보인 <strong>경향</strong>을 정리한 것이라 실제 나와 다를 수 있어요. 마음에 들지 않으면 가입 질문에 다시 답할 수 있어요.
          </Notice>
          <PersonaCard nickname={me.nickname} animal={me.animal} persona={result} mine />
          <Button variant="primary" block onClick={() => navigate("/discover", { replace: true })}>
            이대로 시작하기
          </Button>
        </div>
      </main>
    );
  }

  if (generating) {
    return (
      <main className="page">
        <div className="center-fill">
          <div style={{ fontSize: 56 }} aria-hidden>
            🤖
          </div>
          <p className="title-md">AI 페르소나 카드를 불러오는 중이에요</p>
          <div className="spinner" />
        </div>
      </main>
    );
  }

  // 이미 페르소나가 있는 경우
  if (state.status === "completed") {
    return (
      <main className="page">
        <PageHeader title="가입 질문" back={me.persona_ready ? "/persona" : undefined} />
        <div className="page__body page__body--center">
          <div className="empty">
            <div className="empty__icon">✅</div>
            <p className="empty__title">가입 질문을 모두 마쳤어요</p>
            <p className="small">질문에 다시 답하면 새 페르소나를 만들 수 있어요. 새로 완성하기 전까지는 지금 페르소나가 그대로 쓰여요.</p>
          </div>
          <Button variant="primary" block onClick={() => navigate("/discover")}>
            탐색하러 가기
          </Button>
          <Button variant="ghost" block loading={busy} onClick={restart}>
            가입 질문 다시 하기
          </Button>
        </div>
      </main>
    );
  }

  if (state.status === "ready") {
    return (
      <main className="page">
        <PageHeader title="가입 질문" />
        <div className="page__body page__body--center">
          <div className="empty">
            <div className="empty__icon">🎉</div>
            <p className="empty__title">모든 질문에 답했어요!</p>
            <p className="small">답변을 바탕으로 성격·말투·취미가 담긴 AI 페르소나 카드가 만들어졌어요.</p>
          </div>
          <Button variant="persona" block onClick={showResult}>
            내 AI 페르소나 보기
          </Button>
        </div>
      </main>
    );
  }

  const q = state.question!;
  const isIntro = !started && state.progress.answered === 0 && state.history.length === 0 && !q.is_followup;
  if (isIntro) {
    return (
      <main className="page">
        <PageHeader title="가입 질문" />
        <div className="page__body">
          <div className="stack stack--lg" style={{ paddingTop: 16 }}>
            <p className="title-lg">
              {me.nickname}님을 소개할
              <br />
              AI 페르소나를 만들어요
            </p>
            <p className="muted">
              {state.progress.total}가지 질문에 편하게 답해 주세요. 약 5~10분 걸려요. 답이 모호하면 꼬리 질문을 최대 {state.followups_left}개까지 더 드릴 수 있어요.
            </p>
            <Notice>{PRIVACY_NOTICE}</Notice>
            <Notice tone="info" icon="✍️">
              정답은 없어요. 친구에게 말하듯 솔직하게 쓸수록 페르소나가 나를 더 잘 소개해요.
            </Notice>
            <Button variant="primary" block onClick={() => setStarted(true)}>
              시작하기
            </Button>
          </div>
        </div>
      </main>
    );
  }

  const progress = state.progress.answered / state.progress.total;
  return (
    <main className="page">
      <PageHeader
        title="가입 질문"
        right={
          <span className="small muted" style={{ paddingRight: 8 }}>
            {Math.min(q.number, state.progress.total)} / {state.progress.total}
          </span>
        }
      />
      <div className="page__body">
        <ProgressBar value={progress} label="가입 질문 진행률" />
        <section className="interview-question" aria-live="polite">
          <div className="row">
            <Badge tone={q.is_followup ? "persona" : undefined}>{q.is_followup ? "꼬리 질문" : `질문 ${q.number}`}</Badge>
          </div>
          <h2 className="interview-question__text">{q.text}</h2>
          {q.helper ? <p className="small muted">{q.helper}</p> : null}
          <TextArea
            value={answer}
            onChange={setAnswer}
            placeholder={q.hint}
            maxLength={ANSWER_MAX}
            showCounter
            rows={4}
            error={answerError}
            aria-label="답변"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit();
            }}
          />
          <Button variant="primary" block loading={busy} disabled={answer.trim().length < ANSWER_MIN} onClick={submit}>
            다음
          </Button>
          {busy ? <p className="xsmall muted text-center">답변을 정리하고 있어요. 잠시만 기다려 주세요.</p> : null}
        </section>

        {state.history.length ? (
          <div className="stack">
            <Button variant="text" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory}>
              {showHistory ? "지난 답변 접기" : `지난 답변 보기 (${state.history.length})`}
            </Button>
            {showHistory
              ? state.history.map((h, i) => (
                  <div key={i} className="history-item">
                    <p className="history-item__q">
                      {h.is_followup ? "↳ " : ""}
                      {h.question}
                    </p>
                    <p>{h.answer}</p>
                  </div>
                ))
              : null}
          </div>
        ) : null}
      </div>
    </main>
  );
}
