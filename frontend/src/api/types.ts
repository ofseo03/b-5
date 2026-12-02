import type { ReportReason } from '../data/reportReasons';
import type { AnimalId, Answer, ChatMessage, Choice } from '../types';

/** 백엔드 API(backend/README.md)와 같은 모양의 데이터 */
export interface Me {
  id: string;
  nickname: string;
  animal: AnimalId;
}

export interface PublicProfile {
  id: string;
  nickname: string;
  animal: AnimalId;
  intro: string;
  isMock?: boolean;
}

export interface BlockedProfile {
  profile: PublicProfile;
  blockedAt: number;
}

export interface Recommendation {
  profile: PublicProfile;
  score: number;
  common: string[];
  different: string[];
}

/** 하루 프로필 제한 (서버 설정, 제한이 없으면 null) */
export interface DailyQuota {
  limit: number;
  used: number;
  remaining: number;
}

export interface RecommendationPage {
  items: Recommendation[];
  daily: DailyQuota | null;
}

export interface RoomView {
  id: string;
  partner: PublicProfile;
  /** initiator: 상대 페르소나와 대화를 시작한 사람, partner: 페르소나의 주인 */
  role: 'initiator' | 'partner';
  mode: 'persona' | 'real';
  personaTurns: number;
  maxPersonaTurns: number;
  createdAt: number;
  /** initiator가 '대화하기'로 실제 대화를 요청한 시각 (partner가 수락하면 시작) */
  realRequestedAt: number | null;
  realStartedAt: number | null;
  lastMessage?: ChatMessage | null;
}

/** 화면에 보여 주는 페르소나 카드: 취미 · 성격 · 말투 · 가치관 · 이상적인 하루 */
export interface PersonaView {
  personality: string[];
  tone: string;
  hobbies: string[];
  values: string[];
  ideal: string;
  /** 추천 카드에 보이는 한 줄 소개 (직접 적는 것, 없으면 빈 문자열) */
  intro: string;
}

export interface Session {
  user: Me;
  persona: PersonaView | null;
}

/** 온보딩 질문. 서버 모드는 자유 서술만, 데모 모드는 선택지가 함께 올 수 있다 */
export interface OnboardingQuestion {
  id: string;
  title: string;
  helper?: string;
  textPlaceholder?: string;
  choices?: Choice[];
  select?: 'single' | 'multi' | 'none';
  maxSelect?: number;
  /** false면 선택지만 골라도 넘어갈 수 있다 (기본 true) */
  textRequired?: boolean;
}

/** 진행 상황: 메인 질문 몇 번째(0부터)인지, 꼬리 질문을 몇 개 썼는지 */
export interface OnboardingProgress {
  index: number;
  total: number;
  followUpsUsed: number;
  maxFollowUps: number;
}

/** 온보딩 한 단계: 다음 질문 / 꼬리 질문 / 완성된 페르소나 */
export type OnboardingStep =
  | ({ step: 'question'; question: OnboardingQuestion } & OnboardingProgress)
  | ({ step: 'followUp'; question: OnboardingQuestion } & OnboardingProgress)
  | { step: 'done'; persona: PersonaView };

export type ApiEvent =
  | { type: 'message'; roomId: string; message: ChatMessage }
  | { type: 'room'; roomId: string };

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

/**
 * 화면이 쓰는 데이터 계층.
 * - LocalApi: 브라우저 안에서만 동작 (가상 프로필 + 규칙 기반 페르소나, localStorage)
 * - RemoteApi: 백엔드 API + WebSocket
 */
export interface Api {
  readonly mode: 'local' | 'remote';
  /** true면 닉네임 + 비밀번호(숫자)로 가입·로그인한다 (서버 모드) */
  readonly accounts: boolean;
  restore(): Promise<Session | null>;
  signUp(nickname: string, animal: AnimalId, password?: string): Promise<Me>;
  login(nickname: string, password: string): Promise<Session>;
  /** 비밀번호 바꾸기 (서버 모드) */
  changePassword(currentPassword: string, newPassword: string): Promise<void>;
  /** 온보딩을 시작하거나 이어서 한다 */
  startOnboarding(): Promise<OnboardingStep>;
  /** 지금 질문(또는 꼬리 질문)에 답한다 */
  answerOnboarding(answer: Answer): Promise<OnboardingStep>;
  /** 카드를 직접 고친다 (형식은 그대로, 개인정보·단정 표현은 거절) */
  updatePersona(card: PersonaView): Promise<PersonaView>;
  /** 추천 목록과 오늘 남은 프로필 수 (하루 제한이 있으면 남은 수만큼만) */
  recommendations(): Promise<RecommendationPage>;
  swipe(targetId: string, liked: boolean): Promise<RoomView | null>;
  resetPassed(): Promise<void>;
  listRooms(): Promise<RoomView[]>;
  getRoom(roomId: string): Promise<{ room: RoomView; messages: ChatMessage[] }>;
  send(roomId: string, text: string, confirmPersonalInfo?: boolean): Promise<{ room: RoomView; messages: ChatMessage[] }>;
  /** '대화하기': 실제 대화 요청 (가상 프로필은 바로 수락해 실제 대화가 시작된다) */
  switchToReal(roomId: string): Promise<{ room: RoomView; messages: ChatMessage[] }>;
  /** 요청을 받은 사람(partner)이 수락한다 */
  acceptReal(roomId: string): Promise<{ room: RoomView; messages: ChatMessage[] }>;
  /** 요청을 받은 사람(partner)이 거절한다. 방이 닫힌다 */
  declineReal(roomId: string): Promise<void>;
  leave(roomId: string): Promise<void>;
  /** 첫 마디 추천 (내 카드와 상대 카드를 보고 최대 3개) */
  icebreakers(roomId: string): Promise<string[]>;
  /** 차단: 열린 방이 닫히고, 서로 추천에 나오지 않는다. 상대에게 알리지 않는다 */
  block(targetId: string): Promise<void>;
  /** 내가 차단한 사람 목록 */
  listBlocks(): Promise<BlockedProfile[]>;
  /** 차단 풀기 (닫힌 대화방은 다시 열리지 않는다) */
  unblock(targetId: string): Promise<void>;
  /** 신고: 기록을 남기고 차단도 함께 한다 */
  report(input: { targetId: string; roomId?: string; reason: ReportReason; detail?: string }): Promise<void>;
  deleteAll(): Promise<void>;
  subscribe(listener: (e: ApiEvent) => void): () => void;
}
