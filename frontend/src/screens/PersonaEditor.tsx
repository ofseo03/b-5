import { useMemo, useState } from 'react';
import { Notice } from '../components/ui';
import { CARD_LIMITS, normalizeCard, validateCard, type CardEdit, type CardField } from '../lib/cardEdit';
import { josa } from '../lib/josa';

type ListField = 'hobbies' | 'personality' | 'values';

/**
 * 페르소나 카드 직접 고치기.
 * 형식(성격·말투·취미·소중히 여기는 것·하루 + 한 줄 소개)은 그대로 두고, 내용만 내 말로 다듬는다.
 * 저장 전·후 모두 같은 규칙(lib/cardEdit.ts, 서버 domain/cardEdit.ts)으로 검사한다.
 */
export function PersonaEditor({
  user,
  persona,
  onSave,
  onDone,
  onCancel,
}: {
  user: { nickname: string };
  persona: CardEdit;
  onSave: (card: CardEdit) => Promise<CardEdit>;
  onDone: (persona: CardEdit) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<CardEdit>(() => ({ ...persona }));
  const [newItem, setNewItem] = useState<Record<ListField, string>>({ hobbies: '', personality: '', values: '' });
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const problem = useMemo(() => validateCard(normalizeCard(draft)), [draft]);
  const errorFor = (field: CardField) => (problem?.field === field ? problem.message : null);

  const set = <K extends keyof CardEdit>(key: K, value: CardEdit[K]) => {
    setServerError(null);
    setDraft((d) => ({ ...d, [key]: value }));
  };

  const addItem = (field: ListField) => {
    const value = newItem[field].trim();
    if (!value) return;
    set(field, [...draft[field], value]);
    setNewItem((n) => ({ ...n, [field]: '' }));
  };

  const removeItem = (field: ListField, index: number) =>
    set(
      field,
      draft[field].filter((_, i) => i !== index),
    );

  const save = () => {
    if (problem || busy) return;
    setBusy(true);
    setServerError(null);
    onSave(normalizeCard(draft))
      .then(onDone)
      .catch((err: unknown) => setServerError(err instanceof Error ? err.message : '저장하지 못했어요.'))
      .finally(() => setBusy(false));
  };

  const listEditor = (field: ListField, label: string, placeholder: string, sentence = false) => {
    const limit = CARD_LIMITS[field];
    const full = draft[field].length >= limit.max;
    return (
      <fieldset className="field">
        <legend className="field__label">
          {label} <span className="muted small">({draft[field].length}/{limit.max})</span>
        </legend>
        {sentence ? (
          draft[field].map((item, i) => (
            <div key={i} className="edit-row">
              <textarea
                className="input textarea"
                rows={2}
                maxLength={limit.itemMax}
                value={item}
                onChange={(e) => set(field, draft[field].map((x, j) => (j === i ? e.target.value : x)))}
                aria-label={`${label} ${i + 1}`}
              />
              <button type="button" className="link-btn" onClick={() => removeItem(field, i)} aria-label={`${label} ${i + 1} 지우기`}>
                지우기
              </button>
            </div>
          ))
        ) : (
          <ul className="tags">
            {draft[field].map((item, i) => (
              <li key={`${item}-${i}`} className="tag tag--plain">
                #{item}{' '}
                <button type="button" className="link-btn" onClick={() => removeItem(field, i)} aria-label={`${item} 지우기`}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
        {!full && (
          <div className="edit-row">
            <input
              className="input"
              value={newItem[field]}
              maxLength={limit.itemMax}
              placeholder={placeholder}
              onChange={(e) => setNewItem((n) => ({ ...n, [field]: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addItem(field);
                }
              }}
              aria-label={`${label} 추가`}
            />
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => addItem(field)} disabled={!newItem[field].trim()}>
              추가
            </button>
          </div>
        )}
        {errorFor(field) && <span className="field__help field__help--error">{errorFor(field)}</span>}
      </fieldset>
    );
  };

  return (
    <main className="screen">
      <h1 className="screen__title">내 페르소나 카드</h1>
      <Notice title="내 말로 다듬어 보세요">
        다른 사람은 먼저 이 카드로 만든 <b>AI 페르소나</b>와 대화해요. AI가 정리한 내용을 내 말로 고치거나 빼고 싶은
        내용을 지울 수 있어요. 연락처 같은 개인정보와 "○○형입니다" 같은 단정 표현은 저장되지 않아요.
      </Notice>

      <label className="field">
        <span className="field__label">상태 메시지 · 한 줄 소개 (선택)</span>
        <input
          className="input"
          value={draft.intro}
          maxLength={CARD_LIMITS.intro.max}
          placeholder={`예: 주말엔 카페에서 책 읽는 ${josa(user.nickname, '이에요', '예요')}`}
          onChange={(e) => set('intro', e.target.value)}
        />
        <span className={`field__help${errorFor('intro') ? ' field__help--error' : ''}`}>
          {errorFor('intro') ?? `추천 카드에 이름 아래로 보여요 (${draft.intro.length}/${CARD_LIMITS.intro.max})`}
        </span>
      </label>

      {listEditor('personality', '🧡 성격', '예: 천천히 친해지는 편이에요', true)}

      <label className="field">
        <span className="field__label">💬 말투</span>
        <input
          className="input"
          value={draft.tone}
          maxLength={CARD_LIMITS.tone.max}
          onChange={(e) => set('tone', e.target.value)}
        />
        <span className={`field__help${errorFor('tone') ? ' field__help--error' : ''}`}>
          {errorFor('tone') ?? '내 AI 페르소나가 이 말투로 대화해요.'}
        </span>
      </label>

      {listEditor('hobbies', '🎈 취미', '예: 보드게임')}
      {listEditor('values', '🤝 소중히 여기는 것', '예: 솔직함')}

      <label className="field">
        <span className="field__label">🌤️ 함께 보내고 싶은 하루</span>
        <textarea
          className="input textarea"
          rows={3}
          maxLength={CARD_LIMITS.ideal.max}
          value={draft.ideal}
          onChange={(e) => set('ideal', e.target.value)}
        />
        <span className={`field__help${errorFor('ideal') ? ' field__help--error' : ''}`}>
          {errorFor('ideal') ?? `${draft.ideal.length}/${CARD_LIMITS.ideal.max}`}
        </span>
      </label>

      {serverError && <Notice tone="warn">{serverError}</Notice>}
      <div className="bottom-actions bottom-actions--stack">
        <button className="btn btn--primary btn--block" onClick={save} disabled={!!problem || busy}>
          {busy ? '저장하는 중…' : '저장하기'}
        </button>
        <button className="btn btn--ghost btn--block" onClick={onCancel} disabled={busy}>
          취소
        </button>
      </div>
    </main>
  );
}
