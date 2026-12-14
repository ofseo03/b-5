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
  /** initiator가 partner의 AI 토키에게 보낸 메시지 수 (최대 MAX_PERSONA_TURNS) */
  personaTurns: number;
  /** partner가 initiator의 AI 토키에게 보낸 메시지 수 (요청받은 뒤부터, 최대 MAX_PERSONA_TURNS. 따로 센다) */
  partnerPersonaTurns: number;
  /** initiator가 실제 대화를 요청한 시각. partner가 수락하면 실제 대화가 시작된다 */
  realRequestedAt: Date | null;
  realStartedAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  /**
   * 설문 실험 그룹: 이 매칭에서 한 행동으로 정해진다 (decideStudyGroup).
   * A = 토키와 대화 없이 바로 실제 대화를 요청, B = 토키에게 먼저 말을 걺, null = 아직 미정 (성별과 무관하게 모두 같은 규칙)
   */
  studyGroup: StudyGroup | null;
  /**
   * 요청을 받은 사람(partner)의 설문 실험 그룹 (decidePartnerStudyGroup). 요청한 사람의 그룹과 따로 정해진다.
   * A = 요청한 사람의 토키와 대화하지 않고 수락, B = 수락 전에 그 토키에게 말을 걺, null = 아직 미정
   */
  partnerStudyGroup: StudyGroup | null;
}

export interface Message {
  id: string;
  roomId: string;
  senderType: 'user' | 'persona' | 'system';
  senderUserId: string | null;
  /** 토키가 한 말이면 그 토키의 주인 (방의 두 사람 중 하나). 토키 말이 아니면 null */
  personaUserId: string | null;
  phase: 'persona' | 'real';
  kind: 'notice' | 'role' | 'transition' | null;
  /** 이 사람에게만 보이는 안내. null이면 공개 규칙을 따른다 */
  audienceId: string | null;
  body: string;
  createdAt: Date;
}

export type NewMessage = Omit<Message, 'id' | 'createdAt' | 'kind' | 'audienceId' | 'senderUserId' | 'personaUserId'> & {
  kind?: Message['kind'];
  audienceId?: string | null;
  senderUserId?: string | null;
  /** 토키 말(senderType 'persona')에만: 그 토키의 주인. 적지 않으면 방의 partner의 토키 */
  personaUserId?: string | null;
};

/**
 * 한 방의 토키 대화 둘 (각자 상대의 AI 토키와 나눈 대화).
 *  - initiator: initiator ↔ partner의 토키 (Yes를 누르면 시작)
 *  - partner  : partner ↔ initiator의 토키 (실제 대화를 요청받은 뒤부터)
 */
export type TokiThread = 'initiator' | 'partner';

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
