import type { Question } from './types.js';

/** 꼬리 질문은 전체 흐름에서 최대 2개까지만 */
export const MAX_FOLLOW_UPS = 2;

/**
 * 가입 질문. 메인 질문은 정해져 있고, 답변은 사용자가 직접 입력한 자연어로만 받는다.
 * 답변 텍스트는 페르소나 카드 작성(LLM)과 명사 추출 코사인 매칭에 그대로 쓰인다.
 */
export const QUESTIONS: Question[] = [
  {
    id: 'weekend',
    title: '요즘 시간 가는 줄 모르고 하는 게 있어요? 어떤 점이 좋은지도 알려 주세요.',
    textPlaceholder: '예: 요즘 러닝에 빠졌어요. 뛰고 나면 머리가 맑아져서 좋아요',
  },
  {
    id: 'social',
    title: '처음 만난 사람과는 어떤 편이에요?',
    textPlaceholder: '예: 말을 걸어 주면 잘 받는 편이에요',
  },
  {
    id: 'tone',
    title: '대화할 때 어떤 말투가 편해요?',
    helper: '상대가 어떤 말투로 말해 주면 편한지 적어 주세요.',
    textPlaceholder: '예: 다정하고 부드러운 말투가 편해요',
  },
  {
    id: 'values',
    title: '관계에서 소중하게 생각하는 건 뭐예요?',
    textPlaceholder: '예: 솔직함과 배려를 소중하게 생각해요',
  },
  {
    id: 'conflict',
    title: '의견이 다를 때 나는 보통…',
    textPlaceholder: '예: 생각을 정리한 뒤 이야기하는 편이에요',
  },
  {
    id: 'ideal',
    title: '마음이 맞는 사람과 보내고 싶은 하루를 자유롭게 적어 주세요.',
    textPlaceholder: '예: 오후에 전시 보고, 조용한 카페에서 이야기 나누기',
  },
];
