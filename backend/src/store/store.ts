import type { Answer, Message, NewMessage, Persona, Recommendation, Room, User } from '../domain/model.js';
import type { AnimalId, PersonaCard } from '../domain/types.js';

/**
 * 저장소 인터페이스.
 * 구현체(MemoryStore, PgStore)는 모두 같은 서비스 규칙을 지킨다:
 * 꼬리 질문 2개, 1:1 방, 페르소나 모의 대화 5회, 같은 방 전환, 공개 규칙.
 */
/** 온보딩 진행 상태: 지금까지 답변과 섹션별로 채워진 카드 초안 */
export interface OnboardingDraft {
  /** 지금까지 모은 답변 (메인 + 꼬리) */
  answers: Answer[];
  /** 섹션별로 채워진 카드 초안 */
  card: { hobbies: string[]; personality: string[]; tone: string; values: string[]; ideal: string };
  /** 지금 사용자에게 던져 놓은 꼬리 질문 (없으면 null) */
  pendingFollowUp: { questionId: string; text: string } | null;
  /** 사용한 꼬리 질문 수 */
  followUpsUsed: number;
}

export interface Store {
  /** 비밀번호 해시를 받아 사용자를 만든다. 닉네임은 고유해야 한다 */
  createUser(nickname: string, animal: AnimalId, passwordHash: string): Promise<User>;
  /** 닉네임(ID)으로 자격 증명 조회. 없으면 null */
  getUserByNickname(nickname: string): Promise<{ user: User; passwordHash: string } | null>;
  getUser(id: string): Promise<User | null>;
  /** 사용자와 관련 데이터를 모두 지운다 */
  deleteUser(id: string): Promise<void>;

  getOnboardingDraft(userId: string): Promise<OnboardingDraft | null>;
  saveOnboardingDraft(userId: string, draft: OnboardingDraft): Promise<void>;
  deleteOnboardingDraft(userId: string): Promise<void>;

  savePersona(userId: string, answers: Answer[], persona: PersonaCard): Promise<void>;
  getPersona(userId: string): Promise<Persona | null>;

  /** 추천 목록. includeMock이 false면 가상 프로필을 뺀다 */
  recommend(userId: string, limit: number, includeMock?: boolean): Promise<Recommendation[]>;
  swipe(swiperId: string, targetId: string, liked: boolean): Promise<void>;
  /** 넘긴(No) 기록을 지워 다시 볼 수 있게 한다 */
  resetPassed(userId: string): Promise<void>;

  createRoom(initiatorId: string, partnerId: string): Promise<Room>;
  findOpenRoom(a: string, b: string): Promise<Room | null>;
  getRoom(id: string): Promise<Room | null>;
  listRooms(userId: string): Promise<Room[]>;
  closeRoom(roomId: string, userId: string): Promise<void>;

  addMessage(message: NewMessage): Promise<Message>;
  startRealChat(roomId: string, userId: string): Promise<Room>;
  visibleMessages(roomId: string, viewerId: string): Promise<Message[]>;
  /** 페르소나 응답 생성용: 페르소나 단계 대화 기록 */
  personaHistory(roomId: string): Promise<Message[]>;

  /** 서버 시작 때 미리 해 둘 일 (예: 추천 일치도 색인 채우기). 없으면 건너뛴다 */
  warmUp?(): Promise<void>;

  close(): Promise<void>;
}

export const TRANSITION_TEXT =
  '🔔 지금부터 실제 상대와의 대화예요. 위의 AI 페르소나 대화는 이제 두 사람 모두 볼 수 있어요.';
