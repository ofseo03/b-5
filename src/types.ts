/** 프로필 캐릭터 id (예: 'fox-1'). 종(species)과 번호로 이루어진다 */
export type AnimalId = string;

export interface Animal {
  id: AnimalId;
  /** 동물 종 (예: 'fox') */
  species: string;
  /** 화면에 보이는 이름 (예: '여우') */
  name: string;
  /** 캐릭터 이미지 경로 */
  image: string;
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

/** 고정 형식 페르소나 카드: 성격 · 말투 · 취미 */
export interface PersonaCard {
  personality: string[];
  tone: string;
  toneStyle: ToneStyle;
  hobbies: string[];
  /** 매칭용 관심사 키워드 */
  interests: string[];
  /** 매칭용 가치관 키워드 */
  values: string[];
}

export interface UserProfile {
  id: string;
  nickname: string;
  animal: AnimalId;
  persona: PersonaCard;
  createdAt: number;
  /** 토키가 AI로 만든 캐릭터라는 안내를 확인한 시각 (확인 전이면 없음) */
  aiConfirmedAt?: number;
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
