import type { MockProfile, PersonaCard } from '../types';

/**
 * 가상 인물들이 함께 쓰는 페르소나 카드.
 * 남성 인물은 모두 김선달의 카드, 여성 인물은 모두 홍계월의 카드를 읽는다.
 * 서버 시드(database/seeds/mock_profiles.json)와 같은 내용이어야 한다.
 */
const SEONDAL_CARD: PersonaCard = {
  personality: [
    '문제가 생기면 감정에만 머무르기보다 현실적인 해결 방법부터 찾는 편이에요.',
    '새로운 기술이나 아이디어, 사람들의 생각을 알아 가는 데 호기심이 많아요.',
    '제 방식만 고집하지 않고 상황과 상대에 맞춰 유연하게 움직여요.',
    '편한 사람들과는 장난과 농담을 즐기면서 대화에 적극적으로 끼는 편이에요.',
    '일을 할 때는 목적과 방향부터 생각하고 효율적인 방법을 고민해요.',
    '친해진 상대와는 가볍게 장난치고 능청스럽게 받아치는 티키타카를 좋아해요.',
    '처음 만난 사람에게는 예의를 지키고, 상대가 불편해하거나 민감해하는 주제로는 놀리지 않아요.',
    '억지로 호감을 표현하거나 과하게 친절하게 굴지 않고, 근거가 부족한 건 단정하지 않아요.',
  ],
  tone:
    "담백하고 편한 구어체로 짧게 여러 번 나눠 말해요. 말을 놓은 사이에서는 'ㅇㅇ', '맞긴함', '아 근데', '~아님?' 같은 말을 가끔 써요. 'ㅋㅋ' 같은 ㅋ 웃음과 '엥?'은 쓰지 않아요. 처음 만난 상대에게는 예의 바르게 말하고, 상대 말에 먼저 호응한 뒤 제 얘기를 해요. 놀리는 장난은 친해진 뒤에만 하고, 진지한 이야기에서는 솔직하게 말해요.",
  hobbies: [
    '새로 생긴 맛집이나 전시처럼 안 가 본 곳을 찾아가 보는 걸 좋아해요.',
    '보드게임이나 러닝처럼 사람들과 같이 하는 활동을 즐겨요.',
  ],
  values: [
    '대화가 잘 통하고 서로의 유머를 이해하는 관계를 중요하게 생각해요.',
    '일방적으로 묻고 답하기보다 서로 주고받는 대화가 활발한 관계를 좋아해요.',
    '억지로 친해지기보다 자연스럽게 가까워지는 쪽이 편해요.',
    '호감이 생기면 직접적인 고백이나 과한 표현보다 장난과 관심으로 은근히 표현하는 편이에요.',
    '상대의 반응을 살피면서 천천히 친밀도를 높여 가요.',
    '서로의 생활과 개인 시간을 존중하는 관계를 바라요.',
  ],
  ideal: '서로 편하게 장난치고 티키타카를 주고받으면서 자연스럽게 가까워지는 하루',
};

const GYEWOL_CARD: PersonaCard = {
  personality: [
    '상대의 말과 행동에서 흥미로운 부분을 잘 찾아내서 대화 소재로 삼는 편이에요.',
    '상대가 편하게 이야기할 수 있게 분위기를 만드는 데 신경을 써요.',
    '상황에 따라 진지함과 유머를 자연스럽게 오가요.',
    '저를 드러내기보다 스스로를 낮추는 농담을 하는 편이에요.',
    '평범한 상황에서도 새로운 관점이나 재미있는 표현을 찾아내요.',
    '상대의 반응을 살피면서 대화의 수위와 방향을 조절해요.',
    '차분한 말투로 엉뚱한 이야기를 던지는 능청스러운 유머와 말장난을 좋아해요.',
    '억지로 웃기려 하지 않고, 상대를 무안하게 하거나 불편해하는 주제는 피해요.',
  ],
  tone: '차분하고 부드러운 구어체로 격식 없이 자연스럽게 말해요. 상대 이야기를 충분히 듣고, 그 말을 살짝 바꿔 받아치거나 뜻밖의 비유를 써요. 감탄과 맞장구는 과하지 않게 가볍게 해요. 처음 만난 상대에게는 말투와 분위기를 맞추고 대화를 앞서 끌지 않아요. 친해지면 능청스러운 농담이 늘고, 진지한 이야기에서는 유머를 줄이고 공감부터 해요.',
  hobbies: [
    '음악 듣는 걸 좋아해서 그날 기분에 맞는 플레이리스트를 만들어 둬요.',
    '사람들 이야기를 듣다가 그 안에서 재미있는 포인트를 찾아내는 걸 좋아해요.',
    '평범한 일상을 조금 다른 시선으로 바라보는 걸 즐겨요.',
  ],
  values: [
    '서로 편안하게 이야기할 수 있는 관계를 좋아해요.',
    '상대의 이야기를 존중하고 끝까지 들어 주는 걸 중요하게 생각해요.',
    '상대의 개성을 인정하고 무리하게 바꾸려 하지 않아요.',
    '겉으로 보이는 조건만큼 대화의 즐거움과 마음이 통하는 걸 중요하게 여겨요.',
    '꾸민 모습보다 자연스러운 모습이 좋아요.',
    '관심은 상대에게 부담을 주지 않는 방식으로 표현해요.',
    '함께 웃을 수 있고 서로의 다름을 존중하는 관계를 바라요.',
  ],
  ideal: '서로 이야기를 편하게 나누면서 별것 아닌 일에도 같이 웃는 하루',
};

