import type { ReportReason } from '../data/reportReasons';
import type { SurveyAnswer, SurveyRange, SurveyRole, SurveyStatus, SurveySummary } from '../lib/survey';
import type { AnimalId, Answer, ChatMessage, Gender } from '../types';

/** 백엔드 API(backend/README.md)와 같은 모양의 데이터 */
export interface Me {
  id: string;
  nickname: string;
  /** 동물 캐릭터. 사진을 고른 새 가입자는 null */
  animal: AnimalId | null;
  /** 가입할 때 고른 사람 캐릭터 사진 (예: /profiles/F12.webp). 사진이 없는 이전 가입자는 null */
  photo?: string | null | undefined;
  gender?: Gender | null;
  /** 가입할 때 받은 만 나이. 이전 가입자는 null */
  age?: number | null;
}

export interface PublicProfile {
  id: string;
  nickname: string;
  animal: AnimalId | null;
  /** 프로필 사진 (사람 캐릭터 이미지 경로, 예: /profiles/M01.webp). 없으면(이전 가입자) 동물 캐릭터 */
  photo?: string | null | undefined;
  /** 만 나이 (공개). 이전 가입자·가상 프로필은 null */
  age?: number | null;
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
  /** initiator: 상대 토키와 대화를 시작한 사람, partner: 토키의 주인 */
  role: 'initiator' | 'partner';
  mode: 'persona' | 'real';
  /** 말을 건 사람(initiator)이 상대의 토키에게 보낸 메시지 수 */
  personaTurns: number;
  /**
   * 요청을 받은 사람(partner)이 요청한 사람의 토키에게 보낸 메시지 수 (따로 센다).
   * 그 대화는 수락 전까지 본인만 보므로, 요청한 사람에게는 수락 전까지 0으로 온다
   */
  partnerPersonaTurns?: number;
  maxPersonaTurns: number;
  createdAt: number;
  /** '대화하기'로 실제 대화를 요청한 시각. 상대(partner)는 그동안의 대화를 보고 수락·거절을 정한다 */
  realRequestedAt?: number | null;
  realStartedAt: number | null;
  lastMessage?: ChatMessage | null;
}

export interface Session {
  user: Me;
  /** 토키 카드를 만들었는지. 카드 내용은 본인에게 보여 주지 않는다 */
  hasPersona: boolean;
  /** 내 토키가 건넬 첫마디를 썼는지 */
  hasOpener: boolean;
}

/** 관리자 기록의 이전 페이지를 가리키는 정렬 키 */
export interface AdminCursor {
  createdAt: string;
  id: string;
}

export interface AdminReportRecord {
  id: string;
  createdAt: number;
  reason: string;
  detail: string;
  status: string;
  reporterNickname: string;
  targetNickname: string;
  roomId: string | null;
}

export interface AdminModerationRecord {
  id: string;
  createdAt: number;
  userNickname: string;
  roomId: string | null;
  messageId: string | null;
  source: string;
  categories: string[];
  /** 대화 메시지는 해당 원문만 읽는다. 첫마디·상태 메시지는 원문이 저장되지 않는다 */
  messageBody: string | null;
}

export interface AdminPage<T> {
  items: T[];
  nextCursor: AdminCursor | null;
  total: number;
}

export type AdminReportPage = AdminPage<AdminReportRecord>;
export type AdminModerationPage = AdminPage<AdminModerationRecord>;

/**
 * 토키 구체화 대화 진행 상태 (카드 내용은 담기지 않는다).
 * turns: 답한 횟수, question: 지금 답할 질문 (없으면 null)
 */
export interface RefineState {
  turns: number;
  maxTurns: number;
  question: { text: string } | null;
}

