import { useEffect, useRef, useState } from 'react';
import { AnimalAvatar, StarDust } from '../components/ui';
import { QUESTIONS } from '../data/questions';
import { haptic } from '../lib/motion';
import { detectPersonalInfo } from '../lib/safety';
import type { AnimalId, PersonaCard } from '../types';
import type { Api, FollowUpPrompt, OnboardingQuestion } from '../api/types';

/** 현재 진행 중인 스텝: 메인 질문 또는 백엔드 LLM이 만든 꼬리 질문 */
type Step = { kind: 'question'; q: OnboardingQuestion } | { kind: 'followUp'; q: FollowUpPrompt };

/** 채팅 transcript의 한 줄 */
type ChatItem = {
  id: string;
  role: 'bot' | 'me';
  text: string;
};

const TEXT_MAX = 200;
const BOT_NAME = 'B-Five';

let seq = 0;
const msgId = () => `qmsg-${Date.now()}-${++seq}`;

/** 꼬리 질문 id는 백엔드 규칙상 "<부모 질문 id>_more" */
const isFollowUpId = (id: string) => /_more$/.test(id);

/**
 * 반구조화 가입 질문 — 채팅 형태 (PR6 계약).
 * 왼쪽 버블로 질문이 오고, 아래 채팅 입력창으로 답한다.
 * 답변은 하나씩 백엔드로 전송되고, 백엔드 LLM(cardWriter)이
 * 섹션 작성 또는 꼬리 질문을 판단해 다음 스텝을 내려준다.
 * 모든 질문이 끝나면 페르소나 카드가 확정되고, 궤도가 완성 화면으로 돈다.
 */
export function Questionnaire({
  api,
  onDone,
  onBack,
  onContinue,
  animal,
  nickname,
}: {
  api: Api;
  onDone: (persona: PersonaCard) => Promise<void> | void;
  onBack: () => void;
  /** 카드 작성 완료 후 프로필 둘러보기로 이동 */
  onContinue: () => void;
  /** 왼쪽에 표시할 페르소나 프로필 아바타 */
  animal: AnimalId;
  nickname: string;
}) {
  const [step, setStep] = useState<Step | null>(null);
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [piiWarn, setPiiWarn] = useState<string | null>(null);
  const [phase, setPhase] = useState<'chat' | 'writing' | 'done' | 'error'>('chat');
  const timer = useRef<number | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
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
        if (state.followUp) {
          setStep({ kind: 'followUp', q: state.followUp });
          setMessages([{ id: msgId(), role: 'bot', text: state.followUp.text }]);
        } else if (state.nextQuestion) {
          setStep({ kind: 'question', q: state.nextQuestion });
          setMessages([{ id: msgId(), role: 'bot', text: state.nextQuestion.title }]);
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
          setPhase('writing');
          Promise.resolve(onDone(result.persona))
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
        }
      })
      .catch((err: unknown) => {
        // 전송 실패: 답변은 확정되지 않았으니 입력창으로 되돌린다
        setServerError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.');
        setText(body);
      })
      .finally(() => setBusy(false));
  };

  const sendText = () => {
    const body = text.trim();
    if (!body || typing || busy || !step) return;
    const pii = detectPersonalInfo(body);
    if (pii.length > 0) {
      setPiiWarn(`${pii.join(', ')}(으)로 보이는 내용은 지워 주세요. 페르소나에는 필요하지 않아요.`);
      return;
    }
    setMessages((m) => [...m, { id: msgId(), role: 'me', text: body }]);
    setText('');
    setPiiWarn(null);
    submit(step.kind === 'followUp' ? step.q.questionId : step.q.id, body);
  };

  const mainAnswered = answeredIds.filter((id) => !isFollowUpId(id)).length;
  const isFollow = step?.kind === 'followUp';
  const progress = Math.round(((mainAnswered + (isFollow ? 0.5 : 0)) / QUESTIONS.length) * 100);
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
            <AnimalAvatar animal={animal} size={112} />
          </span>
        </div>
        <h1 className="q-done__name">{nickname}</h1>
        {!done && <p className="muted small">페르소나 카드를 완성하고 있어요…</p>}
        <div className="hero__actions">
          <button className="btn btn--primary btn--block" disabled={!done} onClick={onContinue}>
            프로필 둘러보기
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
        <button className="btn btn--ghost btn--sm" onClick={onBack} aria-label="이전 화면">
          ←
        </button>
        <div className="progress" aria-label={`진행률 ${progress}%`}>
          <div className="progress__bar" style={{ width: `${Math.max(progress, 4)}%` }} />
        </div>
        <span className="q-count">
          {Math.min(mainAnswered + 1, QUESTIONS.length)}/{QUESTIONS.length}
        </span>
      </div>

      <div className="chat__list" ref={listRef}>
        {messages.map((m) =>
          m.role === 'bot' ? (
            <div key={m.id} className="bubble-row bubble-row--them q-ask">
              <AnimalAvatar animal={animal} size={32} />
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
            <AnimalAvatar animal={animal} size={32} />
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
        {piiWarn && <p className="field__help field__help--error">{piiWarn}</p>}
        {serverError && <p className="field__help field__help--error">{serverError}</p>}

        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            sendText();
          }}
        >
          <input
            className="input composer__input"
            value={text}
            maxLength={TEXT_MAX}
            disabled={typing || busy}
            placeholder={placeholder}
            onChange={(e) => {
              setText(e.target.value);
              if (piiWarn) setPiiWarn(null);
            }}
            aria-label="답변 입력"
          />
          <button
            className="btn btn--primary composer__send"
            type="submit"
            disabled={typing || busy || !text.trim()}
          >
            전송
          </button>
        </form>
      </footer>
    </main>
  );
}
