import type { Question } from './types.js';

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
    helper: '최대 3개까지 골라 주세요.',
    select: 'multi',
    maxSelect: 3,
    choices: [
      { id: 'movie', label: '🎬 영화·드라마', keyword: '영화' },
      { id: 'cafe', label: '☕ 카페 탐방', keyword: '카페' },
      { id: 'workout', label: '🏃 운동·산책', keyword: '운동' },
      { id: 'exhibit', label: '🖼️ 전시·공연', keyword: '전시' },
      { id: 'game', label: '🎮 게임', keyword: '게임' },
      { id: 'cook', label: '🍳 요리·베이킹', keyword: '요리' },
      { id: 'book', label: '📚 독서', keyword: '독서' },
      { id: 'travel', label: '✈️ 여행', keyword: '여행' },
      { id: 'music', label: '🎧 음악 감상', keyword: '음악' },
    ],
    textPlaceholder: '좋아하는 장르나 요즘 빠진 것 (선택)',
    followUp: (a) =>
      a.choiceIds.length > 0 && a.text.trim().length === 0
        ? {
            id: 'weekend_more',
            parentId: 'weekend',
            title: '그중 요즘 가장 빠져 있는 걸 조금만 더 알려 줄래요?',
            textPlaceholder: '예: 요즘은 집에서 SF 영화를 몰아 보고 있어요',
          }
        : null,
  },
  {
    id: 'social',
    title: '처음 만난 사람과는 어떤 편이에요?',
    select: 'single',
    choices: [
      { id: 'first', label: '먼저 말을 거는 편' },
      { id: 'respond', label: '말을 걸어 주면 잘 받는 편' },
      { id: 'slow', label: '천천히 친해지는 편' },
      { id: 'depends', label: '그때그때 달라요' },
    ],
  },
  {
    id: 'tone',
    title: '대화할 때 어떤 말투가 편해요?',
    helper: '내 AI 페르소나가 이 말투로 대화해요.',
    select: 'single',
    choices: [
      { id: 'warm', label: '🌷 다정하고 부드럽게' },
      { id: 'calm', label: '🍃 차분하고 담백하게' },
      { id: 'playful', label: '🎈 유쾌하고 장난스럽게' },
      { id: 'polite', label: '🎀 예의 바르고 정중하게' },
    ],
  },
  {
    id: 'values',
    title: '관계에서 소중하게 생각하는 건 뭐예요?',
    helper: '최대 3개까지 골라 주세요.',
    select: 'multi',
    maxSelect: 3,
    choices: [
      { id: 'honest', label: '솔직함', keyword: '솔직함' },
      { id: 'care', label: '배려', keyword: '배려' },
      { id: 'humor', label: '유머', keyword: '유머' },
      { id: 'growth', label: '함께 성장', keyword: '성장' },
      { id: 'stable', label: '안정감', keyword: '안정감' },
      { id: 'taste', label: '취향 공유', keyword: '취향 공유' },
      { id: 'space', label: '개인 시간 존중', keyword: '개인 시간' },
      { id: 'talk', label: '대화가 잘 통하는 것', keyword: '대화' },
    ],
  },
  {
    id: 'conflict',
    title: '의견이 다를 때 나는 보통…',
    select: 'single',
    choices: [
      { id: 'direct', label: '바로 이야기해서 푸는 편' },
      { id: 'think', label: '생각을 정리한 뒤 이야기하는 편' },
      { id: 'listen', label: '상대 이야기를 먼저 듣는 편' },
      { id: 'laugh', label: '웃으며 가볍게 넘기는 편' },
    ],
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
