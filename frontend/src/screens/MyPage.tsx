import { useRef, useState } from 'react';
import { AnimalAvatar, ExplorePeek, Sheet, StarDust } from '../components/ui';
import type { PublicProfile } from '../api';
import type { AnimalId } from '../types';

const STATUS_MAX = 60;
const NAV_THRESHOLD = 90;
const REVEAL_MAX = 200;

export function MyPage({
  nickname,
  animal,
  status,
  exploreProfile,
  onSetStatus,
  onBack,
  onRetakeQuestions,
  onReset,
}: {
  nickname: string;
  animal: AnimalId;
  status: string;
  /** 둘러보기 미리보기용 현재 프로필 */
  exploreProfile: PublicProfile | null;
  onSetStatus: (text: string) => Promise<void>;
  /** 아래로 스와이프하면 둘러보기로 돌아간다 */
  onBack: () => void;
  onRetakeQuestions: () => void;
  onReset: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [statusError, setStatusError] = useState<string | null>(null);
  const [dy, setDy] = useState(0);
  const startY = useRef<number | null>(null);

  const startEdit = () => {
    setDraft(status);
    setEditing(true);
    setStatusError(null);
  };

  const saveStatus = async () => {
    const text = draft.trim();
    try {
      await onSetStatus(text);
      setEditing(false);
      setStatusError(null);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : '저장하지 못했어요.');
    }
  };

  /** 아래로 드래그: 화면이 아래로 밀리며 위쪽에서 둘러보기가 점점 드러난다 */
  const revealPx = dy > 24 ? Math.min(dy, REVEAL_MAX) : 0;
  const offsetY = revealPx;
  const dragging = revealPx > 0;

  return (
    <section
      className="tab-body tab-body--center tab-body--vnav"
      onPointerDown={(e) => {
        startY.current = e.clientY;
        setDy(0);
      }}
      onPointerMove={(e) => {
        if (startY.current !== null) setDy(e.clientY - startY.current);
      }}
      onPointerUp={() => {
        if (startY.current === null) return;
        const d = dy;
        startY.current = null;
        setDy(0);
        if (editing) return;
        if (d > NAV_THRESHOLD) onBack();
      }}
      onPointerCancel={() => {
        startY.current = null;
        setDy(0);
      }}
    >
      {dragging && (
        <div
          className="nav-preview nav-preview--top nav-preview--fixed"
          style={{ clipPath: `inset(0 0 calc(100% - ${revealPx}px) 0)` }}
          aria-hidden
        >
          <span className="nav-preview__title">둘러보기</span>
          {exploreProfile && (
            <ExplorePeek
              nickname={exploreProfile.nickname}
              animal={exploreProfile.animal}
              intro={exploreProfile.intro}
            />
          )}
        </div>
      )}
      <div className="nav-content" style={{ transform: `translateY(${offsetY}px)` }}>
        <div className="my-profile">
        <StarDust />
        <AnimalAvatar animal={animal} size={96} />
        <h2 className="my-profile__name">{nickname}</h2>

        {editing ? (
          <div className="my-profile__edit">
            <input
              className="input"
              value={draft}
              maxLength={STATUS_MAX}
              placeholder="상태 메시지"
              autoFocus
              aria-label="상태 메시지 입력"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void saveStatus();
                if (e.key === 'Escape') setEditing(false);
              }}
            />
            <div className="my-profile__edit-actions">
              <button className="btn btn--primary btn--sm" onClick={() => void saveStatus()}>
                저장
              </button>
              <button className="btn btn--ghost btn--sm" onClick={() => setEditing(false)}>
                취소
              </button>
            </div>
          </div>
        ) : (
          <button
            className={`my-profile__status${status ? '' : ' is-empty'}`}
            onClick={startEdit}
            aria-label="상태 메시지 편집"
          >
            {status || '상태 메시지 추가'}
          </button>
        )}
        {statusError && <p className="field__help field__help--error">{statusError}</p>}
      </div>

      <div className="bottom-actions bottom-actions--stack">
        <button className="btn btn--ghost btn--block" onClick={onRetakeQuestions}>
          질문 다시 답하고 페르소나 새로 만들기
        </button>
        <button className="btn btn--danger-ghost btn--block" onClick={() => setConfirm(true)}>
          모든 데이터 지우고 처음부터
        </button>
      </div>
      </div>

      <Sheet open={confirm} title="모든 데이터를 지울까요?" onClose={() => setConfirm(false)}>
        <p>닉네임, 페르소나 카드, 스와이프 기록, 모든 대화방이 삭제돼요.</p>
        <div className="bottom-actions bottom-actions--stack">
          <button className="btn btn--danger btn--block" onClick={onReset}>
            모두 지우기
          </button>
          <button className="btn btn--ghost btn--block" onClick={() => setConfirm(false)}>
            취소
          </button>
        </div>
      </Sheet>
    </section>
  );
}
