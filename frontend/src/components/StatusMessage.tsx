import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Api } from '../api';
import { INTRO_MAX, introProblem, normalizeIntro } from '../lib/intro';
import { Notice, Sheet } from './ui';

/** 상태 메시지에 필요한 API만 받는다 (테스트·데모에서 바꿔 끼우기 쉽게) */
type IntroApi = Pick<Api, 'mode' | 'getIntro' | 'suggestIntros' | 'setIntro'>;

/**
 * 마이 화면: 내 상태 메시지(한 줄 소개).
 * - 다른 사람에게 보이는 내 프로필(둘러보기 카드 등)에서 사진·닉네임 아래에 한 줄로 보이는 글이다.
 * - 토키를 만들면 AI가 카드로 추천한 문장이 기본값으로 들어가 있다.
 * - '수정'을 누르면 시트에서 AI 추천 후보를 받아 고르거나, 직접 고쳐 쓸 수 있다.
 */
export function StatusMessage({ api }: { api: IntroApi }) {
  /** 지금 다른 사람에게 보이는 상태 메시지 (불러오기 전에는 null) */
  const [intro, setIntro] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .getIntro()
      .then((res) => alive && setIntro(res.intro))
      .catch(() => alive && setLoadError(true));
    return () => {
      alive = false;
    };
  }, [api]);

  const startEdit = () => {
    setText(intro ?? '');
    setSuggestions([]);
    setSuggestError(null);
    setSaveError(null);
    setOpen(true);
  };

  /** AI 추천 후보를 받는다 (저장은 하지 않는다. 고른 뒤 '저장'을 눌러야 바뀐다) */
  const suggest = async () => {
    if (suggesting) return;
    setSuggesting(true);
    setSuggestError(null);
    try {
      setSuggestions(await api.suggestIntros());
    } catch (err) {
      setSuggestError(err instanceof Error ? err.message : '추천을 만들지 못했어요. 직접 적어 주세요.');
    } finally {
      setSuggesting(false);
    }
  };

  // 저장 버튼을 막는 이유 (서버와 같은 규칙: 한 줄로 정리해 1~60자, 단정 표현 금지)
  const problem = introProblem(text);
  const unchanged = normalizeIntro(text) === intro;

  const save = async () => {
    if (problem || unchanged || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      setIntro(await api.setIntro(text));
      setOpen(false);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : '저장하지 못했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="status-msg">
        <p className="status-msg__text" aria-live="polite">
          {intro ?? (loadError ? '상태 메시지를 불러오지 못했어요.' : '\u00a0')}
        </p>
        <button type="button" className="link-btn status-msg__edit" onClick={startEdit} disabled={intro === null}>
          상태 메시지 수정
        </button>
      </div>

      {/*
        시트는 body에 붙인다: 이 줄은 마이 화면의 프로필 카드(transform·backdrop-filter가 있는 상자) 안에 있어서,
        그 안에 두면 화면 고정(fixed) 위치가 카드 기준으로 틀어진다.
        시트 안에서 시작한 터치가 마이 화면의 '아래로 밀어 둘러보기로' 제스처로 이어지지 않게 막는다.
      */}
      {createPortal(
        <div onPointerDown={(e) => e.stopPropagation()}>
          <Sheet open={open} title="상태 메시지" onClose={() => setOpen(false)}>
            <p className="muted small">다른 사람이 보는 내 프로필에서 사진 아래에 한 줄로 보여요.</p>
            <label className="field">
              <span className="field__label">상태 메시지</span>
              <div className="input-wrap">
                <textarea
                  className="input textarea status-msg__input"
                  value={text}
                  rows={2}
                  maxLength={INTRO_MAX}
                  onChange={(e) => {
                    // 줄바꿈은 받지 않는다 (프로필에는 한 줄로 보인다)
                    setText(e.target.value.replace(/[\r\n]+/g, ' '));
                    if (saveError) setSaveError(null);
                  }}
                  placeholder="예) 주말엔 전시 보고 카페에서 쉬는 걸 좋아해요."
                  aria-label="상태 메시지"
                />
                <span className="status-msg__count" aria-hidden="true">
                  {text.length}/{INTRO_MAX}
                </span>
              </div>
            </label>

            <div className="status-msg__suggest">
              <button type="button" className="btn btn--ghost btn--block" onClick={() => void suggest()} disabled={suggesting}>
                {suggesting ? '추천 문장을 만드는 중…' : suggestions.length ? 'AI 추천 다시 받기' : 'AI 추천 받기'}
              </button>
              {suggestions.length > 0 && (
                <div className="choices status-msg__choices" role="list" aria-label="AI 추천 상태 메시지">
                  {suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      role="listitem"
                      className={`choice status-msg__choice${normalizeIntro(text) === s ? ' is-selected' : ''}`}
                      onClick={() => {
                        setText(s);
                        setSaveError(null);
                      }}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
              {suggestions.length > 0 && (
                <p className="muted small">
                  {api.mode === 'local'
                    ? '데모 버전에서는 내 토키 카드로 만든 예시 문장을 추천해요. 고른 뒤 고쳐 써도 돼요.'
                    : '내 토키 카드를 바탕으로 AI가 추천한 문장이에요. 실제 나와 다르면 고쳐 써 주세요.'}
                </p>
              )}
              {suggestError && <Notice tone="warn">{suggestError}</Notice>}
            </div>

            <p className="muted small">연락처, SNS 아이디처럼 나를 알아볼 수 있는 정보는 적지 마세요.</p>
            {saveError && <Notice tone="warn">{saveError}</Notice>}
            {!saveError && text.length > 0 && problem && <p className="field__help field__help--error">{problem}</p>}
            <div className="bottom-actions bottom-actions--stack">
              <button
                type="button"
                className="btn btn--primary btn--block"
                onClick={() => void save()}
                disabled={Boolean(problem) || unchanged || saving}
              >
                {saving ? '저장하는 중…' : '저장'}
              </button>
              <button type="button" className="btn btn--ghost btn--block" onClick={() => setOpen(false)}>
                취소
              </button>
            </div>
          </Sheet>
        </div>,
        document.body,
      )}
    </>
  );
}