export type ApiEvent =
  | { type: 'message'; roomId: string; message: ChatMessage }
  | { type: 'room'; roomId: string }
  /** 실시간 연결이 끊겼다가 다시 이어졌다: 그사이 놓친 변화가 있을 수 있으니 보고 있는 화면을 다시 불러온다 */
  | { type: 'sync' };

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
 * - LocalApi: 브라우저 안에서만 동작 (가상 프로필 + 데모용 온보딩, localStorage)
 * - RemoteApi: 백엔드 API + WebSocket (PR6 계약: 온보딩 답변마다 LLM이 섹션 작성·꼬리 질문 판단)
 */

/** 온보딩 질문 DTO (백엔드 questionDto와 동일 모양) */
export interface OnboardingQuestion {
  id: string;
  title: string;
  helper?: string;
  textPlaceholder?: string;
  hasFollowUp?: boolean;
}

/** 진행 중인 꼬리 질문 — 문장은 백엔드 LLM이 만든다 */
export interface FollowUpPrompt {
  questionId: string;
  text: string;
}

/** 토키 만들기에서 지나간 질문 하나와 그 답변 */
export interface OnboardingTurn {
  questionId: string;
  question: string | null;
  answer: string;
}

/** GET /api/me/onboarding 응답 */
export interface OnboardingState {
  draft: { answered: string[]; followUpsUsed: number } | null;
  /** 지금까지 본인이 답한 질문과 답변 (답한 순서). question이 null이면 그때 물어본 문장을 알 수 없다 (이전 초안의 꼬리 질문) */
  history?: OnboardingTurn[];
  followUp?: FollowUpPrompt;
  nextQuestion?: OnboardingQuestion;
}

/** POST /api/me/onboarding/answer 응답 */
export type OnboardingResult =
  | { step: 'followUp'; followUp: FollowUpPrompt }
  | { step: 'question'; nextQuestion: OnboardingQuestion }
  | { step: 'done' };

