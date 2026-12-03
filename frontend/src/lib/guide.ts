/**
 * 둘러보기 첫 진입 가이드(코치마크) 표시 여부.
 * 브라우저 localStorage에 1회 봤음을 기록한다 — 첫 진입 때만 보여준다.
 */

const GUIDE_KEY = 'b-five:guide-explore';

/** 가이드를 아직 안 봤다면 true */
export function shouldShowGuide(): boolean {
  try {
    return localStorage.getItem(GUIDE_KEY) !== '1';
  } catch {
    return false; // 저장소를 못 쓰는 환경은 가이드 자체를 생략
  }
}

/** 가이드를 닫을 때 호출 — 이후 다시 띄우지 않는다 */
export function markGuideSeen(): void {
  try {
    localStorage.setItem(GUIDE_KEY, '1');
  } catch {
    // 저장 실패해도 이번 세션에서는 닫힌다
  }
}

/** 전체 초기화 시 호출 — 새로 시작하면 가이드도 다시 보여준다 */
export function resetExploreGuide(): void {
  try {
    localStorage.removeItem(GUIDE_KEY);
  } catch {
    // 저장소를 못 쓰는 환경은 무시
  }
}
