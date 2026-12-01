import { useState } from 'react';
import { Notice, PersonaCardView, Sheet } from '../components/ui';
import type { Me, PersonaView } from '../api';

export function MyPage({
  user,
  persona,
  mode,
  onRetakeQuestions,
  onReset,
  onEdit,
}: {
  user: Me;
  persona: PersonaView;
  mode: 'local' | 'remote';
  onRetakeQuestions: () => void;
  onReset: () => void;
  onEdit: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <section className="tab-body">
      <h1 className="screen__title">내 카드</h1>
      <PersonaCardView persona={persona} nickname={user.nickname} animal={user.animal} />

      <Notice title="AI 페르소나의 역할">
        AI 페르소나는 서로를 소개하고 미리 대화해 보기 위한 기능이에요. 연애·심리 상담사가 아니며, 관계의 결과를
        판단하지 않아요.
      </Notice>
      <Notice tone="safe" title="🔒 내 데이터">
        {mode === 'local'
          ? '데모 모드: 닉네임·동물 캐릭터·페르소나 카드·대화 기록은 이 기기의 브라우저에만 저장돼요.'
          : '닉네임·동물 캐릭터·페르소나 카드·대화 기록만 서버에 저장돼요.'}{' '}
        실명이나 연락처는 받지 않아요.
      </Notice>

      <div className="bottom-actions bottom-actions--stack">
        <button className="btn btn--primary btn--block" onClick={onEdit}>
          ✏️ 카드 고치기
        </button>
        <button className="btn btn--ghost btn--block" onClick={onRetakeQuestions}>
          질문 다시 답하고 페르소나 새로 만들기
        </button>
        <button className="btn btn--danger-ghost btn--block" onClick={() => setConfirm(true)}>
          모든 데이터 지우고 처음부터
        </button>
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
