import type { MockProfile } from './types.js';

/**
 * 테스트용 가상 프로필.
 * 실제 인물·개인정보가 아닌 "홍길동" 류의 가짜 데이터만 사용한다.
 */
export const MOCK_PROFILES: MockProfile[] = [
  {
    id: 'mock-hong',
    nickname: '홍길동',
    gender: 'male',
    animal: 'fox',
    intro: '주말엔 산책하고 전시 보는 걸 좋아해요.',
    persona: {
      personality: ['답변에서 먼저 다가가는 적극적인 경향이 보여요.', '생각을 바로 나누는 걸 편하게 여기는 것 같아요.'],
      tone: '유쾌하고 장난스러운 말투를 편하게 느끼는 것 같아요.',
      hobbies: ['운동·산책', '전시·공연', '여행'],
      values: ['유머', '솔직함', '성장'],
      ideal: "함께 산책하고 전시를 보면서 유쾌하게 웃는 하루",
    },
  },
  {
    id: 'mock-chulsoo',
    nickname: '김철수',
    gender: 'male',
    animal: 'bear',
    intro: '요리하고 영화 보는 조용한 주말이 좋아요.',
    persona: {
      personality: ['답변에서 천천히 가까워지는 신중한 경향이 보여요.', '상대 이야기를 먼저 들어 보려는 모습이 보여요.'],
      tone: '차분하고 담백한 말투를 편하게 느끼는 것 같아요.',
      hobbies: ['요리·베이킹', '영화·드라마', '음악 감상'],
      values: ['안정감', '배려', '대화'],
      ideal: "집에서 요리하고 영화를 보며 차분하게 보내는 하루",
    },
  },
  {
    id: 'mock-younghee',
    nickname: '이영희',
    gender: 'female',
    animal: 'rabbit',
    intro: '카페 탐방이랑 책 읽는 게 취미예요.',
    persona: {
      personality: ['답변에서 말을 걸어 주면 반갑게 받는 경향이 보여요.', '생각을 정리한 뒤 이야기하는 편으로 보여요.'],
      tone: '다정하고 부드러운 말투를 편하게 느끼는 것 같아요.',
      hobbies: ['카페 탐방', '독서', '전시·공연'],
      values: ['배려', '취향 공유', '대화'],
      ideal: "조용한 카페에서 책 이야기를 나누는 하루",
    },
  },
  {
    id: 'mock-chunhyang',
    nickname: '성춘향',
    gender: 'female',
    animal: 'cat',
    intro: '음악 듣고 여행 계획 세우는 걸 좋아해요.',
    persona: {
      personality: ['답변에서 상황에 따라 유연하게 맞추는 경향이 보여요.', '솔직하게 이야기하는 걸 중요하게 여기는 것 같아요.'],
      tone: '예의 바르고 정중한 말투를 편하게 느끼는 것 같아요.',
      hobbies: ['음악 감상', '여행', '카페 탐방'],
      values: ['솔직함', '개인 시간', '안정감'],
      ideal: "음악을 듣고 함께 여행 계획을 세우는 여유로운 하루",
    },
  },
  {
    id: 'mock-mongryong',
    nickname: '이몽룡',
    gender: 'male',
    animal: 'dog',
    intro: '게임도 운동도 좋아하는 활동파예요.',
    persona: {
      personality: ['답변에서 먼저 말을 건네는 활발한 경향이 보여요.', '가볍게 웃으며 넘기는 여유가 보여요.'],
      tone: '유쾌하고 장난스러운 말투를 편하게 느끼는 것 같아요.',
      hobbies: ['게임', '운동·산책', '영화·드라마'],
      values: ['유머', '취향 공유', '성장'],
      ideal: "게임도 하고 같이 운동하며 활동적으로 보내는 하루",
    },
  },
  {
    id: 'mock-simcheong',
    nickname: '심청',
    gender: 'female',
    animal: 'penguin',
    intro: '베이킹하고 전시 보러 다니는 걸 좋아해요.',
    persona: {
      personality: ['답변에서 천천히 친해지는 차분한 경향이 보여요.', '상대 이야기를 먼저 들어 보려는 모습이 보여요.'],
      tone: '다정하고 부드러운 말투를 편하게 느끼는 것 같아요.',
      hobbies: ['요리·베이킹', '전시·공연', '독서'],
      values: ['배려', '안정감', '개인 시간'],
      ideal: "베이킹을 하고 전시를 보러 다니는 따뜻한 하루",
    },
  },
  {
    id: 'mock-gildong2',
    nickname: '고길동',
    gender: 'male',
    animal: 'otter',
    intro: '물가 산책, 사진, 여행을 좋아하는 편이에요.',
    persona: {
      personality: ['답변에서 생각을 정리한 뒤 말하는 신중한 경향이 보여요.', '대화가 잘 통하는 걸 소중히 여기는 것 같아요.'],
      tone: '차분하고 담백한 말투를 편하게 느끼는 것 같아요.',
      hobbies: ['여행', '운동·산책', '카페 탐방'],
      values: ['대화', '솔직함', '개인 시간'],
      ideal: "물가를 산책하며 사진을 찍고 여행하는 하루",
    },
  },
  {
    id: 'mock-dooly',
    nickname: '박둘리',
    gender: 'female',
    animal: 'hamster',
    intro: '게임이랑 음악, 맛있는 거 만들기를 좋아해요.',
    persona: {
      personality: ['답변에서 말을 걸어 주면 잘 받아 주는 경향이 보여요.', '웃으며 분위기를 풀어 가는 모습이 보여요.'],
      tone: '유쾌하고 장난스러운 말투를 편하게 느끼는 것 같아요.',
      hobbies: ['게임', '음악 감상', '요리·베이킹'],
      values: ['유머', '배려', '취향 공유'],
      ideal: "게임하고 음악을 들으며 맛있는 것을 만들어 먹는 하루",
    },
  },
];

export function getMockProfile(id: string): MockProfile | undefined {
  return MOCK_PROFILES.find((p) => p.id === id);
}
