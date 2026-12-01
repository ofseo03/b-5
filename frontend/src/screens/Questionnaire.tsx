import { useMemo, useState } from 'react';
import { MAX_FOLLOW_UPS, QUESTIONS } from '../data/questions';
import { Notice } from '../components/ui';
import { detectPersonalInfo } from '../lib/safety';
import type { Answer, FollowUpQuestion, Question } from '../types';

type Step = { kind: 'main'; q: Question } | { kind: 'follow'; q: FollowUpQuestion };

const TEXT_MAX = 200;

/**
 * 반구조화 가입 질문.
 * 메인 질문 6개 + 답변에 따라 꼬리 질문 최대 2개.
 */
export function Questionnaire({
  onDone,
  onBack,
}: {
  onDone: (answers: Answer[]) => Promise<void> | void;
  onBack: () => void;
}) {
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [steps, setSteps] = useState<Step[]>([{ kind: 'main', q: QUESTIONS[0] }]);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const step = steps[index];
  const qid = step.q.id;
  const current: Answer = answers[qid] ?? { questionId: qid, choiceIds: [], text: '' };
  const followUpsUsed = steps.slice(0, index).filter((s) => s.kind === 'follow').length;
  const mainIndex = QUESTIONS.findIndex(
    (q) => q.id === (step.kind === 'main' ? step.q.id : step.q.parentId),
  );

  const pii = useMemo(() => detectPersonalInfo(current.text), [current.text]);

  const update = (patch: Partial<Answer>) =>
    setAnswers((prev) => ({ ...prev, [qid]: { ...current, ...patch } }));

  const toggleChoice = (choiceId: string) => {
    if (step.kind !== 'main') return;
    const q = step.q;
    if (q.select === 'single') return update({ choiceIds: [choiceId] });
    const has = current.choiceIds.includes(choiceId);
    if (has) return update({ choiceIds: current.choiceIds.filter((c) => c !== choiceId) });
    if (current.choiceIds.length >= (q.maxSelect ?? Infinity)) return;
    update({ choiceIds: [...current.choiceIds, choiceId] });
  };

  const valid = (() => {
    if (pii.length > 0) return false;
    if (step.kind === 'follow') return true; // 꼬리 질문은 건너뛸 수 있다
    const q = step.q;
    if (q.select !== 'none' && current.choiceIds.length === 0) return false;
    if (q.textRequired && current.text.trim().length === 0) return false;
    return true;
  })();

  const next = () => {
    if (!valid) return;
    const committed = { ...answers, [qid]: current };
    setAnswers(committed);

    // 이미 다음 단계가 만들어져 있다면(뒤로 갔다가 다시 온 경우) 경로를 다시 계산
    const base = steps.slice(0, index + 1);
    const upcoming: Step[] = [];
    if (step.kind === 'main') {
      const fu = step.q.followUp?.(current) ?? null;
      const used = base.filter((s) => s.kind === 'follow').length;
      if (fu && used < MAX_FOLLOW_UPS) upcoming.push({ kind: 'follow', q: fu });
    }
    const nextMain = QUESTIONS[mainIndex + 1];
    if (upcoming.length === 0 && !nextMain) {
      const ordered = [...base].map((s) => committed[s.q.id]).filter(Boolean);
      setBusy(true);
      setServerError(null);
      Promise.resolve(onDone(ordered))
        .catch((err: unknown) => setServerError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.'))
        .finally(() => setBusy(false));
      return;
    }
    if (upcoming.length === 0 && nextMain) upcoming.push({ kind: 'main', q: nextMain });
    setSteps([...base, ...upcoming]);
    setIndex(index + 1);
  };

  const prev = () => (index === 0 ? onBack() : setIndex(index - 1));

  const progress = Math.round(((mainIndex + (step.kind === 'follow' ? 0.5 : 0)) / QUESTIONS.length) * 100);
  const pendingFollowUp =
    step.kind === 'main' && followUpsUsed < MAX_FOLLOW_UPS ? step.q.followUp?.(current) ?? null : null;
  const isLast = !QUESTIONS[mainIndex + 1] && !pendingFollowUp;

  return (
    <main className="screen">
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
      <p className="muted small">약 5~10분이면 끝나요 · 꼬리 질문은 최대 {MAX_FOLLOW_UPS}개</p>

      {step.kind === 'follow' && (
        <p className="followup-label">
          💭 꼬리 질문 {followUpsUsed + 1}/{MAX_FOLLOW_UPS} · 건너뛰어도 괜찮아요
        </p>
      )}
      <h1 className="q-title">{step.q.title}</h1>
      {step.kind === 'main' && step.q.helper && <p className="muted">{step.q.helper}</p>}

      {step.kind === 'main' && step.q.choices.length > 0 && (
        <div className="choices" role={step.q.select === 'single' ? 'radiogroup' : 'group'}>
          {step.q.choices.map((c) => {
            const selected = current.choiceIds.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                role={step.q.select === 'single' ? 'radio' : 'checkbox'}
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

      {(step.kind === 'follow' || step.q.textPlaceholder) && (
        <label className="field">
          <textarea
            className="input textarea"
            rows={3}
            maxLength={TEXT_MAX}
            value={current.text}
            placeholder={step.q.textPlaceholder}
            onChange={(e) => update({ text: e.target.value })}
          />
          <span className={`field__help${pii.length ? ' field__help--error' : ''}`}>
            {pii.length > 0
              ? `${pii.join(', ')}(으)로 보이는 내용은 지워 주세요. 페르소나에는 필요하지 않아요.`
              : `${current.text.length}/${TEXT_MAX} · 개인정보는 적지 말아 주세요`}
          </span>
        </label>
      )}

      {pii.length > 0 && (
        <Notice tone="warn">개인정보는 페르소나 생성에 필요하지 않아요. 지운 뒤 계속할 수 있어요.</Notice>
      )}

      {serverError && <Notice tone="warn">{serverError}</Notice>}
      <div className="bottom-actions">
        <button className="btn btn--primary btn--block" onClick={next} disabled={!valid || busy}>
          {isLast ? '내 페르소나 만들기' : step.kind === 'follow' && !current.text.trim() ? '건너뛰기' : '다음'}
        </button>
      </div>
    </main>
  );
}
