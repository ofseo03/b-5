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

/** 대화 말투 스타일 (페르소나 응답 톤 결정) */
export type ToneStyle = 'warm' | 'calm' | 'playful' | 'polite';

export interface Choice {
  id: string;
  label: string;
  /** 이 선택지가 가리키는 키워드 (관심사·가치관 매칭용) */
  keyword?: string;
}

export interface Question {
  id: string;
  title: string;
  helper?: string;
  /** single: 하나만, multi: 여러 개(최대 maxSelect), none: 자유 서술만 */
  select: 'single' | 'multi' | 'none';
  maxSelect?: number;
  choices: Choice[];
  /** 자유 서술 입력칸 (선택) */
  textPlaceholder?: string;
  textRequired?: boolean;
  /** 답변에 따라 꼬리 질문을 만들어 낸다. 없으면 null */
  followUp?: (answer: Answer) => FollowUpQuestion | null;
}

export interface FollowUpQuestion {
  id: string;
  parentId: string;
  title: string;
  textPlaceholder: string;
}

export interface Answer {
  questionId: string;
  choiceIds: string[];
  text: string;
}

/**
 * 페르소나 카드: 취미 · 성격 · 말투 · 가치관 · 이상형.
 * 가입 질문 6개의 답변을 분석해 카드 작성 에이전트(LLM)가 채운다.
 * - 취미·성격은 답변이 쌓일수록 추가된다
 * - 이상형은 "마음 맞는 사람과 보내고 싶은 하루" 답변 원문
 */
export interface PersonaCard {
  /** 취미 (Q1 답변에서) */
  hobbies: string[];
  /** 성격 (Q2·Q5 답변에서) */
  personality: string[];
  /** 말투 (Q3 답변에서) */
  tone: string;
  /** 관계 가치관 (Q4 답변에서) */
  values: string[];
  /** 이상적인 만남 (Q6 답변 원문) */
  ideal: string;
}

export interface UserProfile {
  id: string;
  nickname: string;
  animal: AnimalId;
  persona: PersonaCard;
  createdAt: number;
}

/** 테스트용 가상 프로필 (Mock Data 전용) */
export interface MockProfile {
  id: string;
  nickname: string;
  animal: AnimalId;
  intro: string;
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
  /** true면 실제 대화가 시작돼도 본인에게만 보인다 (역할 안내 등) */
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
  realStartedAt?: number;
}

export interface Match {
  profileId: string;
  score: number;
  common: string[];
  different: string[];
}
