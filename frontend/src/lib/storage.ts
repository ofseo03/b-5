import type { ChatRoom, Gender, UserProfile } from '../types';
import type { Refinement } from './refine';
import type { SurveyResponse, SurveyRole } from './survey';

/**
 * 앱 상태는 브라우저 localStorage에만 저장한다 (서버 전송 없음).
 * 저장 항목: 닉네임·동물 캐릭터·토키 카드·첫마디·구체화 대화·스와이프 기록·채팅방·설문 점수.
 * 실명·연락처 등 실제 개인정보는 받지도, 저장하지도 않는다.
 */
export interface AppState {
  user: UserProfile | null;
  /** 계정 비밀번호 (숫자) */
  password: string | null;
  /** 넘긴(Yes/No) 프로필 id */
  swiped: { profileId: string; liked: boolean }[];
  rooms: ChatRoom[];
  /** 토키 구체화 대화 기록 (최대 5회) */
  refinements: Refinement[];
  /** 오늘(KST) 넘긴 프로필 수 */
  dailySwipes: { day: string; count: number };
  /** 차단한 프로필 id */
  blocked: string[];
  /** 데모: 가상 프로필이 보낸 실제 대화 요청을 이미 한 번 만들어 보였는지 */
  demoRequestSeeded: boolean;
  /** 신고 기록 (데모: 이 기기에만 남는다) */
  reports: { targetId: string; roomId: string | null; reason: string; detail: string; createdAt: number }[];
  /** 데모: 가입만 하고 아직 토키를 만들지 않은 계정. 가입 뒤 로그인할 수 있게 저장해 둔다 */
  pendingAccount: { id: string; nickname: string; photo: string; gender: Gender; password: string } | null;
  /** 설문: 지금까지 내가 연 매칭 수 (나간 방도 센다) */
  matchesOpened: number;
  /** 설문 응답 (데모: 이 기기에만 남는다. 점수와 건너뛰기 여부만) */
  surveys: SurveyResponse[];
  /** 설문 관리자 화면용: 나간 방도 실제 대화 메시지 수를 남겨 둔다 */
  /**
   * 지운 방의 매치 기록 (관리자 통계용). personaTurns가 없는 예전 기록은 0으로 읽는다.
   * group: 그 매칭에서 한 행동으로 정해진 그룹 (null = 미정). 예전 기록은 가입 때 배정된 그룹이 들어 있다
   * role: 그 매칭에서 내 역할 (없으면 내가 연 매칭). 받은 요청이면 group·personaTurns·createdAt은 받은 사람 기준이다
   */
  matchLog: { matchId: string; role?: SurveyRole; group: 'A' | 'B' | null; realStarted: boolean; realMessageCount: number; personaTurns: number; createdAt: number }[];
}

const KEY = 'b-five:v1';

export const EMPTY_STATE: AppState = {
  user: null,
  password: null,
  swiped: [],
  rooms: [],
  refinements: [],
  blocked: [],
  reports: [],
  demoRequestSeeded: false,
  dailySwipes: { day: '', count: 0 },
  pendingAccount: null,
  matchesOpened: 0,
  surveys: [],
  matchLog: [],
};

export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return EMPTY_STATE;
    const parsed = JSON.parse(raw) as Partial<AppState>;
    return {
      user: parsed.user ?? null,
      password: typeof parsed.password === 'string' ? parsed.password : null,
      swiped: parsed.swiped ?? [],
      rooms: parsed.rooms ?? [],
      refinements: parsed.refinements ?? [],
      blocked: parsed.blocked ?? [],
      dailySwipes: parsed.dailySwipes ?? { day: '', count: 0 },
      reports: parsed.reports ?? [],
      demoRequestSeeded: parsed.demoRequestSeeded ?? false,
      pendingAccount: parsed.pendingAccount ?? null,
      matchesOpened: parsed.matchesOpened ?? 0,
      surveys: parsed.surveys ?? [],
      matchLog: (parsed.matchLog ?? []).map((m) => ({ ...m, personaTurns: m.personaTurns ?? 0 })),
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
