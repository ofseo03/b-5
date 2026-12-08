/** 회원가입 성별 */
export type Gender = 'male' | 'female';

/** 추천할 상대 성별: 남성에게는 여성, 여성에게는 남성. 성별 정보가 없으면 null (거르지 않음) */
export function oppositeGender(gender: Gender | null | undefined): Gender | null {
  if (gender === 'male') return 'female';
  if (gender === 'female') return 'male';
  return null;
}

export type AnimalId =
  | 'cat'
  | 'dog'
  | 'rabbit'
  | 'fox'
  | 'bear'
  | 'penguin'
  | 'hamster'
  | 'otter';

export interface Animal {
  id: AnimalId;
  emoji: string;
  name: string;
  color: string;
}

/** 온보딩 질문 — 답변은 자유 서술 자연어만 받는다 (선택지 없음) */
export interface Question {
  id: string;
  title: string;
  helper?: string;
  /** 자유 서술 입력칸 */
  textPlaceholder?: string;
  /** 꼬리 질문이 나올 수 있는 질문인지 (판단은 백엔드 LLM이 답변마다 한다) */
  hasFollowUp?: boolean;
}

export interface Answer {
  questionId: string;
  /** 사용자가 직접 입력한 자연어 답변 */
  text: string;
}

/**
 * 5섹션 페르소나 카드 (PR6 백엔드 personaDto와 동일 모양).
 * 서버에서는 LLM이 온보딩 답변마다 섹션을 작성한다.
 */
export interface PersonaCard {
  /** 취미 (weekend 답변에서) */
  hobbies: string[];
  /** 성격 (social·conflict 답변에서) */
  personality: string[];
  /** 말투 (tone 답변에서) */
  tone: string;
  /** 관계 가치관 (values 답변에서) */
  values: string[];
  /** 이상적인 만남 (ideal 답변) */
  ideal: string;
}

export interface UserProfile {
  id: string;
  nickname: string;
  /** 동물 캐릭터. 사람 캐릭터 사진을 고른 새 가입자는 null (이전 데모 데이터만 쓴다) */
  animal: AnimalId | null;
  /** 가입할 때 고른 사람 캐릭터 사진 (예: /profiles/F12.webp). 이전 데모 데이터에는 없다 */
  photo?: string | null;
  /** 가입할 때 받은 성별 (이전 데모 데이터에는 없을 수 있다) */
  gender?: Gender | null;
  persona: PersonaCard;
  /** 내 페르소나가 상대에게 건넬 첫마디 (직접 쓴다) */
  opener?: string | null;
  createdAt: number;
}

/** 테스트용 가상 프로필 (Mock Data 전용) */
export interface MockProfile {
  id: string;
  nickname: string;
  animal: AnimalId | null;
  gender?: Gender | null;
  /** 프로필 사진 경로 (예: /profiles/M01.webp). 없으면 동물 캐릭터 */
  photo?: string | null;
  intro: string;
  /** 페르소나가 상대에게 건넬 첫마디 */
  opener: string;
  persona: PersonaCard;
}

export type Sender = 'me' | 'persona' | 'partner' | 'system';

export interface ChatMessage {
  id: string;
  sender: Sender;
  text: string;
  createdAt: number;
  /** 메시지가 오간 단계 */
  phase: 'persona' | 'real';
  /** 시스템 메시지 종류 */
  kind?: 'notice' | 'role' | 'transition';
  /** true면 상대에게 대화가 공개돼도 본인에게만 보인다 (안내 문구) */
  ownerOnly?: boolean;
}

export interface ChatRoom {
  id: string;
  partnerId: string;
  mode: 'persona' | 'real';
  /** 페르소나에게 보낸 메시지 수 (최대 MAX_PERSONA_TURNS) */
  personaTurns: number;
  messages: ChatMessage[];
  createdAt: number;
  /** 데모: 가상 프로필이 나에게 실제 대화를 요청한 방이면 'partner' (기본은 내가 말을 건 방) */
  role?: 'initiator' | 'partner';
  realRequestedAt?: number;
  realStartedAt?: number;
}

export interface Match {
  profileId: string;
  score: number;
}
