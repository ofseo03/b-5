import { useEffect, useRef, useState } from 'react';
import { ComposerInput } from '../components/ComposerInput';
import { ProfileAvatar, StarDust } from '../components/ui';
import { QUESTIONS } from '../data/questions';
import { haptic } from '../lib/motion';
import { formatPercent, onboardingProgress } from '../lib/onboardingProgress';
import type { AnimalId } from '../types';
import { ApiError, type Api, type FollowUpPrompt, type OnboardingQuestion } from '../api/types';

/** 현재 진행 중인 스텝: 메인 질문 또는 백엔드 LLM이 만든 꼬리 질문 */
type Step = { kind: 'question'; q: OnboardingQuestion } | { kind: 'followUp'; q: FollowUpPrompt };

/** 채팅 transcript의 한 줄 */
type ChatItem = {
  id: string;
  role: 'bot' | 'me';
  text: string;
};

const TEXT_MAX = 200;
const BOT_NAME = '똑똑';

let seq = 0;
const msgId = () => `qmsg-${Date.now()}-${++seq}`;

/** 꼬리 질문 id는 백엔드 규칙상 "<부모 질문 id>_more" */
const isFollowUpId = (id: string) => /_more$/.test(id);

/**
 * 반구조화 가입 질문 — 채팅 형태 (PR6 계약).
 * 왼쪽 버블로 질문이 오고, 아래 채팅 입력창으로 답한다.
 * 답변은 하나씩 백엔드로 전송되고, 백엔드 LLM(cardWriter)이
 * 섹션 작성 또는 꼬리 질문을 판단해 다음 스텝을 내려준다.
 * 모든 질문이 끝나면 토키 카드가 확정되고, 궤도가 완성 화면으로 돈다.
 */