export interface Api {
  readonly mode: 'local' | 'remote';
  restore(): Promise<Session | null>;
  signUp(nickname: string, photo: string, password: string, gender: Gender, age: number): Promise<Me>;
  login(nickname: string, password: string): Promise<Session>;
  /** 이 기기에서 로그아웃한다 (계정은 그대로). 회원가입 직후 로그인 화면으로 보낼 때 쓴다 */
  logout(): void;
  /** 온보딩 진행 상태: 대기 중 꼬리 질문 또는 다음 질문 */
  getOnboarding(): Promise<OnboardingState>;
  /** 온보딩 답변 하나를 제출 — 꼬리 질문/다음 질문/완료를 응답으로 받는다 */
  answerOnboarding(answer: Answer): Promise<OnboardingResult>;
  /** 구체화 대화 진행 상태 */
  getRefine(): Promise<RefineState>;
  /** 구체화 대화의 다음 질문 (답하지 않은 질문이 있으면 그 질문). 5회를 모두 썼으면 refine_limit */
  nextRefineQuestion(): Promise<RefineState>;
  /** 구체화 대화 답변: 새로 드러난 내용이 토키에 덧붙는다 */
  answerRefine(text: string): Promise<RefineState>;
  /** 추천 목록과 오늘 남은 프로필 수 (하루 제한이 있으면 남은 수만큼만) */
  recommendations(): Promise<RecommendationPage>;
  /** 내 토키가 상대에게 건넬 첫마디를 저장한다 (1~80자) */
  setOpener(text: string): Promise<void>;
  /**
   * 내 상태 메시지(한 줄 소개): 다른 사람에게 보이는 프로필 사진 아래 한 줄.
   * saved: 직접 쓰거나 AI 기본값으로 저장된 글이면 true, 아직 없어서 취미 문장을 대신 보여 주면 false
   */
  getIntro(): Promise<{ intro: string; saved: boolean }>;
  /** AI 추천 후보 (최대 3개, 저장하지 않는다). AI를 쓸 수 없으면 503 intro_suggest_unavailable */
  suggestIntros(): Promise<string[]>;
  /** 상태 메시지를 저장한다 (한 줄로 정리, 1~60자). 저장된 글을 돌려준다 */
  setIntro(text: string): Promise<string>;
  swipe(targetId: string, liked: boolean): Promise<RoomView | null>;
  /** 고민 선택: 하루 열람 횟수만 1회 차감하고 카드는 다시 볼 수 있다. */
  deferProfile(targetId: string): Promise<DailyQuota>;
  resetPassed(): Promise<void>;
  listRooms(): Promise<RoomView[]>;
  getRoom(roomId: string): Promise<{ room: RoomView; messages: ChatMessage[] }>;
  /**
   * 메시지 보내기. phase: 보내는 사람이 보고 있던 단계.
   * 그사이 상대가 수락해 실제 대화로 바뀌었으면 보내지 않고 409 phase_changed (토키에게 쓴 글이 실제 상대에게 가지 않게)
   */
  send(roomId: string, text: string, phase?: 'persona' | 'real'): Promise<{ room: RoomView; messages: ChatMessage[] }>;
  /**
   * '대화하기': 실제 대화 요청. 상대가 수락해야 실제 대화가 시작된다 (가상 프로필 상대도 잠시 뒤 수락).
   * 요청을 받은 사람은 정하기 전에 요청한 사람의 AI 토키와 대화해 볼 수 있다 (send, 최대 maxPersonaTurns회)
   */
  switchToReal(roomId: string): Promise<{ room: RoomView; messages: ChatMessage[] }>;
  /** 요청을 받은 사람(partner)이 수락한다 */
  acceptReal(roomId: string): Promise<{ room: RoomView; messages: ChatMessage[] }>;
  /** 요청을 받은 사람(partner)이 거절한다. 방이 닫힌다 */
  declineReal(roomId: string): Promise<void>;
  leave(roomId: string): Promise<void>;
  /** 연령을 입력한 적 없는 이전 가입자가 연령을 넣는다 (성인만) */
  setAge(age: number): Promise<Me>;
  /** 비밀번호 바꾸기. 서버 모드에서는 다른 기기가 로그아웃된다 */
  changePassword(currentPassword: string, newPassword: string): Promise<void>;
  /** 차단: 열린 방이 닫히고, 서로 추천에 나오지 않는다. 상대에게 알리지 않는다 */
  block(targetId: string): Promise<void>;
  /** 신고: 기록을 남기고 차단도 함께 한다 */
  report(input: { targetId: string; roomId?: string; reason: ReportReason; detail?: string }): Promise<void>;
  /** 내가 차단한 사람 목록 */
  listBlocks(): Promise<BlockedProfile[]>;
  /** 차단 풀기 (닫힌 대화방은 다시 열리지 않는다. 그 사람은 추천에 다시 나올 수 있다) */
  unblock(targetId: string): Promise<void>;
  /** 탈퇴: 계정과 토키를 지우고 열려 있던 대화방을 모두 닫는다 (데모 모드는 이 기기의 기록을 모두 지운다) */
  deleteAll(): Promise<void>;
  subscribe(listener: (e: ApiEvent) => void): () => void;

  // 설문 (불확실성 감소 이론, A/B 실험)
  /** 이 매칭(대화방)에서 지금 띄울 설문 단계 */
  getSurvey(roomId: string): Promise<SurveyStatus>;
  /** 설문 응답 또는 건너뛰기 저장 */
  submitSurvey(roomId: string, answer: SurveyAnswer): Promise<SurveyStatus>;
  /** 관리자 모드: 설문 결과 집계. 서버 모드는 로그인 + 관리자 비밀번호가 필요하다 (데모 모드는 이 기기의 응답만) */
  surveySummary(range: SurveyRange, adminPassword?: string, role?: SurveyRole): Promise<SurveySummary>;
  /** 관리자 모드: 신고 내역을 최신순 50건씩 읽는다 */
  adminReports(adminPassword: string, cursor?: AdminCursor | null): Promise<AdminReportPage>;
  /** 관리자 모드: 자동 감지 기록을 최신순 50건씩 읽는다 */
  adminModeration(adminPassword: string, cursor?: AdminCursor | null): Promise<AdminModerationPage>;
}
