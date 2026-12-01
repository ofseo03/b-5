// 화면에서 쓰는 데이터 타입.
// b-5 백엔드(backend/src/serialize.ts, backend/README.md)의 응답을 lib/api.ts가 이 모양으로 바꿔서 넘긴다.
// - id는 백엔드와 같이 UUID 문자열이다.
// - 시각은 백엔드의 밀리초 숫자를 ISO 문자열로 바꿔 둔다 (lib/format.ts가 ISO를 받는다).

/** 백엔드가 지원하는 동물 캐릭터 id (backend/src/domain/types.ts AnimalId와 같다) */
export type AnimalId = "cat" | "dog" | "rabbit" | "fox" | "bear" | "penguin" | "hamster" | "otter";

/** 로그인한 나 */
export interface Me {
  id: string;
  nickname: string;
  animal: AnimalId;
  /** 가입 질문을 마쳐 페르소나 카드가 있는지 (없으면 가입 질문 화면으로 보낸다) */
  persona_ready: boolean;
}

/** GET /api/meta 에서 쓰는 값 */
export interface Meta {
  animals: { id: AnimalId; label: string }[];
  /** 메인 가입 질문 수 (꼬리 질문 제외) */
  questions_total: number;
  /** 꼬리 질문 최대 개수 (서비스 규칙: 2개) */
  max_follow_ups: number;
  /** 페르소나 모의 대화 최대 횟수 (서비스 규칙: 5회) */
  persona_turn_limit: number;
}

/**
 * 페르소나 카드 (백엔드 PersonaCard와 같은 5개 섹션).
 * 가입 질문 답변을 카드 작성 에이전트(LLM)가 정리한 것이라 '경향'이지 단정이 아니다.
 */
export interface Persona {
  hobbies: string[];
  personality: string[];
  tone: string;
  values: string[];
  /** 마음이 맞는 사람과 보내고 싶은 하루 */
  ideal: string;
}

/** 추천 목록에 보이는 다른 사람 */
export interface PublicProfile {
  id: string;
  nickname: string;
  animal: AnimalId;
  /** 한 줄 소개 (가상 프로필만 있고, 일반 사용자는 빈 문자열일 수 있다) */
  intro: string;
  /** 테스트용 가상 프로필이면 true */
  is_mock: boolean;
}

/** 추천 카드 한 장 (GET /api/recommendations 의 items) */
export interface FeedCard {
  user: PublicProfile;
  /** 명사 코사인 유사도 0~100. 참고용 수치일 뿐 관계를 예측하지 않는다 */
  match_rate: number;
  /** 백엔드가 함께 주는 참고용 안내 문구 */
  match_note: string;
  common_keywords: string[];
  different_keywords: string[];
}

/** 가입 질문 하나 (메인 질문 또는 꼬리 질문) */
export interface InterviewQuestion {
  /** 백엔드에 답을 보낼 때 쓰는 questionId (꼬리 질문은 "<메인 id>_more") */
  key: string;
  text: string;
  /** 입력창 예시 문구 (꼬리 질문에는 없다) */
  hint: string;
  /** 질문 아래 보조 설명 */
  helper: string;
  is_followup: boolean;
  /** 몇 번째 메인 질문인지 (꼬리 질문은 부모 질문 번호) */
  number: number;
}

/**
 * 가입 질문 화면 상태.
 * - in_progress: 질문에 답하는 중
 * - ready: 마지막 답까지 보내 카드가 완성됨 (결과 보기 직전)
 * - completed: 이미 페르소나가 있고 다시 하기를 누르지 않음
 */
export interface InterviewState {
  status: "in_progress" | "ready" | "completed";
  question: InterviewQuestion | null;
  progress: { answered: number; total: number };
  /** 이번 화면에서 주고받은 질문과 답 (새로고침하면 비워진다: 서버가 질문 문장을 돌려주지 않음) */
  history: { question: string; answer: string; is_followup: boolean }[];
  followups_left: number;
}

/**
 * 대화방 상태.
 * - persona: 상대의 AI 페르소나와 모의 대화 중 (나만 보임)
 * - active: 같은 방에서 실제 대화 중 (양쪽 모두 보임)
 */
export type RoomStatus = "persona" | "active";
/** owner: 상대 페르소나와 대화를 시작한 사람(백엔드 initiator), target: 페르소나의 주인(백엔드 partner) */
export type RoomRole = "owner" | "target";
/** 보는 사람 기준 보낸 사람 */
export type MessageAuthor = "me" | "partner" | "my_persona" | "partner_persona" | "system";

export interface Message {
  id: string;
  room_id: string;
  phase: "persona" | "real";
  author: MessageAuthor;
  content: string;
  /** 시스템 메시지 종류: notice(안내) · role(역할 안내) · transition(실제 대화 전환) */
  kind: "notice" | "role" | "transition" | null;
  /** 실제 대화로 바뀌어도 나에게만 보이는 안내 */
  owner_only: boolean;
  created_at: string;
}

export interface RoomSummary {
  id: string;
  status: RoomStatus;
  role: RoomRole;
  partner: { id: string; nickname: string; animal: AnimalId };
  persona_turns_used: number;
  persona_turn_limit: number;
  last_message: Message | null;
  created_at: string;
  /** 목록 정렬용: 마지막 메시지 → 실제 대화 시작 → 방 생성 순으로 가장 최근 시각 */
  updated_at: string;
}

export interface RoomDetail extends RoomSummary {
  /** 지금 메시지를 보낼 수 있는지 (페르소나 단계는 owner만, 5회까지) */
  can_send: boolean;
  /** '대화하기'로 실제 대화를 시작할 수 있는지 (페르소나 단계의 owner) */
  can_switch: boolean;
}
