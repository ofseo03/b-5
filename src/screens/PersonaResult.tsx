import { useState } from 'react';
import { Notice, PersonaCardView } from '../components/ui';
import type { UserProfile } from '../types';

/** 토키 설명 문구. 확인 절차와 마이페이지 등에서 같은 문구를 쓴다 */
export const TOKI_DESCRIPTION = '토키는 내 답변을 바탕으로 AI가 만든 소개용 캐릭터예요. 실제 나와 다를 수 있어요.';

export function PersonaResult({
  user,
  onContinue,
  onRetry,
}: {
  user: UserProfile;
  /** 토키가 AI로 만든 캐릭터라는 안내를 확인하고 다음으로 */
  onContinue: () => void;
  onRetry: () => void;
}) {
  const [confirmed, setConfirmed] = useState(Boolean(user.aiConfirmedAt));
  return (
    <main className="screen">
      <p className="eyebrow">🎉 내 토키 완성</p>
      <h1 className="screen__title">답변에서 이런 모습이 보였어요</h1>
      <PersonaCardView persona={user.persona} nickname={user.nickname} animal={user.animal} />
      <Notice title="토키란?">
        {TOKI_DESCRIPTION} 다른 사람은 먼저 내 토키와 프리톡을 하고, 나도 상대의 토키와 먼저 이야기해요.
      </Notice>
      <label className="confirm-check">
        <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        <span>토키가 AI로 만든 캐릭터이고, 실제 사람과 다를 수 있다는 걸 이해했어요</span>
      </label>
      <div className="bottom-actions bottom-actions--stack">
        <button className="btn btn--primary btn--block" onClick={onContinue} disabled={!confirmed}>
          프로필 둘러보기
        </button>
        {!confirmed && <p className="small muted center">위 내용을 확인하면 시작할 수 있어요.</p>}
        <button className="btn btn--ghost btn--block" onClick={onRetry}>
          질문 다시 답하기
        </button>
      </div>
    </main>
  );
}
