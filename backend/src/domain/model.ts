import type { AnimalId, Answer, Gender, PersonaCard } from './types.js';

export interface User {
  id: string;
  nickname: string;
  animal: AnimalId;
  /** 가입할 때 받은 성별. 가상 프로필·이전 가입자는 null */
  gender?: Gender | null;
  isMock: boolean;
  createdAt: Date;
}

export interface Persona extends PersonaCard {
  intro?: string | null;
}

export interface Room {
  id: string;
  initiatorId: string;
  partnerId: string;
  mode: 'persona' | 'real';
  personaTurns: number;
  realStartedAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
}

export interface Message {
  id: string;
  roomId: string;
  senderType: 'user' | 'persona' | 'system';
  senderUserId: string | null;
  phase: 'persona' | 'real';
  kind: 'notice' | 'role' | 'transition' | null;
  /** 이 사람에게만 보이는 안내. null이면 공개 규칙을 따른다 */
  audienceId: string | null;
  body: string;
  createdAt: Date;
}

export type NewMessage = Omit<Message, 'id' | 'createdAt' | 'kind' | 'audienceId' | 'senderUserId'> & {
  kind?: Message['kind'];
  audienceId?: string | null;
  senderUserId?: string | null;
};

export interface Recommendation {
  user: User;
  intro: string | null;
  score: number;
  common: string[];
  different: string[];
}

export type { Answer };

/** 서비스 규칙 위반 (DB 트리거와 같은 규칙) */
export class RuleError extends Error {
  constructor(
    public code:
      | 'room_closed'
      | 'persona_phase_over'
      | 'persona_turn_limit'
      | 'not_initiator'
      | 'real_not_started'
      | 'not_member'
      | 'room_exists'
      | 'follow_up_limit'
      | 'invalid',
    message: string,
  ) {
    super(message);
  }
}
