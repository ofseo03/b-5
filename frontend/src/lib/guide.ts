/**
 * 사용법 가이드(튜토리얼) 표시 여부.
 *
 * 화면마다 가이드가 따로 있다 — 처음 그 화면에 들어갈 때 한 번씩 보여 준다.
 * - explore      : 둘러보기 (가입 후 처음 들어올 때, 연습 카드로 스와이프 따라 하기)
 * - chats        : 대화방 목록
 * - chat-persona : AI 페르소나 대화방
 * - chat-request : 실제 대화 요청을 받은 대화방
 * - chat-real    : 실제 상대와 대화하는 방
 * - me           : 내 카드(마이)
 *
 * 브라우저 localStorage에 "봤음"을 기록한다. 각 화면의 ? 버튼은 그 화면 가이드만 다시 보여 주고,
 * 마이 화면의 '사용법 다시 보기'는 모든 화면 가이드를 처음부터 다시 켠다.
 */

export const GUIDE_IDS = ['explore', 'chats', 'chat-persona', 'chat-request', 'chat-real', 'me'] as const;
export type GuideId = (typeof GUIDE_IDS)[number];

/** 새 가이드는 키를 새로 쓴다 — 예전 코치마크만 본 사람도 새 가이드를 한 번 보게 된다 */
const PREFIX = 'b-five:tour-v1:';
/** 이전 버전(둘러보기 4칸 코치마크)이 쓰던 키 — 초기화할 때 같이 지운다 */
const LEGACY_KEY = 'b-five:guide-explore';

function key(id: GuideId): string {
  return `${PREFIX}${id}`;
}

/** 이 화면의 가이드를 아직 안 봤다면 true */
export function shouldShowGuide(id: GuideId = 'explore'): boolean {
  try {
    return localStorage.getItem(key(id)) !== '1';
  } catch {
    return false; // 저장소를 못 쓰는 환경은 가이드 자체를 생략
  }
}

/** 가이드를 끝내거나 건너뛸 때 호출 — 이후 다시 띄우지 않는다 */
export function markGuideSeen(id: GuideId = 'explore'): void {
  try {
    localStorage.setItem(key(id), '1');
  } catch {
    // 저장 실패해도 이번 세션에서는 닫힌다
  }
}

/**
 * 모든 화면의 가이드를 다시 보이게 한다.
 * 새로 가입할 때, 전체 초기화할 때, '사용법 다시 보기'를 누를 때 호출한다.
 */
export function resetGuides(): void {
  try {
    for (const id of GUIDE_IDS) localStorage.removeItem(key(id));
    localStorage.removeItem(LEGACY_KEY);
  } catch {
    // 저장소를 못 쓰는 환경은 무시
  }
}
