import type { ChatRoom, UserProfile } from '../types';

/**
 * 앱 상태는 브라우저 localStorage에만 저장한다 (서버 전송 없음).
 * 저장 항목: 닉네임·동물 캐릭터·페르소나 카드·스와이프 기록·채팅방.
 * 실명·연락처 등 실제 개인정보는 받지도, 저장하지도 않는다.
 */
export interface AppState {
  user: UserProfile | null;
  /** 넘긴(Yes/No) 프로필 id */
  swiped: { profileId: string; liked: boolean }[];
  rooms: ChatRoom[];
  /** 차단한 프로필 id */
  blocked: string[];
  /** 오늘(KST) 넘긴 프로필 수 */
  dailySwipes: { day: string; count: number };
  /** 신고 기록 (데모: 이 기기에만 남는다) */
  reports: { targetId: string; roomId: string | null; reason: string; detail: string; createdAt: number }[];
}

const KEY = 'b-five:v1';

export const EMPTY_STATE: AppState = {
  user: null,
  swiped: [],
  rooms: [],
  blocked: [],
  reports: [],
  dailySwipes: { day: '', count: 0 },
};

export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return EMPTY_STATE;
    const parsed = JSON.parse(raw) as Partial<AppState>;
    return {
      user: parsed.user ?? null,
      swiped: parsed.swiped ?? [],
      rooms: parsed.rooms ?? [],
      blocked: parsed.blocked ?? [],
      dailySwipes: parsed.dailySwipes ?? { day: '', count: 0 },
      reports: parsed.reports ?? [],
    };
  } catch {
    return EMPTY_STATE;
  }
}

export function saveState(state: AppState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* 저장 실패는 무시 (시크릿 모드 등) */
  }
}

export function clearState(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* noop */
  }
}
