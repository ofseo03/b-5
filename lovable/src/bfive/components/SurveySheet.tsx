import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Api } from '../api';
import { PHASE_ITEMS, SCALE, SCALE_LABELS, SURVEY_QUESTIONS, phaseCopy, type SurveyAnswer, type SurveyItem, type SurveyPhase, type SurveyRole } from '../lib/survey';
import { saveSurvey } from '../lib/surveySave';

/**
 * 설문 바텀시트 ('불확실성 감소 이론' A/B 실험).
 * - 한 화면에 그 단계의 문항을 모두 보여 주고, 문항마다 1~5 원형 버튼을 한 번 눌러 고른다.
 * - 버튼 아래 양 끝에 '전혀 그렇지 않다' · '매우 그렇다'.
 * - 모든 문항에 답해야 '완료'가 켜진다. 건너뛰기 버튼은 두지 않는다 (모든 응답을 받기 위해).
 * - 끌어서 닫기·바깥 눌러 닫기·Esc 닫기도 없다 (완료로만 닫힌다 → 응답이 애매하게 남지 않는다).
 */
export function SurveySheet({
  phase,
  role = 'initiator',
  onDone,
}: {
  /** 띄울 단계. null이면 닫힌다 */
  phase: SurveyPhase | null;
  /** 응답자의 역할: 요청을 받은 사람의 사전 설문은 머리말이 '수락 전'이다 (문항은 같다) */
  role?: SurveyRole;
  /** 완료(점수). 저장은 부모가 하고, 실패해도 다음 화면으로 간다 */
  onDone: (answer: SurveyAnswer) => void;
}) {
  const [scores, setScores] = useState<Partial<Record<SurveyItem, number>>>({});

  // 새 설문을 열 때마다 이전 선택을 지운다
  useEffect(() => {
    setScores({});
  }, [phase]);

  if (!phase) return null;
  const items = PHASE_ITEMS[phase];
  const copy = phaseCopy(phase, role);
  const complete = items.every((item) => scores[item] !== undefined);
  const titleId = `survey-title-${phase}`;

  return (
    <div className="sheet-backdrop">
      <section className="sheet survey" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="survey__head">
          <div className="survey__heading">
            <h2 className="survey__title" id={titleId}>
              {copy.title}
            </h2>
            <p className="survey__lead">
              {copy.lead} <span className="survey__time">약 10초</span>
            </p>
          </div>
        </header>

        <ol className="survey__list">
          {items.map((item, index) => (
            <li key={item} className="survey__item">
              <p className="survey__question" id={`survey-${phase}-${item}`}>
                <span className="survey__num">{index + 1}</span>
                {SURVEY_QUESTIONS[item]}
              </p>
              <div className="survey__scale" role="radiogroup" aria-labelledby={`survey-${phase}-${item}`}>
                {SCALE.map((value) => {
                  const selected = scores[item] === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={`${value}점${value === 1 ? ` (${SCALE_LABELS.low})` : value === 5 ? ` (${SCALE_LABELS.high})` : ''}`}
                      className={`survey__dot${selected ? ' is-selected' : ''}`}
                      onClick={() => setScores((s) => ({ ...s, [item]: value }))}
                    >
                      {value}
                    </button>
                  );
                })}
              </div>
              <div className="survey__ends" aria-hidden>
                <span>{SCALE_LABELS.low}</span>
                <span>{SCALE_LABELS.high}</span>
              </div>
            </li>
          ))}
        </ol>

        <button
          type="button"
          className="btn btn--primary btn--block"
          disabled={!complete}
          onClick={() => complete && onDone({ phase, skipped: false, ...scores })}
        >
          완료
        </button>
      </section>
    </div>
  );
}

/**
 * 설문 흐름 공통 처리: 띄울 단계인지 서버(데모는 브라우저)에 묻고 → 시트를 띄우고 → 저장한 뒤 다음 화면으로.
 * ask()는 설문이 끝나거나(완료) 띄울 필요가 없으면 끝나는 Promise를 돌려준다.
 * 저장이 실패해도 사용자를 막지 않는다 (설문 때문에 대화가 막히면 안 된다). 연결 문제로 실패한 저장은 뒤에서 다시 보낸다.
 * 설문은 한 번에 하나만 띄운다: ask()가 겹치면 앞의 설문이 끝난 뒤에 다음 것을 확인한다.
 */
export function useSurvey(api: Api): { ask: (roomId: string, phase: SurveyPhase) => Promise<void>; sheet: ReactNode } {
  const [open, setOpen] = useState<{ roomId: string; phase: SurveyPhase; role: SurveyRole } | null>(null);
  const resolveRef = useRef<(() => void) | null>(null);
  /** 앞서 부른 ask()들. 겹쳐 띄우면 먼저 띄운 설문의 Promise가 끝나지 않으므로 차례로 처리한다 */
  const chainRef = useRef<Promise<void>>(Promise.resolve());

  const ask = useCallback(
    (roomId: string, phase: SurveyPhase) => {
      const run = chainRef.current.then(async () => {
        let role: SurveyRole;
        try {
          const status = await api.getSurvey(roomId);
          if (!status.due.includes(phase)) return;
          role = status.role ?? 'initiator';
        } catch {
          return;
        }
        await new Promise<void>((resolve) => {
          resolveRef.current = resolve;
          setOpen({ roomId, phase, role });
        });
      });
      chainRef.current = run;
      return run;
    },
    [api],
  );

  const onDone = useCallback(
    (answer: SurveyAnswer) => {
      const current = open;
      setOpen(null);
      const resolve = resolveRef.current;
      resolveRef.current = null;
      if (!current) return resolve?.();
      void saveSurvey(api, current.roomId, answer).finally(() => resolve?.());
    },
    [api, open],
  );

  return { ask, sheet: <SurveySheet phase={open?.phase ?? null} role={open?.role ?? "initiator"} onDone={onDone} /> };
}