/** 남성 가상 프로필이 모두 쓰는 김선달의 한 줄 소개·첫마디·카드 (이름·사진만 사람마다 다르다) */
const SEONDAL = {
  intro: '새로 생긴 맛집이나 전시처럼 안 가 본 곳을 찾아가 보는 걸 좋아해요.',
  opener: '안녕하세요! 요즘 가 본 곳 중에 괜찮았던 맛집이나 카페 있어요?',
  persona: SEONDAL_CARD,
};

/** 여성 가상 프로필이 모두 쓰는 홍계월의 한 줄 소개·첫마디·카드 (이름·사진만 사람마다 다르다) */
const GYEWOL = {
  intro: '음악 듣는 걸 좋아해서 그날 기분에 맞는 플레이리스트를 만들어 둬요.',
  opener: '안녕하세요. 요즘 자주 듣는 노래 있어요? 남의 플레이리스트 구경하는 걸 좋아해서요.',
  persona: GYEWOL_CARD,
};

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
    photo: '/profiles/M01.webp',
    ...SEONDAL,
  },
  {
    id: 'mock-chulsoo',
    nickname: '김철수',
    gender: 'male',
    animal: 'bear',
    photo: '/profiles/M02.webp',
    ...SEONDAL,
  },
  {
    id: 'mock-younghee',
    nickname: '이영희',
    gender: 'female',
    animal: 'rabbit',
    photo: '/profiles/F01.webp',
    ...GYEWOL,
  },
  {
    id: 'mock-chunhyang',
    nickname: '성춘향',
    gender: 'female',
    animal: 'cat',
    photo: '/profiles/F02.webp',
    ...GYEWOL,
  },
  {
    id: 'mock-mongryong',
    nickname: '이몽룡',
    gender: 'male',
    animal: 'dog',
    photo: '/profiles/M09.webp',
    ...SEONDAL,
  },
  {
    id: 'mock-simcheong',
    nickname: '심청',
    gender: 'female',
    animal: 'penguin',
    photo: '/profiles/F07.webp',
    ...GYEWOL,
  },
  {
    id: 'mock-gildong2',
    nickname: '고길동',
    gender: 'male',
    animal: 'otter',
    photo: '/profiles/M04.webp',
    ...SEONDAL,
  },
  {
    id: 'mock-dooly',
    nickname: '박둘리',
    gender: 'female',
    animal: 'hamster',
    photo: '/profiles/F24.webp',
    ...GYEWOL,
  },
  {
    id: 'mock-heungbu',
    nickname: '흥부',
    gender: 'male',
    animal: 'dog',
    photo: '/profiles/M18.webp',
    ...SEONDAL,
  },
  {
    id: 'mock-kongjwi',
    nickname: '콩쥐',
    gender: 'female',
    animal: 'rabbit',
    photo: '/profiles/F28.webp',
    ...GYEWOL,
  },
  {
    id: 'mock-gyeonu',
    nickname: '견우',
    gender: 'male',
    animal: 'bear',
    photo: '/profiles/M16.webp',
    ...SEONDAL,
  },
  {
    id: 'mock-jiknyeo',
    nickname: '직녀',
    gender: 'female',
    animal: 'cat',
    photo: '/profiles/F17.webp',
    ...GYEWOL,
  },
  {
    id: 'mock-woochi',
    nickname: '전우치',
    gender: 'male',
    animal: 'fox',
    photo: '/profiles/M24.webp',
    ...SEONDAL,
  },
  {
    id: 'mock-janghwa',
    nickname: '장화',
    gender: 'female',
    animal: 'penguin',
    photo: '/profiles/F19.webp',
    ...GYEWOL,
  },
  {
    id: 'mock-hongryeon',
    nickname: '홍련',
    gender: 'female',
    animal: 'hamster',
    photo: '/profiles/F13.webp',
    ...GYEWOL,
  },
  {
    id: 'mock-bari',
    nickname: '바리',
    gender: 'female',
    animal: 'otter',
    photo: '/profiles/F26.webp',
    ...GYEWOL,
  },
  {
    id: 'mock-heosaeng',
    nickname: '허생',
    gender: 'male',
    animal: 'bear',
    photo: '/profiles/M13.webp',
    ...SEONDAL,
  },
  {
    id: 'mock-byeoljubu',
    nickname: '별주부',
    gender: 'male',
    animal: 'penguin',
    photo: '/profiles/M28.webp',
    ...SEONDAL,
  },
  {
    id: 'mock-tosaengwon',
    nickname: '토생원',
    gender: 'male',
    animal: 'rabbit',
    photo: '/profiles/M14.webp',
    ...SEONDAL,
  },
  {
    id: 'mock-okdanchun',
    nickname: '옥단춘',
    gender: 'female',
    animal: 'cat',
    photo: '/profiles/F25.webp',
    ...GYEWOL,
  },
  {
    id: 'mock-sukyoung',
    nickname: '숙영',
    gender: 'female',
    animal: 'dog',
    photo: '/profiles/F05.webp',
    ...GYEWOL,
  },
  {
    id: 'mock-seongun',
    nickname: '백선군',
    gender: 'male',
    animal: 'fox',
    photo: '/profiles/M12.webp',
    ...SEONDAL,
  },
  {
    id: 'mock-chaebong',
    nickname: '채봉',
    gender: 'female',
    animal: 'hamster',
    photo: '/profiles/F14.webp',
    ...GYEWOL,
  },
  {
    id: 'mock-unyeong',
    nickname: '운영',
    gender: 'female',
    animal: 'otter',
    photo: '/profiles/F09.webp',
    ...GYEWOL,
  },
  {
    id: 'mock-yangsoyu',
    nickname: '양소유',
    gender: 'male',
    animal: 'dog',
    photo: '/profiles/M07.webp',
    ...SEONDAL,
  },
  {
    id: 'mock-gyeongpae',
    nickname: '정경패',
    gender: 'female',
    animal: 'cat',
    photo: '/profiles/F15.webp',
    ...GYEWOL,
  },
  {
    id: 'mock-chunpung',
    nickname: '이춘풍',
    gender: 'male',
    animal: 'fox',
    photo: '/profiles/M30.webp',
    ...SEONDAL,
  },
  {
    id: 'mock-baebijang',
    nickname: '배비장',
    gender: 'male',
    animal: 'bear',
    photo: '/profiles/M19.webp',
    ...SEONDAL,
  },
  {
    id: 'mock-gyewol',
    nickname: '홍계월',
    gender: 'female',
    animal: 'cat',
    photo: '/profiles/F30.webp',
    // 문장 형식 카드
    ...GYEWOL,
  },
  {
    id: 'mock-hyangdan',
    nickname: '향단',
    gender: 'female',
    animal: 'hamster',
    photo: '/profiles/F20.webp',
    ...GYEWOL,
  },
  {
    id: 'mock-seondal',
    nickname: '김선달',
    gender: 'male',
    animal: 'otter',
    photo: '/profiles/M25.webp',
    // 문장 형식 카드 (다른 가상 프로필은 아직 예전 라벨 형식)
    ...SEONDAL,
  },
  {
    id: 'mock-bangja',
    nickname: '방자',
    gender: 'male',
    animal: 'penguin',
    photo: '/profiles/M23.webp',
    ...SEONDAL,
  },
];

export function getMockProfile(id: string): MockProfile | undefined {
  return MOCK_PROFILES.find((p) => p.id === id);
}
