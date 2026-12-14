import type { Answer, Message, NewMessage, NewModerationFlag, NewReport, Persona, Recommendation, Room, TokiThread, User } from '../domain/model.js';
import type { CardAdditions, CardSection, Refinement } from '../domain/refine.js';
import type { Gender, PersonaCard } from '../domain/types.js';
import type { MatchMessageCount, SurveyPhase, SurveyResponse, SurveyRole } from '../domain/survey.js';

/**
 * 저장소 인터페이스.
 * 구현체(MemoryStore, PgStore)는 모두 같은 서비스 규칙을 지킨다:
 * 꼬리 질문 질문마다 1개, 구체화 대화 5회, 1:1 방, 토키 모의 대화 8회(요청받은 사람도 요청한 사람의 토키와 8회),
 * 같은 방 전환, 공개 규칙(요청받은 뒤부터 상대도 본다. 요청받은 사람의 토키 대화는 수락한 뒤부터).
 */
/** 온보딩 진행 상태: 지금까지 답변과 섹션별로 채워진 카드 초안 */
export interface OnboardingDraft {
  /** 지금까지 모은 답변 (메인 + 꼬리) */
  answers: Answer[];
  /** 섹션별로 채워진 카드 초안 */
  card: { hobbies: string[]; personality: string[]; tone: string; values: string[]; ideal: string };
  /** 지금 사용자에게 던져 놓은 꼬리 질문 (없으면 null) */
  pendingFollowUp: { questionId: string; text: string } | null;
  /** 사용한 꼬리 질문 수 */
  followUpsUsed: number;
}

export interface Store {
  /** 비밀번호 해시를 받아 사용자를 만든다. 닉네임은 고유해야 한다 */
  /** 새 가입자: 사람 캐릭터 사진을 고르고 동물 캐릭터는 비워 둔다 */
  createUser(nickname: string, photo: string, passwordHash: string, gender: Gender): Promise<User>;
  /** 닉네임(ID)으로 자격 증명 조회. 없으면 null */
  getUserByNickname(nickname: string): Promise<{ user: User; passwordHash: string } | null>;
  getUser(id: string): Promise<User | null>;
  /** 비밀번호 해시를 바꾸고 세션 버전을 올린다 (다른 기기 로그아웃). 새 세션 버전을 돌려준다 */
  setPasswordHash(userId: string, passwordHash: string): Promise<number>;
  /**
   * 탈퇴: 계정에 '삭제됨' 표시만 하고(로그인·조회 불가), 본인 것(토키 카드·답변·스와이프·내가 한 차단)을 지운다.
   * 열려 있던 방은 본인이 닫은 것으로 닫고, 닫은 방들을 돌려준다 (상대에게 알리는 데 쓴다).
   * 상대와 나눈 대화방·메시지·설문 응답·신고 기록은 남긴다 (DB 함수 delete_account와 같은 규칙).
   */
  deleteUser(id: string): Promise<Room[]>;

  getOnboardingDraft(userId: string): Promise<OnboardingDraft | null>;
  saveOnboardingDraft(userId: string, draft: OnboardingDraft): Promise<void>;
  deleteOnboardingDraft(userId: string): Promise<void>;

  savePersona(userId: string, answers: Answer[], persona: PersonaCard): Promise<void>;
  getPersona(userId: string): Promise<Persona | null>;
  /** 토키 첫마디를 저장한다. 토키가 없으면 거절 */
  setOpener(userId: string, opener: string): Promise<void>;
  /**
   * 상태 메시지(한 줄 소개)를 저장한다.
   * onlyIfEmpty: 아직 저장된 상태 메시지가 없을 때만 저장한다 (AI 기본값이 사용자가 직접 쓴 글을 덮어쓰지 않게).
   * 저장했으면 true.
   */
  setIntro(userId: string, intro: string, options?: { onlyIfEmpty?: boolean }): Promise<boolean>;

  /** 구체화 대화 기록 (회차 순). 답하지 않은 질문은 answer가 null */
  listRefinements(userId: string): Promise<Refinement[]>;
  /** 다음 회차의 질문을 던져 놓는다. 5회를 넘거나 답하지 않은 질문이 있으면 거절 */
  addRefineQuestion(userId: string, section: CardSection, question: string): Promise<Refinement>;
  /**
   * 던져 놓은 질문에 답을 적고, 새 내용을 그 시점의 카드에 덧붙여 함께 저장한다 (appendToCard 규칙).
   * 저장할 때의 카드에 덧붙이므로, 그사이 다른 곳(토키 대화에서 배우기)에서 덧붙인 내용도 남는다.
   */
  answerRefinement(userId: string, turn: number, answer: string, section: CardSection, added: string[]): Promise<void>;
  /**
   * 새 내용을 그 시점의 카드에 덧붙인다 (appendAllToCard 규칙, 기존 내용은 그대로). 토키 대화에서 배우기에 쓴다.
   * 토키가 없으면 아무것도 하지 않는다.
   */
  appendToPersona(userId: string, additions: CardAdditions): Promise<void>;

  /** 추천 목록 (반대 성별만, 넘겼거나 대화 중인 사람·차단한 사이는 뺀다) */
  recommend(userId: string, limit: number): Promise<Recommendation[]>;
  swipe(swiperId: string, targetId: string, liked: boolean): Promise<void>;
  /** 이 사람에게 남긴 스와이프: true(Yes) / false(No) / null(아직 없음) */
  getSwipe(swiperId: string, targetId: string): Promise<boolean | null>;
  /** 그날(`day`, YYYY-MM-DD) 넘긴 프로필 수 (Yes·No 모두). '다시 보기'와 상관없이 센다 */
  getDailySwipes(userId: string, day: string): Promise<number>;
  /** 그날 넘긴 수를 1 늘리고 새 값을 돌려준다 */
  addDailySwipe(userId: string, day: string): Promise<number>;
  /** 넘긴(No) 기록을 지워 다시 볼 수 있게 한다 */
  resetPassed(userId: string): Promise<void>;

