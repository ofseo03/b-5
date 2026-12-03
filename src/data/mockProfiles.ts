import type { MockProfile } from '../types';

/**
 * 테스트용 가상 프로필.
 * 실제 인물·개인정보가 아닌 "홍길동" 류의 가짜 데이터만 사용한다.
 */
export const MOCK_PROFILES: MockProfile[] = [
  {
    id: 'mock-hong',
    nickname: '홍길동',
    animal: 'fox-1',
    intro: '주말엔 산책하고 전시 보는 걸 좋아해요.',
    persona: {
      personality: ['답변에서 먼저 다가가는 적극적인 경향이 보여요.', '생각을 바로 나누는 걸 편하게 여기는 것 같아요.'],
      tone: '유쾌하고 장난스러운 말투를 편하게 느끼는 것 같아요.',
      toneStyle: 'playful',
      hobbies: ['운동·산책', '전시·공연', '여행'],
      interests: ['운동', '전시', '여행'],
      values: ['유머', '솔직함', '성장'],
    },
  },
  {
    id: 'mock-chulsoo',
    nickname: '김철수',
    animal: 'bear-1',
    intro: '요리하고 영화 보는 조용한 주말이 좋아요.',
    persona: {
      personality: ['답변에서 천천히 가까워지는 신중한 경향이 보여요.', '상대 이야기를 먼저 들어 보려는 모습이 보여요.'],
      tone: '차분하고 담백한 말투를 편하게 느끼는 것 같아요.',
      toneStyle: 'calm',
      hobbies: ['요리·베이킹', '영화·드라마', '음악 감상'],
      interests: ['요리', '영화', '음악'],
      values: ['안정감', '배려', '대화'],
    },
  },
  {
    id: 'mock-younghee',
    nickname: '이영희',
    animal: 'rabbit-2',
    intro: '카페 탐방이랑 책 읽는 게 취미예요.',
    persona: {
      personality: ['답변에서 말을 걸어 주면 반갑게 받는 경향이 보여요.', '생각을 정리한 뒤 이야기하는 편으로 보여요.'],
      tone: '다정하고 부드러운 말투를 편하게 느끼는 것 같아요.',
      toneStyle: 'warm',
      hobbies: ['카페 탐방', '독서', '전시·공연'],
      interests: ['카페', '독서', '전시'],
      values: ['배려', '취향 공유', '대화'],
    },
  },
  {
    id: 'mock-chunhyang',
    nickname: '성춘향',
    animal: 'cat-1',
    intro: '음악 듣고 여행 계획 세우는 걸 좋아해요.',
    persona: {
      personality: ['답변에서 상황에 따라 유연하게 맞추는 경향이 보여요.', '솔직하게 이야기하는 걸 중요하게 여기는 것 같아요.'],
      tone: '예의 바르고 정중한 말투를 편하게 느끼는 것 같아요.',
      toneStyle: 'polite',
      hobbies: ['음악 감상', '여행', '카페 탐방'],
      interests: ['음악', '여행', '카페'],
      values: ['솔직함', '개인 시간', '안정감'],
    },
  },
  {
    id: 'mock-mongryong',
    nickname: '이몽룡',
    animal: 'dog-1',
    intro: '게임도 운동도 좋아하는 활동파예요.',
    persona: {
      personality: ['답변에서 먼저 말을 건네는 활발한 경향이 보여요.', '가볍게 웃으며 넘기는 여유가 보여요.'],
      tone: '유쾌하고 장난스러운 말투를 편하게 느끼는 것 같아요.',
      toneStyle: 'playful',
      hobbies: ['게임', '운동·산책', '영화·드라마'],
      interests: ['게임', '운동', '영화'],
      values: ['유머', '취향 공유', '성장'],
    },
  },
  {
    id: 'mock-simcheong',
    nickname: '심청',
    animal: 'penguin-2',
    intro: '베이킹하고 전시 보러 다니는 걸 좋아해요.',
    persona: {
      personality: ['답변에서 천천히 친해지는 차분한 경향이 보여요.', '상대 이야기를 먼저 들어 보려는 모습이 보여요.'],
      tone: '다정하고 부드러운 말투를 편하게 느끼는 것 같아요.',
      toneStyle: 'warm',
      hobbies: ['요리·베이킹', '전시·공연', '독서'],
      interests: ['요리', '전시', '독서'],
      values: ['배려', '안정감', '개인 시간'],
    },
  },
  {
    id: 'mock-gildong2',
    nickname: '고길동',
    animal: 'otter-1',
    intro: '물가 산책, 사진, 여행을 좋아하는 편이에요.',
    persona: {
      personality: ['답변에서 생각을 정리한 뒤 말하는 신중한 경향이 보여요.', '대화가 잘 통하는 걸 소중히 여기는 것 같아요.'],
      tone: '차분하고 담백한 말투를 편하게 느끼는 것 같아요.',
      toneStyle: 'calm',
      hobbies: ['여행', '운동·산책', '카페 탐방'],
      interests: ['여행', '운동', '카페'],
      values: ['대화', '솔직함', '개인 시간'],
    },
  },
  {
    id: 'mock-dooly',
    nickname: '박둘리',
    animal: 'hamster-1',
    intro: '게임이랑 음악, 맛있는 거 만들기를 좋아해요.',
    persona: {
      personality: ['답변에서 말을 걸어 주면 잘 받아 주는 경향이 보여요.', '웃으며 분위기를 풀어 가는 모습이 보여요.'],
      tone: '유쾌하고 장난스러운 말투를 편하게 느끼는 것 같아요.',
      toneStyle: 'playful',
      hobbies: ['게임', '음악 감상', '요리·베이킹'],
      interests: ['게임', '음악', '요리'],
      values: ['유머', '배려', '취향 공유'],
    },
  },
];

export function getMockProfile(id: string): MockProfile | undefined {
  return MOCK_PROFILES.find((p) => p.id === id);
}
