import { ProfileAvatar, StarDust } from '../components/ui';
import type { AnimalId } from '../types';

/**
 * '토키 만들기' 시작 화면.
 * 회원가입 → 로그인을 마친 뒤, 아직 토키가 없는 계정이 처음 보는 화면이다.
 * 바로 질문 대화로 넘어가지 않고, 무엇을 하게 되는지 먼저 알려 준 다음 '시작하기'로 진행한다.
 */
export function PersonaCreate({
  nickname,
  animal,
  photo,
  onStart,
  onLogout,
}: {
  nickname: string;
  animal: AnimalId | null;
  /** 가입할 때 고른 사람 캐릭터 사진 */
  photo?: string | null | undefined;
  /** 가입 질문(토키 만들기 대화)을 시작한다 */
  onStart: () => void;
  /** 로그아웃하고 첫 화면으로 돌아간다 */
  onLogout: () => void;
}) {
  return (
    <main className="screen screen--center persona-create">
      <StarDust />
      <div className="persona-create__head">
        <ProfileAvatar animal={animal} photo={photo} size={96} />
        <p className="muted">{nickname} 님, 반가워요</p>
        <h1 className="screen__title">토키 만들기</h1>
        <p className="muted center">
          몇 가지 질문에 답하면, 답변을 바탕으로 나를 대신해 먼저 이야기해 줄 AI 토키가 만들어져요.
        </p>
      </div>

      {/* 시작 전에 알아 두면 좋은 것: 소요 시간·꼬리 질문 한도·AI 토키 안내·개인정보 */}
      <ul className="plain-list persona-create__list">
        <li>5~10분 정도 걸려요. 답이 짧으면 질문마다 꼬리 질문이 하나씩 이어질 수 있어요.</li>
        <li>AI 토키는 답변에서 보인 경향으로 만들어져서, 실제 나와 다를 수 있어요.</li>
        <li>실명·연락처·주소 같은 개인정보는 적지 않아도 돼요.</li>
      </ul>

      <div className="hero__actions">
        <button className="btn btn--primary btn--block" onClick={onStart}>
          토키 만들기 시작
        </button>
        <button className="btn btn--ghost btn--block" onClick={onLogout}>
          로그아웃
        </button>
      </div>
    </main>
  );
}
