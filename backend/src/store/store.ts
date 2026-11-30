import type { Answer, Message, NewMessage, Persona, Recommendation, Room, User } from '../domain/model.js';
import type { AnimalId, PersonaCard } from '../domain/types.js';

/**
 * 저장소 인터페이스.
 * 구현체(MemoryStore, PgStore)는 모두 같은 서비스 규칙을 지킨다:
 * 꼬리 질문 2개, 1:1 방, 페르소나 모의 대화 5회, 같은 방 전환, 공개 규칙.
 */
export interface Store {
  createUser(nickname: string, animal: AnimalId): Promise<User>;
  getUser(id: string): Promise<User | null>;
  /** 사용자와 관련 데이터를 모두 지운다 */
  deleteUser(id: string): Promise<void>;

  savePersona(userId: string, answers: Answer[], persona: PersonaCard): Promise<void>;
  getPersona(userId: string): Promise<Persona | null>;

  recommend(userId: string, limit: number): Promise<Recommendation[]>;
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

  close(): Promise<void>;
}

export const TRANSITION_TEXT =
  '🔔 지금부터 실제 상대와의 대화예요. 위의 AI 페르소나 대화는 이제 두 사람 모두 볼 수 있어요.';
