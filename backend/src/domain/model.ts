import type { AnimalId, Answer, Gender, PersonaCard } from './types.js';
import type { ReportReason } from './report.js';
import type { StudyGroup } from './survey.js';

export interface User {
  id: string;
  nickname: string;
  /** 동물 캐릭터. 사람 캐릭터 사진(photo)을 고른 새 가입자는 null (사진이 없는 이전 가입자만 쓴다) */
  animal: AnimalId | null;
  /** 가입할 때 받은 성별. 가상 프로필·이전 가입자는 null */
  gender?: Gender | null;
  /** 설문 실험 그룹 (가입할 때 50:50 무작위 배정). 이전 가입자·가상 프로필은 null → 실험에서 빼고 기존 흐름 */
  group?: StudyGroup | null;
  /** 프로필 사진 (사람 캐릭터 이미지 경로, 예: /profiles/M01.webp). 가입할 때 고른다. 없으면(이전 가입자) 동물 캐릭터를 보여 준다 */
  photo?: string | null;
  isMock: boolean;
  /** 비밀번호를 바꿀 때마다 1씩 오른다. 토큰에 담긴 버전과 다르면 로그아웃된 것으로 본다 */
  sessionVersion: number;
  createdAt: Date;
}

export interface Persona extends PersonaCard {
  intro?: string | null;
  /** 토키가 상대에게 건넬 첫마디 (주인이 직접 쓴다). 아직 안 썼으면 null */
  opener?: string | null;
  /** 위험·욕설 표현으로 플래그된 횟수 (조정 API 판정) */
  flagCount?: number;
  /** 가상 프로필 전용: 카드로 줄이기 전의 페르소나 문서 원문. 카드처럼 화면·API 응답에 담지 않는다 */
  doc?: string | null;
}

export interface Room {
  id: string;
  initiatorId: string;
  partnerId: string;
  mode: 'persona' | 'real';
  /** 토키 대화 없이 프로필만 보고 바로 실제 대화를 요청한 방 (설문 실험 B그룹). 방을 만들 때 정해지고 바뀌지 않는다 */
  direct: boolean;
  personaTurns: number;
  /** initiator가 실제 대화를 요청한 시각. partner가 수락하면 실제 대화가 시작된다 */
  realRequestedAt: Date | null;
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
}

export type { Answer };

/** 신고 한 건 */
export interface NewReport {
  reporterId: string;
  targetId: string;
  roomId: string | null;
  reason: ReportReason;
  detail: string;
}

/** 위험·욕설 표현 플래그 한 건 */
export interface NewModerationFlag {
  userId: string;
  roomId?: string | null;
  messageId?: string | null;
  /** 무엇을 검사했는지: 대화 메시지 / 토키 첫마디 / 상태 메시지 */
  source: 'message' | 'opener' | 'intro';
  categories: string[];
}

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
      | 'blocked'
      | 'real_not_requested'
      | 'refine_limit'
      | 'survey_duplicate'
      | 'invalid',
    message: string,
  ) {
    super(message);
  }
}
