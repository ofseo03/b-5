import { Notice, PersonaCardView } from '../components/ui';
import type { Me, PersonaView } from '../api';

export function PersonaResult({
  user,
  persona,
  onContinue,
  onRetry,
  onEdit,
}: {
  user: Me;
  persona: PersonaView;
  onContinue: () => void;
  onRetry: () => void;
  onEdit: () => void;
}) {
  return (
    <main className="screen">
      <p className="eyebrow">🎉 페르소나 완성</p>
      <h1 className="screen__title">답변에서 이런 모습이 보였어요</h1>
      <PersonaCardView persona={persona} nickname={user.nickname} animal={user.animal} />
      <Notice>
        다른 사람은 먼저 이 <b>AI 페르소나</b>와 대화하게 돼요. 페르소나는 답변을 바탕으로 만든 소개용
        캐릭터라 실제 나와 다를 수 있어요.
      </Notice>
      <div className="bottom-actions bottom-actions--stack">
        <button className="btn btn--primary btn--block" onClick={onContinue}>
          프로필 둘러보기
        </button>
        <button className="btn btn--ghost btn--block" onClick={onEdit}>
          ✏️ 카드 고치기
        </button>
        <button className="btn btn--ghost btn--block" onClick={onRetry}>
          질문 다시 답하기
        </button>
      </div>
    </main>
  );
}
