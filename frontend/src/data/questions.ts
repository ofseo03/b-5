import type { Question } from '../types';

/** 꼬리 질문은 전체 흐름에서 최대 2개까지만 */
export const MAX_FOLLOW_UPS = 2;

/**
 * 반구조화 가입 질문.
 * 선택지 + 자유 서술을 섞어 5~10분 안에 끝나도록 구성했다.
 * 페르소나 생성(성격·말투·취미)과 키워드 매칭에 필요한 정보만 묻는다.
 */
export const QUESTIONS: Question[] = [
  {
    id: 'weekend',
    title: '쉬는 날엔 주로 어떻게 보내요?',
    select: 'none',
    choices: [],
    textPlaceholder: '예: 요즘은 주말에 집에서 영화를 몰아 봐요',
    textRequired: true,
    followUp: (a) =>
      a.text.trim().length < 15
        ? {
            id: 'weekend_more',
            parentId: 'weekend',
            title: '조금만 더 자세히 알려 줄래요? 그 시간에 주로 뭘 하는지 궁금해요.',
            textPlaceholder: '예: 카페에서 책 읽거나 한강 따라 자전거 타요',
          }
        : null,
  },
  {
    id: 'social',
    title: '처음 만난 사람과는 어떤 편이에요?',
    select: 'none',
    choices: [],
    textPlaceholder: '예: 말을 걸어 주면 잘 받는 편이에요',
    textRequired: true,
  },
  {
    id: 'tone',
    title: '대화할 때 어떤 말투가 편해요?',
    helper: '내 AI 페르소나가 이 말투로 대화해요.',
    select: 'none',
    choices: [],
    textPlaceholder: '예: 다정하고 부드러운 말투가 편해요',
    textRequired: true,
  },
  {
    id: 'values',
    title: '관계에서 소중하게 생각하는 건 뭐예요?',
    select: 'none',
    choices: [],
    textPlaceholder: '예: 솔직함과 배려를 소중하게 생각해요',
    textRequired: true,
  },
  {
    id: 'conflict',
    title: '의견이 다를 때 나는 보통…',
    select: 'none',
    choices: [],
    textPlaceholder: '예: 생각을 정리한 뒤 이야기하는 편이에요',
    textRequired: true,
  },
  {
    id: 'ideal',
    title: '마음이 맞는 사람과 보내고 싶은 하루를 자유롭게 적어 주세요.',
    helper: '실명·연락처·학교·직장 같은 개인정보는 적지 말아 주세요.',
    select: 'none',
    choices: [],
    textPlaceholder: '예: 오후에 전시 보고, 조용한 카페에서 이야기 나누기',
    textRequired: true,
    followUp: (a) =>
      a.text.trim().length < 15
        ? {
            id: 'ideal_more',
            parentId: 'ideal',
            title: '조금 더 그려 볼까요? 그날은 어떤 분위기였으면 좋겠어요?',
            textPlaceholder: '예: 서두르지 않고 편하게 웃을 수 있는 분위기',
          }
        : null,
  },
];
