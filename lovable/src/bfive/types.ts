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
 * 5섹션 토키 카드 (PR6 백엔드 personaDto와 동일 모양).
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
  photo?: string | null | undefined;
  /** 가입할 때 받은 성별 (이전 데모 데이터에는 없을 수 있다) */
  gender?: Gender | null;
  persona: PersonaCard;
  /** 내 토키가 상대에게 건넬 첫마디 (직접 쓴다) */
  opener?: string | null;
  /** 상태 메시지(한 줄 소개). 토키를 만들 때 추천 문장이 기본값으로 들어가고, 마이 화면에서 고친다 */
  intro?: string | null;
  createdAt: number;
}

/** 테스트용 가상 프로필 (Mock Data 전용) */
export interface MockProfile {
  id: string;
  nickname: string;
  animal: AnimalId | null;
  gender?: Gender | null;
  /** 프로필 사진 경로 (예: /profiles/M01.webp). 없으면 동물 캐릭터 */
  photo?: string | null | undefined;
  intro: string;
  /** 토키가 상대에게 건넬 첫마디 */
  opener: string;
  persona: PersonaCard;
  /** 카드로 줄이기 전의 페르소나 문서 원문 (서버 전용, 가상 프로필 일부만). 화면·API 응답에는 담지 않는다 */
  doc?: string | null;
}

export type Sender = 'me' | 'persona' | 'partner' | 'system';

export interface ChatMessage {
  id: string;
  sender: Sender;
  /**
   * 토키 말(sender: persona)이 누구의 토키인지: 'me' = 내 토키, 'partner' = 상대의 토키 (백엔드 messageDto.personaOf와 같다).
   * 한 방에서 두 사람의 토키가 모두 말할 수 있다 (요청을 받은 사람도 요청한 사람의 토키와 대화한다).
   * 없으면(이전 데이터) 그 방 토키 주인의 토키다 (lib/chatRoom.ts isMyToki)
   */
  personaOf?: 'me' | 'partner';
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
  /** 말을 건 사람(initiator)이 상대의 토키에게 보낸 메시지 수 (최대 MAX_PERSONA_TURNS) */
  personaTurns: number;
  /**
   * 요청을 받은 사람(partner)이 요청한 사람의 토키에게 보낸 메시지 수 (최대 MAX_PERSONA_TURNS, 따로 센다).
   * 데모에서는 가상 프로필이 요청해 온 방(role: partner)에서 내가 보낸 수
   */
  partnerPersonaTurns?: number;
  messages: ChatMessage[];
  createdAt: number;
  /** 데모: 가상 프로필이 나에게 실제 대화를 요청한 방이면 'partner' (기본은 내가 말을 건 방) */
  role?: 'initiator' | 'partner';
  realRequestedAt?: number;
  realStartedAt?: number;
  /**
   * 설문: 내가 연 몇 번째 매칭인지 (0부터, 나간 방도 센다). 처음 3번만 설문을 띄운다.
   * 요청을 받은 방(role: partner)은 내가 받은 몇 번째 요청인지로 따로 센다 (데모는 요청을 한 번만 만들어 보이므로 늘 0)
   */
  matchIndex?: number;
  /**
   * 설문 실험 그룹: 이 매칭에서 한 행동으로 정해진다 (decideStudyGroup, 백엔드 Room.studyGroup과 같다).
   * A = 토키와 대화 없이 바로 '대화하기'(AI 대화 없음), B = 토키에게 먼저 말을 걺(AI 대화 있음), 없음 = 아직 미정. 성별과 무관
   */
  studyGroup?: 'A' | 'B' | null;
  /**
   * 요청을 받은 사람의 설문 실험 그룹 (decidePartnerStudyGroup, 백엔드 Room.partnerStudyGroup과 같다).
   * A = 요청한 사람의 토키와 대화하지 않고 수락, B = 수락 전에 그 토키에게 말을 걺, 없음 = 아직 미정.
   * 데모에서는 가상 프로필이 요청해 온 방(role: partner)에서 내 그룹
   */
  partnerStudyGroup?: 'A' | 'B' | null;
}

export interface Match {
  profileId: string;
  score: number;
}
