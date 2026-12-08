import { useState } from 'react';
import { ProfileAvatar, Notice } from '../components/ui';
import type { Api } from '../api/types';
import type { AnimalId } from '../types';

/** 서버 OPENER_MAX와 같음 */
const OPENER_MAX = 80;

/**
 * 페르소나 첫마디 쓰기.
 * 누군가 내 프로필에 Yes를 누르면, 내 AI 페르소나가 여기서 쓴 말로 대화를 시작한다.
 * 가입 질문을 마친 뒤 한 번 쓴다 (모의 대화 5회에는 들어가지 않는다).
 */
export function PersonaOpener({
  api,
  animal,
  photo,
  nickname,
  onDone,
}: {
  api: Api;
  animal: AnimalId | null;
  /** 가입할 때 고른 사람 캐릭터 사진 (없으면 동물 캐릭터) */
  photo?: string | null;
  nickname: string;
  onDone: () => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = text.trim();

  const save = async () => {
    if (!value || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.setOpener(value);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : '저장하지 못했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="screen opener">
      <div className="opener__head">
        <ProfileAvatar animal={animal} photo={photo} size={72} />
        <h1 className="screen__title">내 페르소나의 첫마디</h1>
        <p className="muted center">
          누군가 내 프로필에 Yes를 누르면, 내 AI 페르소나가 이 말로 먼저 인사해요. 편하게 한두 문장이면 충분해요!
        </p>
      </div>

      <form
        className="opener__form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="field">
          <span className="field__label">내 페르소나가 상대에게 건넬 첫마디</span>
          <div className="input-wrap">
            <textarea
              className="input textarea opener__input"
              value={text}
              maxLength={OPENER_MAX}
              rows={3}
              onChange={(e) => {
                setText(e.target.value);
                if (error) setError(null);
              }}
              placeholder="예) 안녕하세요! 요즘 어떤 영화 재밌게 보셨어요?"
              aria-label="내 페르소나가 상대에게 건넬 첫마디"
            />
            <span className="opener__count" aria-hidden="true">
              {text.length}/{OPENER_MAX}
            </span>
          </div>
        </label>

        {/* 상대 화면에서 어떻게 보이는지 미리 보여 준다 */}
        <div className="opener__preview" aria-label="상대에게 보이는 모습">
          <span className="small muted">상대에게는 이렇게 보여요</span>
          <div className="bubble-row bubble-row--them">
            <span className="bubble__label">🤖 {nickname}의 AI 페르소나</span>
            <div className="bubble bubble--persona">{value || '안녕하세요! …'}</div>
          </div>
        </div>

        <Notice>첫마디는 모의 대화 5회에 들어가지 않아요. AI 페르소나는 실제 나와 다를 수 있다는 안내가 함께 보여요.</Notice>

        {error && <p className="field__help field__help--error">{error}</p>}
        <div className="bottom-actions">
          <button className="btn btn--primary btn--block" type="submit" disabled={!value || busy}>
            {busy ? '저장하는 중…' : '이 말로 시작할게요'}
          </button>
        </div>
      </form>
    </main>
  );
}
