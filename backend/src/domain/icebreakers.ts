import { splitLabel } from './matching.js';
import type { PersonaCard } from './types.js';

/**
 * 첫 마디 추천 (프론트엔드 frontend/src/lib/icebreakers.ts와 같은 규칙 — 한쪽을 바꾸면 다른 쪽도 맞춘다).
 * 두 사람의 카드에서 공통 취미 → 상대 취미 → 가치관 → 일반 질문 순으로 최대 3개를 고른다.
 * 평가·상담성 질문이나 연락처·만남을 묻는 문장은 넣지 않는다 (테스트로 검사).
 */
export const MAX_ICEBREAKERS = 3;
/** 취미 질문은 최대 2개까지 (나머지는 가치관·일반 질문으로 섞는다) */
const MAX_HOBBY_LINES = 2;

/** 표준 취미 라벨별 질문 (가상 프로필·데모 카드와 같은 라벨) */
const HOBBY_LINES: Record<string, string> = {
  '카페 탐방': '요즘 자주 가는 카페 있어요? 분위기 좋은 곳 추천받고 싶어요 ☕',
  독서: '최근에 재밌게 읽은 책 있어요? 📚',
  '전시·공연': '최근에 본 전시나 공연 중에 기억에 남는 거 있어요?',
  '영화·드라마': '요즘 보는 영화나 드라마 있어요? 🎬',
  '운동·산책': '산책하기 좋은 코스 알고 있어요? 🌿',
  게임: '요즘 빠져 있는 게임 있어요? 🎮',
  '요리·베이킹': '최근에 만들어 본 것 중에 제일 맛있었던 건 뭐예요? 🍳',
  여행: '가장 기억에 남는 여행지가 어디예요? ✈️',
  '음악 감상': '요즘 자주 듣는 노래 있어요? 🎧',
};

const VALUE_LINES: Record<string, string> = {
  대화: '요즘 누군가랑 나눈 대화 중에 제일 재밌었던 건 뭐예요?',
  '취향 공유': '요즘 푹 빠져 있는 취향 하나만 알려 줄래요?',
  유머: '최근에 제일 크게 웃었던 일 있어요? 😆',
  성장: '요즘 새로 배워 보고 싶은 거 있어요?',
};

const GENERIC = ['주말엔 보통 어떻게 보내요?', '요즘 제일 즐거운 일이 뭐예요?', '오늘 하루는 어땠어요?'];

/** shared: 내 카드와 겹치는 라벨 (없으면 null) */
function hobbyLine(hobby: string, shared: string | null): string {
  const line = HOBBY_LINES[hobby] ?? `${hobby} 좋아하신다고 봤어요! 어떻게 시작하게 됐어요?`;
  return shared ? `저도 ${shared} 좋아해요! ${line}` : line;
}

/**
 * 상대 취미에서 내 카드와 겹치는 라벨 (없으면 null).
 * "운동·산책"처럼 묶인 라벨은 낱개로 나눠 비교한다 (일치도의 공통 키워드와 같은 기준).
 */
function sharedLabel(hobby: string, mine: PersonaCard): string | null {
  const myLabels = new Set(mine.hobbies.flatMap(splitLabel));
  return splitLabel(hobby).find((l) => myLabels.has(l)) ?? null;
}

export function icebreakers(mine: PersonaCard | null, theirs: PersonaCard): string[] {
  const out: string[] = [];
  const add = (line: string) => {
    if (out.length < MAX_ICEBREAKERS && !out.includes(line)) out.push(line);
  };
  const hobbies = theirs.hobbies.map((hobby) => ({ hobby, shared: mine ? sharedLabel(hobby, mine) : null }));
  const hobbyLines = [...hobbies.filter((h) => h.shared), ...hobbies.filter((h) => !h.shared)].map((h) => hobbyLine(h.hobby, h.shared));
  for (const line of hobbyLines.slice(0, MAX_HOBBY_LINES)) add(line);
  for (const v of theirs.values) if (VALUE_LINES[v]) add(VALUE_LINES[v]);
  for (const g of GENERIC) add(g);
  return out;
}
