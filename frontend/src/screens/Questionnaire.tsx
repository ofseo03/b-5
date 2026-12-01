import { useEffect, useMemo, useState } from 'react';
import type { OnboardingStep, PersonaView } from '../api';
import { Notice } from '../components/ui';
import { detectPersonalInfo } from '../lib/safety';
import type { Answer } from '../types';

const TEXT_MAX = 200;

type Pending = Exclude<OnboardingStep, { step: 'done' }>;

/**
 * 반구조화 가입 질문. 한 번에 한 질문씩 답하고, 답변마다 다음 질문 또는 꼬리 질문(최대 2개)을 받는다.
 * 서버 모드에서는 답변마다 카드 섹션이 작성되므로 진행 상황이 서버에 남는다.
 */
export function Questionnaire({
  start,
  answer,
  onDone,
  onBack,
}: {
  start: () => Promise<OnboardingStep>;
  answer: (a: Answer) => Promise<OnboardingStep>;
  onDone: (persona: PersonaView) => void;
  /** 없으면 뒤로 가기 버튼을 숨긴다 (가입 직후에는 돌아갈 곳이 없다) */
  onBack?: () => void;
}) {
  const [step, setStep] = useState<Pending | null>(null);
  const [choiceIds, setChoiceIds] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const accept = (s: OnboardingStep) => {
    if (s.step === 'done') return onDone(s.persona);
    setStep(s);
    setChoiceIds([]);
    setText('');
  };

  const load = () => {
    setServerError(null);
    start()
      .then(accept)
      .catch((err: unknown) => setServerError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.'));
  };

  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pii = useMemo(() => detectPersonalInfo(text), [text]);

  if (!step) {
    return (
      <main className="screen screen--center">
        {serverError ? (
          <>
            <Notice tone="warn">{serverError}</Notice>
            <button className="btn btn--primary btn--block" onClick={load}>
              다시 시도
            </button>
            {onBack && (
              <button className="btn btn--ghost btn--block" onClick={onBack}>
                돌아가기
              </button>
            )}
          </>
        ) : (
          <p className="center muted">질문을 불러오는 중…</p>
        )}
      </main>
    );
  }

  const q = step.question;
  const isFollowUp = step.step === 'followUp';
  const choices = q.choices ?? [];
  const textRequired = q.textRequired ?? true;

  const toggleChoice = (id: string) => {
    if (q.select === 'single') return setChoiceIds([id]);
    if (choiceIds.includes(id)) return setChoiceIds(choiceIds.filter((c) => c !== id));
    if (choiceIds.length >= (q.maxSelect ?? Infinity)) return;
    setChoiceIds([...choiceIds, id]);
  };

  const valid =
    pii.length === 0 &&
    (choices.length === 0 || choiceIds.length > 0) &&
    (!textRequired || text.trim().length > 0);

  const submit = () => {
    if (!valid || busy) return;
    setBusy(true);
    setServerError(null);
    answer({ questionId: q.id, choiceIds, text: text.trim() })
      .then(accept)
      .catch((err: unknown) => setServerError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.'))
      .finally(() => setBusy(false));
  };

  const progress = Math.round(((step.index + (isFollowUp ? 0.5 : 0)) / step.total) * 100);
  const isLastMain = step.index === step.total - 1;

  return (
    <main className="screen">
      <div className="q-top">
        {onBack ? (
          <button className="btn btn--ghost btn--sm" onClick={onBack} aria-label="이전">
            ←
          </button>
        ) : null}
        <div className="progress" aria-label={`진행률 ${progress}%`}>
          <div className="progress__bar" style={{ width: `${Math.max(progress, 4)}%` }} />
        </div>
        <span className="q-count">
          {step.index + 1}/{step.total}
        </span>
      </div>
      <p className="muted small">약 5~10분이면 끝나요 · 꼬리 질문은 최대 {step.maxFollowUps}개</p>

      {isFollowUp && (
        <p className="followup-label">
          💭 꼬리 질문 {step.followUpsUsed + 1}/{step.maxFollowUps}
        </p>
      )}
      <h1 className="q-title">{q.title}</h1>
      {q.helper && <p className="muted">{q.helper}</p>}

      {choices.length > 0 && (
        <div className="choices" role={q.select === 'single' ? 'radiogroup' : 'group'}>
          {choices.map((c) => {
            const selected = choiceIds.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                role={q.select === 'single' ? 'radio' : 'checkbox'}
                aria-checked={selected}
                className={`choice${selected ? ' is-selected' : ''}`}
                onClick={() => toggleChoice(c.id)}
              >
                {c.label}
              </button>
            );
          })}
        </div>
      )}

      {(textRequired || q.textPlaceholder) && (
        <label className="field">
          <textarea
            className="input textarea"
            rows={3}
            maxLength={TEXT_MAX}
            value={text}
            placeholder={q.textPlaceholder}
            onChange={(e) => setText(e.target.value)}
          />
          <span className={`field__help${pii.length ? ' field__help--error' : ''}`}>
            {pii.length > 0
              ? `${pii.join(', ')}(으)로 보이는 내용은 지워 주세요. 페르소나에는 필요하지 않아요.`
              : `${text.length}/${TEXT_MAX} · 개인정보는 적지 말아 주세요`}
          </span>
        </label>
      )}

      {pii.length > 0 && (
        <Notice tone="warn">개인정보는 페르소나 생성에 필요하지 않아요. 지운 뒤 계속할 수 있어요.</Notice>
      )}

      {serverError && <Notice tone="warn">{serverError}</Notice>}
      <div className="bottom-actions">
        <button className="btn btn--primary btn--block" onClick={submit} disabled={!valid || busy}>
          {busy ? '답변을 정리하는 중…' : isLastMain && !isFollowUp ? '내 페르소나 만들기' : '다음'}
        </button>
      </div>
    </main>
  );
}
