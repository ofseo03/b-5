import { useEffect, useRef, useState } from 'react';
import { MAX_FOLLOW_UPS, QUESTIONS } from '../data/questions';
import { AnimalAvatar } from '../components/ui';
import { detectPersonalInfo } from '../lib/safety';
import type { AnimalId, Answer, FollowUpQuestion, Question } from '../types';

type Step = { kind: 'main'; q: Question } | { kind: 'follow'; q: FollowUpQuestion };

/** 채팅 transcript의 한 줄 */
type ChatItem = {
  id: string;
  role: 'bot' | 'me';
  text: string;
  /** 몇 번째 스텝(질문)에 속하는지 — 뒤로 가기 시 되감기 기준 */
  step: number;
};

const TEXT_MAX = 200;
const BOT_NAME = 'B-Five';

let seq = 0;
const msgId = () => `qmsg-${Date.now()}-${++seq}`;

function questionText(step: Step): string {
  return step.q.title;
}

/**
 * 반구조화 가입 질문 — 채팅 형태.
 * 왼쪽 버블로 질문이 오고, 아래 채팅 입력창으로 답한다.
 * 꼬리 질문도 같은 대화창에서 이어서 온다.
 * 모든 질문이 끝나면 페르소나 아바타가 중앙으로 커지고, 궤도가 LLM 카드 작성 완료까지 돈다.
 */
