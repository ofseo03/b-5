import { useEffect, useRef, useState } from 'react';
import { ProfileAvatar, Notice } from '../components/ui';
import type { Api, RefineState } from '../api/types';
import type { AnimalId } from '../types';

type ChatItem = { id: string; role: 'bot' | 'me'; text: string };

const TEXT_MAX = 200;
const BOT_NAME = 'B-Five';

let seq = 0;
const msgId = () => `rmsg-${Date.now()}-${++seq}`;

/**
 * 페르소나 구체화 대화 — 가입 질문과 같은 채팅 형태.
 * 카드를 만든 뒤 질문·답변을 최대 5번 더 나누고, 답변에서 새로 드러난 내용은 페르소나에 덧붙는다.
 * 결과 카드는 이 화면에도, 다른 화면에도 보여 주지 않는다 (진행 횟수만 보여 준다).
 */
export function PersonaRefine({
  api,
  animal,
  photo,
  onBack,
}: {
  api: Api;
  /** 왼쪽에 표시할 아바타 */
  animal: AnimalId | null;
  /** 가입할 때 고른 사람 캐릭터 사진 (없으면 동물 캐릭터) */
  photo?: string | null;
  onBack: () => void;
}) {
  const [state, setState] = useState<RefineState | null>(null);
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  /** 답변 입력창: 보내고 나서도 포커스를 지켜 휴대폰 키보드가 닫히지 않게 한다 */
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

  // 다음 질문이 나오면 바로 이어서 쓸 수 있게 입력창에 포커스를 준다
  useEffect(() => {
    if (!busy && state?.question) inputRef.current?.focus({ preventScroll: true });
  }, [busy, state]);

  const say = (...lines: string[]) =>
    setMessages((m) => [...m, ...lines.map((line) => ({ id: msgId(), role: 'bot' as const, text: line }))]);

  /** 남은 횟수가 있으면 다음 질문을 받아 온다 */
  const ask = async (current: RefineState, before: string[] = []) => {
    if (current.turns >= current.maxTurns) {
      setState(current);
      say(...before, `추가 대화 ${current.maxTurns}번을 모두 마쳤어요. 들려준 이야기는 페르소나에 잘 더해 뒀어요 🐾`);
      return;
    }
    const next = current.question ? current : await api.nextRefineQuestion();
    setState(next);
    say(...before, ...(next.question ? [next.question.text] : []));
  };

  const load = () => {
    setBusy(true);
    setError(null);
    api
      .getRefine()
      .then((s) => ask(s))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.'))
      .finally(() => setBusy(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = () => {
    const body = text.trim();
    if (!body || busy || !state?.question) return;
    setMessages((m) => [...m, { id: msgId(), role: 'me', text: body }]);
    setText('');
    // 전송한 뒤에도 키보드가 열려 있도록 (누른 그 순간에 포커스를 지켜야 휴대폰이 키보드를 닫지 않는다)
    inputRef.current?.focus({ preventScroll: true });
    setError(null);
    setBusy(true);
    let answered = false;
    api
      .answerRefine(body)
      .then((s) => {
        answered = true;
        setState(s);
        return ask(s, ['고마워요! 페르소나에 살짝 더해 뒀어요.']);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.');
        // 답변이 저장되지 않았다면 입력창으로 되돌린다
        if (!answered) {
          setMessages((m) => m.slice(0, -1));
          setText(body);
        }
      })
      .finally(() => setBusy(false));
  };

  const turns = state?.turns ?? 0;
  const maxTurns = state?.maxTurns ?? 5;
  const finished = state !== null && turns >= maxTurns;
  /** 질문을 받아 오지 못한 상태 (다시 시도할 수 있다) */
  const stalled = !busy && !finished && !state?.question;

  return (
    <main className="chat">
      <div className="q-top">
        <button className="btn btn--ghost btn--sm" onClick={onBack} aria-label="이전 화면">
          ←
        </button>
        <div className="progress" aria-label={`추가 대화 ${turns}/${maxTurns}`}>
          <div className="progress__bar" style={{ width: `${Math.max((turns / maxTurns) * 100, 4)}%` }} />
        </div>
        <span className="q-count">
          {turns}/{maxTurns}
        </span>
      </div>

      <Notice title="페르소나와 더 이야기하기">
        질문에 답할수록 내 페르소나가 더 나다워져요. 최대 {maxTurns}번까지 이야기할 수 있고, 들려준 내용은 지금
        페르소나에 덧붙여져요. 완성된 카드는 따로 보여 드리지 않아요.
      </Notice>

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
        {busy && (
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
        {error && <p className="field__help field__help--error">{error}</p>}
        {finished ? (
          <button className="btn btn--primary btn--block" onClick={onBack}>
            돌아가기
          </button>
        ) : stalled ? (
          <button className="btn btn--primary btn--block" onClick={load}>
            다시 시도
          </button>
        ) : (
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            {/* 다음 질문을 기다리는 동안에도 입력창을 끄지 않는다 (끄면 포커스가 빠져 키보드가 닫힌다). 전송만 막는다 */}
            <input
              ref={inputRef}
              className="input composer__input"
              value={text}
              maxLength={TEXT_MAX}
              placeholder="답변 입력"
              enterKeyHint="send"
              onChange={(e) => {
                setText(e.target.value);
                }}
              aria-label="답변 입력"
            />
            <button
              className="btn btn--primary composer__send"
              type="submit"
              disabled={busy || !text.trim()}
              // 전송 버튼을 눌러도 포커스가 입력창에 남게 한다
              onMouseDown={(e) => e.preventDefault()}
            >
              전송
            </button>
          </form>
        )}
      </footer>
    </main>
  );
}