export function Questionnaire({
  api,
  onDone,
  onBack,
  onContinue,
  continueLabel = '프로필 둘러보기',
  animal,
  photo,
  nickname,
}: {
  api: Api;
  /** 카드가 완성됐을 때 (카드 내용은 화면에 내려오지 않는다) */
  onDone: () => Promise<void> | void;
  onBack: () => void;
  /** 카드 작성 완료 후 다음 화면으로 (첫마디를 아직 안 썼으면 첫마디 쓰기, 썼으면 프로필 둘러보기) */
  onContinue: () => void;
  /** 완성 화면 버튼 글: 실제로 가는 화면과 맞춘다 */
  continueLabel?: string;
  /** 왼쪽에 표시할 토키 프로필 아바타 */
  animal: AnimalId | null;
  /** 가입할 때 고른 사람 캐릭터 사진 (없으면 동물 캐릭터) */
  photo?: string | null | undefined;
  nickname: string;
}) {
  const [step, setStep] = useState<Step | null>(null);
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [phase, setPhase] = useState<'chat' | 'writing' | 'done' | 'error'>('chat');
  const timer = useRef<number | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  /** 답변 입력창: 보내고 나서도 포커스를 지켜 휴대폰 키보드가 닫히지 않게 한다 */
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  /** 지금까지 답한 질문 id (진행률 표시용) */
  const [answeredIds, setAnsweredIds] = useState<string[]>([]);

  useEffect(() => {
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, typing]);

  // 다음 질문이 나오면 바로 이어서 쓸 수 있게 입력창에 포커스를 준다
  useEffect(() => {
    if (phase === 'chat' && step && !typing && !busy) inputRef.current?.focus({ preventScroll: true });
  }, [phase, step, typing, busy]);

  /** 봇 버블을 타이핑 애니메이션 뒤에 추가한다 */
  const say = (message: string, then?: () => void) => {
    setTyping(true);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setTyping(false);
      setMessages((m) => [...m, { id: msgId(), role: 'bot', text: message }]);
      then?.();
    }, 700);
  };

  /** 시작: 진행 초안(대기 중 꼬리 질문 또는 다음 질문)을 서버에서 조회한다 */
  const load = () => {
    setBusy(true);
    setServerError(null);
    api
      .getOnboarding()
      .then((state) => {
        setAnsweredIds(state.draft?.answered ?? []);
        // 나갔다 들어와도 이전 대화를 그대로 보여 주고, 그 뒤에 지금 질문을 한 번만 붙인다.
        // 그때 물어본 문장을 알 수 없는 꼬리 질문(이전 초안)은 답변만 보여 준다
        const past: ChatItem[] = (state.history ?? []).flatMap((turn) => [
          ...(turn.question ? [{ id: msgId(), role: 'bot' as const, text: turn.question }] : []),
          { id: msgId(), role: 'me' as const, text: turn.answer },
        ]);
        if (state.followUp) {
          setStep({ kind: 'followUp', q: state.followUp });
          setMessages([...past, { id: msgId(), role: 'bot', text: state.followUp.text }]);
        } else if (state.nextQuestion) {
          setStep({ kind: 'question', q: state.nextQuestion });
          setMessages([...past, { id: msgId(), role: 'bot', text: state.nextQuestion.title }]);
        } else {
          // 초안은 있는데 다음 질문이 없으면 온보딩이 끝난 상태
          setServerError('온보딩 질문에 모두 답했어요. 프로필에서 이어서 시작해 주세요.');
          setPhase('error');
        }
      })
      .catch((err: unknown) => {
        setServerError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.');
        setPhase('error');
      })
      .finally(() => setBusy(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 토키 카드가 확정됐다: 완성 화면으로 */
  const finish = () => {
    setPhase('writing');
    Promise.resolve(onDone())
      .then(() => {
        timer.current = window.setTimeout(() => {
          timer.current = null;
          haptic([12, 40, 18]);
          setPhase('done');
        }, 900);
      })
      .catch((err: unknown) => {
        setServerError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.');
        setPhase('error');
      });
  };

  /** 답변 전송 → 서버(LLM)가 꼬리 질문/다음 질문/완료를 결정한다 */
  const submit = (questionId: string, body: string) => {
    setBusy(true);
    setServerError(null);
    api
      .answerOnboarding({ questionId, text: body })
      .then((result) => {
        if (result.step === 'followUp') {
          setAnsweredIds((ids) => [...ids, questionId]);
          setStep({ kind: 'followUp', q: result.followUp });
          say(result.followUp.text);
        } else if (result.step === 'question') {
          setAnsweredIds((ids) => [...ids, questionId]);
          setStep({ kind: 'question', q: result.nextQuestion });
          say(result.nextQuestion.title);
        } else {
          finish();
        }
      })
      .catch((err: unknown) => {
        // 이미 토키가 만들어져 있다 (마지막 답이 저장된 뒤 응답만 놓친 경우): 완성 화면으로 넘어간다
        if (err instanceof ApiError && err.code === 'persona_exists') return finish();
        // 전송 실패: 답변은 확정되지 않았으니 입력창으로 되돌린다
        setServerError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.');
        setText(body);
      })
      .finally(() => setBusy(false));
  };

  const sendText = () => {
    const body = text.trim();
    if (!body || typing || busy || !step) return;
    setMessages((m) => [...m, { id: msgId(), role: 'me', text: body }]);
    setText('');
    // 전송한 뒤에도 키보드가 열려 있도록 (누른 그 순간에 포커스를 지켜야 휴대폰이 키보드를 닫지 않는다)
    inputRef.current?.focus({ preventScroll: true });
    submit(step.kind === 'followUp' ? step.q.questionId : step.q.id, body);
  };

  const mainAnswered = answeredIds.filter((id) => !isFollowUpId(id)).length;
  const isFollow = step?.kind === 'followUp';
  /** 학습 정도(%) — 꼬리 질문 중에는 그 칸의 일부만 채운다 */
  const progress = onboardingProgress(mainAnswered, isFollow, QUESTIONS.length);
  const progressLabel = formatPercent(progress);
  /** 꼬리 질문(백엔드 LLM 문장)에는 placeholder가 없다 */
  const placeholder =
    step && 'textPlaceholder' in step.q ? step.q.textPlaceholder ?? '답변 입력' : '답변 입력';

  // 완성 화면: 중앙 아바타 + 궤도. 카드가 확정되면 버튼이 활성화된다
  if (phase === 'writing' || phase === 'done') {
    const done = phase === 'done';
    return (
      <main className="screen screen--center">
        <StarDust count={10} />
        <div className={`q-orbit${done ? ' q-orbit--done' : ''}`}>
          <span className="q-orbit__ring" aria-hidden />
          <span className="q-orbit__spin q-orbit__spin--1">
            <span className="q-orbit__dot" />
          </span>
          <span className="q-orbit__spin q-orbit__spin--2">
            <span className="q-orbit__dot" />
          </span>
          <span className="q-orbit__spin q-orbit__spin--3">
            <span className="q-orbit__dot" />
          </span>
          <span className="q-done__avatar">
            <ProfileAvatar animal={animal} photo={photo} size={112} />
          </span>
        </div>
        <h1 className="q-done__name">{nickname}</h1>
        {!done && <p className="muted small">토키 카드를 완성하고 있어요…</p>}
        <div className="hero__actions">
          <button className="btn btn--primary btn--block" disabled={!done} onClick={onContinue}>
            {continueLabel}
          </button>
        </div>
      </main>
    );
  }

  if (phase === 'error') {
    return (
      <main className="screen screen--center">
        <p className="field__help field__help--error">{serverError}</p>
        <div className="hero__actions">
          <button
            className="btn btn--primary btn--block"
            onClick={load}
            disabled={busy}
          >
            다시 시도
          </button>
          <button className="btn btn--ghost btn--block" onClick={onBack}>
            돌아가기
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="chat">
      <div className="q-top">
        {/* 답을 보내는 중에는 나가지 못하게 한다 (마지막 답이 저장되는 사이에 나갔다 다시 시작하지 않게) */}
        <button className="btn btn--ghost btn--sm" onClick={onBack} disabled={busy} aria-label="이전 화면">
          ←
        </button>
        <div className="progress" aria-label={`학습 정도 ${progressLabel}`}>
          <div className="progress__bar" style={{ width: `${Math.max(progress, 4)}%` }} />
        </div>
        <span className="q-count q-count--pct">{progressLabel}</span>
      </div>

      <div className="chat__list" ref={listRef}>
        {messages.map((m) =>
          m.role === 'bot' ? (
            <div key={m.id} className="bubble-row bubble-row--them q-ask">
              <ProfileAvatar animal={animal} photo={photo} size={32} />
              <div className="q-ask__col">
                <span className="bubble__label">{BOT_NAME}</span>
                <div className="bubble bubble--persona">{m.text}</div>
              </div>
            </div>
          ) : (
            <div key={m.id} className="bubble-row bubble-row--me">
              <div className="bubble">{m.text}</div>
            </div>
          ),
        )}
        {(typing || busy) && (
          <div className="bubble-row bubble-row--them q-ask">
            <ProfileAvatar animal={animal} photo={photo} size={32} />
            <div className="q-ask__col">
              <span className="bubble__label">{BOT_NAME}</span>
              <div className="bubble bubble--persona typing">
                <span />
                <span />
                <span />
              </div>
            </div>
          </div>
        )}
      </div>

      <footer className="chat__footer">
        {serverError && <p className="field__help field__help--error">{serverError}</p>}

        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            sendText();
          }}
        >
          {/* 다음 질문을 기다리는 동안에도 입력창을 끄지 않는다 (끄면 포커스가 빠져 키보드가 닫힌다). 전송만 막는다 */}
          {/* Enter로 보내고, Shift+Enter로 줄을 바꾼다. 글이 길어지면 입력창이 세로로 늘어난다 */}
          <ComposerInput
            inputRef={inputRef}
            value={text}
            onSend={sendText}
            maxLength={TEXT_MAX}
            placeholder={placeholder}
            enterKeyHint="send"
            onChange={(e) => {
              setText(e.target.value);
            }}
            aria-label="답변 입력"
          />
          <button
            className="btn btn--primary composer__send"
            type="submit"
            disabled={typing || busy || !text.trim()}
            // 전송 버튼을 눌러도 포커스가 입력창에 남게 한다
            onMouseDown={(e) => e.preventDefault()}
          >
            전송
          </button>
        </form>
      </footer>
    </main>
  );
}
