import type { Question } from './types.js';

/** 꼬리 질문은 전체 흐름에서 최대 2개까지만 */
export const MAX_FOLLOW_UPS = 2;

/**
 * 가입 질문. 메인 질문은 정해져 있고, 답변은 사용자가 직접 입력한 자연어로만 받는다.
 * 답변 텍스트는 페르소나 카드 작성(LLM)과 명사 추출 코사인 매칭에 그대로 쓰인다.
 * 말투는 따로 묻지 않는다: 모든 질문을 마친 뒤 답변 원문 전체의 글투에서 뽑는다 (service.answerOnboarding).
 */
export const QUESTIONS: Question[] = [
  {
    id: 'weekend',
    title: '요즘 시간 가는 줄 모르고 하는 게 있어요? 어떤 점이 좋은지도 알려 주세요.',
    textPlaceholder: '예: 요즘 러닝에 빠졌어요. 뛰고 나면 머리가 맑아져서 좋아요',
  },
  {
    id: 'social',
    title: '친구들이 나를 소개할 때 뭐라고 할 것 같아요? 그렇게 말하는 이유도 알려 주세요.',
    textPlaceholder: '예: 조용한데 은근 웃기대요. 처음엔 말이 없다가 친해지면 장난을 많이 쳐서요',
  },
  {
    id: 'newhobby',
    title: '아직 안 해 봤지만 해 보고 싶은 게 있어요? 그 이유도 알려 주세요.',
    textPlaceholder: '예: 도자기 공방에 가 보고 싶어요. 손으로 뭘 만드는 게 재밌어 보여서요',
  },
  {
    id: 'values',
    title: '상대방이 이것만큼은 지켜 줬으면 좋겠다거나, 이것만큼은 안 했으면 좋겠다 싶은 게 있을까요?',
    textPlaceholder: '예: 약속 시간은 꼭 지켜 줬으면 좋겠어요. 남한테 함부로 말하는 건 정말 별로예요',
  },
  {
    id: 'conflict',
    title: '누군가와 갈등이 있었을 때, 어떻게 해결해요?',
    textPlaceholder: '예: 바로 말하기보다 생각을 정리했다가 나중에 차분히 이야기해요',
  },
  {
    id: 'ideal',
    title: '데이트할 때 북적이는 곳이 좋아요, 조용한 곳이 좋아요? 좋아하는 데이트를 하나 떠올려서 들려주세요.',
    textPlaceholder: '예: 조용한 쪽이 좋아요. 한적한 공원을 걷다가 작은 카페에서 오래 이야기하는 데이트요',
  },
];