export function Questionnaire({
  onDone,
  onBack,
  onContinue,
  animal,
  nickname,
}: {
  onDone: (answers: Answer[]) => Promise<void> | void;
  onBack: () => void;
  /** 카드 작성 완료 후 프로필 둘러보기로 이동 */
  onContinue: () => void;
  /** 왼쪽에 표시할 페르소나 프로필 아바타 */
  animal: AnimalId;
  nickname: string;
}) {
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [steps, setSteps] = useState<Step[]>([{ kind: 'main', q: QUESTIONS[0] }]);
  const [index, setIndex] = useState(0);
  const [messages, setMessages] = useState<ChatItem[]>([
    { id: msgId(), role: 'bot', text: QUESTIONS[0].title, step: 0 },
  ]);
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [piiWarn, setPiiWarn] = useState<string | null>(null);
  const [phase, setPhase] = useState<'chat' | 'writing' | 'done' | 'error'>('chat');
  const orderedRef = useRef<Answer[]>([]);
  const timer = useRef<number | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const step = steps[index];
  const q = step.q;
  const isFollow = step.kind === 'follow';
  const mainIndex = QUESTIONS.findIndex(
    (mq) => mq.id === (step.kind === 'main' ? step.q.id : step.q.parentId),
  );

  useEffect(() => {
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, typing]);

  const askNext = (nextStep: Step, nextIndex: number) => {
    setTyping(true);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setTyping(false);
      setMessages((m) => [...m, { id: msgId(), role: 'bot', text: questionText(nextStep), step: nextIndex }]);
    }, 700);
  };

  /** 마지막 답변 뒤: 페르소나 카드 작성(LLM) 시작 */
  const finish = (ordered: Answer[]) => {
    orderedRef.current = ordered;
    setPhase('writing');
    setServerError(null);
    setBusy(true);
    Promise.resolve(onDone(ordered))
      .then(() => setPhase('done'))
      .catch((err: unknown) => {
        setServerError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.');
        setPhase('error');
      })
      .finally(() => setBusy(false));
  };

  /** 답변 확정 → 사용자 버블 추가 → 다음 질문(또는 완료) */
  const commit = (answer: Answer, display: string) => {
    if (typing || busy) return;
    const committed = { ...answers, [q.id]: answer };
    setAnswers(committed);
    setMessages((m) => [...m, { id: msgId(), role: 'me', text: display, step: index }]);
    setText('');
    setPiiWarn(null);

    const base = steps.slice(0, index + 1);
    const upcoming: Step[] = [];
    if (step.kind === 'main') {
      const fu = step.q.followUp?.(answer) ?? null;
      const used = base.filter((s) => s.kind === 'follow').length;
      if (fu && used < MAX_FOLLOW_UPS) upcoming.push({ kind: 'follow', q: fu });
    }
    const nextMain = QUESTIONS[mainIndex + 1];

    if (upcoming.length === 0 && !nextMain) {
      const ordered = [...base].map((s) => committed[s.q.id]).filter(Boolean);
      finish(ordered);
      return;
    }
    if (upcoming.length === 0) upcoming.push({ kind: 'main', q: nextMain });
    setSteps([...base, ...upcoming]);
    setIndex(index + 1);
    askNext(upcoming[0], index + 1);
  };

  const sendText = () => {
    const body = text.trim();
    if (!body || typing || busy) return;
    const pii = detectPersonalInfo(body);
    if (pii.length > 0) {
      setPiiWarn(`${pii.join(', ')}(으)로 보이는 내용은 지워 주세요. 페르소나에는 필요하지 않아요.`);
      return;
    }
    commit({ questionId: q.id, choiceIds: [], text: body }, body);
  };

  const skipFollow = () => {
    if (step.kind !== 'follow' || typing || busy) return;
    commit({ questionId: q.id, choiceIds: [], text: '' }, '건너뛰기');
  };

  const prev = () => {
    if (index === 0 || typing || busy) {
      if (index === 0) onBack();
      return;
    }
    if (timer.current) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    const target = index - 1;
    // 현재 스텝의 교환과 이전 질문의 답변 버블을 되감는다 (이전 질문이 다시 대기 상태)
    setMessages((m) => m.filter((msg) => msg.step < target || (msg.step === target && msg.role === 'bot')));
    setIndex(target);
    const prevQid = steps[target].q.id;
    const prevAns = answers[prevQid];
    setText(prevAns?.text ?? '');
    setPiiWarn(null);
  };

  const progress = Math.round(((mainIndex + (isFollow ? 0.5 : 0)) / QUESTIONS.length) * 100);

  /** 질문 다시 답하기: 처음 질문으로 초기화 */
  const reset = () => {
    if (timer.current) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    setAnswers({});
    setSteps([{ kind: 'main', q: QUESTIONS[0] }]);
    setIndex(0);
    setMessages([{ id: msgId(), role: 'bot', text: QUESTIONS[0].title, step: 0 }]);
    setText('');
    setTyping(false);
    setServerError(null);
    setPiiWarn(null);
    orderedRef.current = [];
    setPhase('chat');
  };

  // 완성 화면: 중앙 아바타 + 궤도. 카드 작성이 끝나면 버튼이 활성화된다
  if (phase === 'writing' || phase === 'done') {
    const done = phase === 'done';
    return (
      <main className="screen screen--center">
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
        {!done && <p className="muted small">페르소나 카드를 작성하고 있어요…</p>}
        <div className="hero__actions">
          <button className="btn btn--primary btn--block" disabled={!done} onClick={onContinue}>
            프로필 둘러보기
          </button>
          <button className="btn btn--ghost btn--block" disabled={!done} onClick={reset}>
            질문 다시 답하기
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
            onClick={() => finish(orderedRef.current)}
            disabled={busy}
          >
            다시 시도
          </button>
          <button className="btn btn--ghost btn--block" onClick={reset}>
            처음부터 다시 답하기
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="chat">
      <div className="q-top">
        <button className="btn btn--ghost btn--sm" onClick={prev} aria-label="이전">
          ←
        </button>
        <div className="progress" aria-label={`진행률 ${progress}%`}>
          <div className="progress__bar" style={{ width: `${Math.max(progress, 4)}%` }} />
        </div>
        <span className="q-count">
          {mainIndex + 1}/{QUESTIONS.length}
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

        {isFollow && (
          <div className="choices">
            <button type="button" className="choice" onClick={skipFollow}>
              건너뛰기
            </button>
          </div>
        )}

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
            placeholder={q.textPlaceholder ?? '답변 입력'}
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
