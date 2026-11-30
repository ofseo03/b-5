import type { AnimalId, Answer, ChatMessage, PersonaCard } from '../types';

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

export interface Recommendation {
  profile: PublicProfile;
  score: number;
  common: string[];
  different: string[];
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
  realStartedAt: number | null;
  lastMessage?: ChatMessage | null;
}

export interface Session {
  user: Me;
  persona: PersonaCard | null;
}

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
  restore(): Promise<Session | null>;
  signUp(nickname: string, animal: AnimalId, password: string): Promise<Me>;
  login(nickname: string, password: string): Promise<Session>;
  /** 내 상태 메시지 (한 줄 소개) */
  getStatus(): Promise<string>;
  setStatus(text: string): Promise<void>;
  savePersona(answers: Answer[]): Promise<PersonaCard>;
  recommendations(): Promise<Recommendation[]>;
  swipe(targetId: string, liked: boolean): Promise<RoomView | null>;
  resetPassed(): Promise<void>;
  listRooms(): Promise<RoomView[]>;
  getRoom(roomId: string): Promise<{ room: RoomView; messages: ChatMessage[] }>;
  send(roomId: string, text: string, confirmPersonalInfo?: boolean): Promise<{ room: RoomView; messages: ChatMessage[] }>;
  switchToReal(roomId: string): Promise<{ room: RoomView; messages: ChatMessage[] }>;
  leave(roomId: string): Promise<void>;
  deleteAll(): Promise<void>;
  subscribe(listener: (e: ApiEvent) => void): () => void;
}