  createRoom(initiatorId: string, partnerId: string): Promise<Room>;
  findOpenRoom(a: string, b: string): Promise<Room | null>;
  getRoom(id: string): Promise<Room | null>;
  listRooms(userId: string): Promise<Room[]>;
  closeRoom(roomId: string, userId: string): Promise<void>;

  addMessage(message: NewMessage): Promise<Message>;
  /** initiator가 실제 대화를 요청한다. 이미 요청했으면 그대로 */
  requestRealChat(roomId: string, userId: string): Promise<Room>;
  /** partner가 요청을 수락해 같은 방에서 실제 대화를 시작한다. 요청이 없으면 거절 */
  startRealChat(roomId: string, userId: string): Promise<Room>;
  visibleMessages(roomId: string, viewerId: string): Promise<Message[]>;
  /** 토키 응답 생성용: 그 토키 대화의 기록 (thread: 누가 상대 토키와 나눈 대화인지. 안내는 뺀다) */
  personaHistory(roomId: string, thread: TokiThread): Promise<Message[]>;

  /**
   * 차단. 두 사람 사이의 열린 방을 닫고(차단한 사람이 닫은 것으로), 이후 서로 추천에 나오지 않으며 새 방을 열 수 없다.
   * 이미 차단했다면 아무것도 하지 않는다.
   */
  block(blockerId: string, blockedId: string): Promise<void>;
  /** 내가 차단한 사람 목록 (최근 순) */
  listBlocks(blockerId: string): Promise<{ userId: string; createdAt: Date }[]>;
  /**
   * 차단 풀기. 닫힌 방은 다시 열지 않는다. 차단하지 않았다면 아무것도 하지 않는다.
   * 차단했던 사람에게 남긴 스와이프 기록도 지워서, 그 사람이 다시 추천에 나올 수 있게 한다.
   */
  unblock(blockerId: string, blockedId: string): Promise<void>;
  /** 두 사람 중 누구라도 상대를 차단했는지 */
  isBlocked(a: string, b: string): Promise<boolean>;
  /** 위험·욕설 표현 플래그를 기록하고, 그 사람의 토키에 표시한다 (flagCount) */
  addModerationFlag(flag: NewModerationFlag): Promise<void>;
  /** 신고 기록. 계정을 지워도 남는다 */
  addReport(report: NewReport): Promise<void>;

  // ---------------------------------------------------------------- 설문 (불확실성 감소 이론, A/B 실험)
  /**
   * 설문 대상 순번 (0부터, 닫힌 방도 센다). 역할별로 따로 센다:
   * initiator = 이 방이 initiator가 연 몇 번째 매칭인지,
   * partner = 이 방이 partner가 받은 몇 번째 실제 대화 요청인지 (아직 요청이 없으면 null)
   */
  matchIndex(roomId: string, role: SurveyRole): Promise<number | null>;
  /** 실제 대화 메시지 수 (사용자가 보낸 것만). senderId를 주면 그 사람이 보낸 것만 센다 */
  realMessageCount(roomId: string, senderId?: string): Promise<number>;
  /** 이 사람이 이 매칭에서 이미 저장한(답했거나 건너뛴) 단계 */
  listSurveyPhases(userId: string, matchId: string): Promise<SurveyPhase[]>;
  /**
   * 설문 응답 저장. 단계당 한 번만 (이미 있으면 survey_duplicate). 그룹은 저장하지 않는다 (매칭에서 응답자 역할의 그룹을 쓴다).
   * DB 트리거(023)와 같은 규칙: 매칭의 두 사람만(가상 프로필·가상 프로필이 연 매칭 제외),
   * 연 사람은 처음 3번의 매칭·받은 사람은 처음 3번의 받은 요청만, 사전은 연 사람이면 요청 전·받은 사람이면 수락 전,
   * 사후는 내가 보낸 실제 메시지 3개 이상, 후속은 내 그룹이 B인 매칭에서 실제 메시지 10개 이상.
   */
  addSurveyResponse(response: Omit<SurveyResponse, 'createdAt' | 'group'>): Promise<void>;
  /** 관리자 통계: 그 역할의 응답자가 since 이후에 남긴 응답 (null이면 전체). group은 그 매칭에서 응답자의 지금 그룹 */
  listSurveyResponses(since: Date | null, role: SurveyRole): Promise<SurveyResponse[]>;
  /**
   * 관리자 통계: 매칭별 실제 대화 메시지 수와 그 역할의 그룹·토키 대화 횟수 (가상 프로필이 연 매칭은 뺀다).
   * initiator = since 이후 만들어진 매칭. partner = since 이후 요청을 받은 매칭
   * (가상 프로필이 받은 요청과, 받은 사람의 그룹 없이 이미 실제 대화 중인 이전 방은 뺀다)
   */
  listMatchMessageCounts(since: Date | null, role: SurveyRole): Promise<MatchMessageCount[]>;

  close(): Promise<void>;
}

/** 실제 대화 전환 알림 (DB 함수 start_real_chat과 같은 문구) */
export const TRANSITION_TEXT =
  '🔔 지금부터 실제 상대와의 대화예요. 위의 AI 토키 대화는 이제 두 사람 모두 볼 수 있어요.';
