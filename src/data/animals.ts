import type { Animal, AnimalId } from '../types';

/**
 * 프로필 캐릭터 (따뜻한 색연필·오일파스텔 그림책형 동물 일러스트).
 * 이미지는 public/characters/<id>.webp (384×384).
 * 실제 사진이나 실사풍 AI 얼굴은 쓰지 않는다 (익명성·괴리감 문제).
 */
const CHARACTERS: Omit<Animal, 'image'>[] = [
  { id: 'rabbit-1', species: 'rabbit', name: '토끼' },
  { id: 'fox-1', species: 'fox', name: '여우' },
  { id: 'cat-1', species: 'cat', name: '고양이' },
  { id: 'penguin-1', species: 'penguin', name: '펭귄' },
  { id: 'dog-1', species: 'dog', name: '강아지' },
  { id: 'cat-2', species: 'cat', name: '고양이' },
  { id: 'rabbit-2', species: 'rabbit', name: '토끼' },
  { id: 'fox-2', species: 'fox', name: '여우' },
  { id: 'bear-1', species: 'bear', name: '곰' },
  { id: 'penguin-2', species: 'penguin', name: '펭귄' },
  { id: 'hamster-1', species: 'hamster', name: '햄스터' },
  { id: 'panda-1', species: 'panda', name: '판다' },
  { id: 'otter-1', species: 'otter', name: '수달' },
  { id: 'quokka-1', species: 'quokka', name: '쿼카' },
  { id: 'squirrel-1', species: 'squirrel', name: '다람쥐' },
  { id: 'hedgehog-1', species: 'hedgehog', name: '고슴도치' },
  { id: 'duck-1', species: 'duck', name: '오리' },
  { id: 'koala-1', species: 'koala', name: '코알라' },
  { id: 'capybara-1', species: 'capybara', name: '카피바라' },
  { id: 'deer-1', species: 'deer', name: '사슴' },
  { id: 'owl-1', species: 'owl', name: '부엉이' },
  { id: 'sheep-1', species: 'sheep', name: '양' },
  { id: 'alpaca-1', species: 'alpaca', name: '알파카' },
  { id: 'seal-1', species: 'seal', name: '물범' },
  { id: 'dog-2', species: 'dog', name: '강아지' },
  { id: 'cat-3', species: 'cat', name: '고양이' },
  { id: 'rabbit-3', species: 'rabbit', name: '토끼' },
  { id: 'wolf-1', species: 'wolf', name: '늑대' },
  { id: 'polarbear-1', species: 'polarbear', name: '북극곰' },
  { id: 'penguin-3', species: 'penguin', name: '펭귄' },
  { id: 'hamster-2', species: 'hamster', name: '햄스터' },
  { id: 'panda-2', species: 'panda', name: '판다' },
  { id: 'otter-2', species: 'otter', name: '수달' },
  { id: 'quokka-2', species: 'quokka', name: '쿼카' },
  { id: 'squirrel-2', species: 'squirrel', name: '다람쥐' },
  { id: 'hedgehog-2', species: 'hedgehog', name: '고슴도치' },
  { id: 'duck-2', species: 'duck', name: '오리' },
  { id: 'koala-2', species: 'koala', name: '코알라' },
  { id: 'capybara-2', species: 'capybara', name: '카피바라' },
  { id: 'deer-2', species: 'deer', name: '사슴' },
  { id: 'owl-2', species: 'owl', name: '부엉이' },
  { id: 'sheep-2', species: 'sheep', name: '양' },
  { id: 'alpaca-2', species: 'alpaca', name: '알파카' },
  { id: 'seal-2', species: 'seal', name: '물범' },
  { id: 'dog-3', species: 'dog', name: '강아지' },
  { id: 'cat-4', species: 'cat', name: '고양이' },
  { id: 'rabbit-4', species: 'rabbit', name: '토끼' },
  { id: 'fox-3', species: 'fox', name: '여우' },
  { id: 'bear-2', species: 'bear', name: '곰' },
  { id: 'penguin-4', species: 'penguin', name: '펭귄' },
  { id: 'hamster-3', species: 'hamster', name: '햄스터' },
  { id: 'panda-3', species: 'panda', name: '판다' },
  { id: 'otter-3', species: 'otter', name: '수달' },
  { id: 'quokka-3', species: 'quokka', name: '쿼카' },
  { id: 'squirrel-3', species: 'squirrel', name: '다람쥐' },
  { id: 'hedgehog-3', species: 'hedgehog', name: '고슴도치' },
  { id: 'duck-3', species: 'duck', name: '오리' },
  { id: 'koala-3', species: 'koala', name: '코알라' },
  { id: 'capybara-3', species: 'capybara', name: '카피바라' },
  { id: 'deer-3', species: 'deer', name: '사슴' },
  { id: 'owl-3', species: 'owl', name: '부엉이' },
  { id: 'sheep-3', species: 'sheep', name: '양' },
  { id: 'alpaca-3', species: 'alpaca', name: '알파카' },
  { id: 'seal-3', species: 'seal', name: '물범' },
];

/** 이미지 경로. 배포 위치(base)가 달라도 동작하도록 BASE_URL을 붙인다 */
function imageOf(id: string): string {
  const base = import.meta.env?.BASE_URL ?? '/';
  return `${base}characters/${id}.webp`;
}

export const ANIMALS: Animal[] = CHARACTERS.map((c) => ({ ...c, image: imageOf(c.id) }));

/**
 * 캐릭터를 찾는다.
 * 예전 버전에 저장된 동물 이름('fox' 등)은 같은 종의 첫 번째 캐릭터로 바꿔 보여 준다.
 */
export function getAnimal(id: AnimalId): Animal {
  return ANIMALS.find((a) => a.id === id) ?? ANIMALS.find((a) => a.species === id) ?? ANIMALS[0];
}
