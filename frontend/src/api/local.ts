import { MOCK_PROFILES, getMockProfile } from '../data/mockProfiles';
import { photosFor } from '../data/photos';
import { REPORT_DETAIL_MAX, REPORT_REASONS } from '../data/reportReasons';
import { QUESTIONS } from '../data/questions';
import { addMessages, createRoom, makeMessage, requestRealChat, startRealChat, visibleMessages } from '../lib/chatRoom';
import { uid } from '../lib/id';
import { isSentence } from '../lib/josa';
import { rankProfiles } from '../lib/matching';
import { buildPersona } from '../lib/persona';
import { DEMO_REFINE_QUESTIONS, MAX_REFINE_TURNS, learnFromChat, refineCard } from '../lib/refine';
import { demoIntroSuggestions, introFromCard, introProblem, normalizeIntro } from '../lib/intro';
import { MAX_PERSONA_TURNS, PERSONA_MESSAGE_MAX, replyAsPersona, simulatePartnerReply } from '../lib/personaChat';
import { EMPTY_STATE, clearState, loadState, saveState, type AppState } from '../lib/storage';
import {
  decidePartnerStudyGroup,
  decideStudyGroup,
  dueSurveyPhases,
  isSurveyEligible,
  normalizeAnswers,
  summarizeSurvey,
  type SurveyAnswer,
  type SurveyRange,
  type SurveyRole,
  type SurveyStatus,
  type SurveySummary,
} from '../lib/survey';
import { oppositeGender, type Answer, type ChatMessage, type ChatRoom, type Gender, type MockProfile, type UserProfile } from '../types';
import {
  ApiError,
  type Api,
  type ApiEvent,
  type BlockedProfile,
  type DailyQuota,
  type RecommendationPage,
  type Me,
  type FollowUpPrompt,
  type OnboardingQuestion,
  type OnboardingResult,
  type OnboardingState,
  type Recommendation,
  type RefineState,
  type RoomView,
  type Session,
} from './types';

/** 데모 모드에서는 이 글자 수보다 짧은 답에 꼬리 질문을 한다 (서버는 LLM이 판단) */
const DEMO_FOLLOW_UP_UNDER = 12;

/** 데모 모드의 하루 프로필 제한 (서버 기본값과 같음) */
export const DEMO_DAILY_LIMIT = 10;
/** 한국 시간 기준 날짜 (서버 kstDay와 같음) */
export function kstDay(date = new Date()): string {
  return new Date(date.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
const TEXT_MAX = 200;
/** 토키 첫마디 길이 (서버 OPENER_MAX와 같음) */
export const OPENER_MAX = 80;
/** 첫마디를 아직 쓰지 않았을 때 토키가 건네는 기본 인사 (서버 DEFAULT_OPENER와 같음) */
export const DEFAULT_OPENER = '안녕하세요! 만나서 반가워요 🙂';
/**
 * 데모: 내가 말을 건 방에 처음 띄우는 안내 (서버 TOKI_NOTICE와 같은 문구).
 * 대화 내용은 요청 전까지 상대에게 보이지 않지만, 내가 쓴 말에서 드러난 내 이야기는 내 토키가 배운다는 것도 알린다
 */
const PERSONA_NOTICE =
  "지금은 상대의 AI 토키와 대화 중이에요. AI 토키는 실제 상대와 다를 수 있어요. 이 대화는 '대화하기'로 실제 대화를 요청하기 전까지 상대에게 보이지 않아요. 내가 쓴 말에서 드러난 내 이야기는 내 토키가 배워요.";
/**
 * 실제 대화 요청을 받은 사람에게만 띄우는 안내 (서버 REQUEST_TOKI_NOTICE와 같은 문구):
 * 정하기 전에 요청한 사람의 AI 토키와 대화해 볼 수 있고, 그 대화는 수락하기 전까지 상대에게 보이지 않는다
 */
const REQUEST_TOKI_NOTICE =
  '정하기 전에 요청한 상대의 AI 토키와 이야기해 볼 수 있어요. AI 토키는 실제 상대와 다를 수 있어요. 이 대화는 내가 수락하기 전까지 상대에게 보이지 않아요. 내가 쓴 말에서 드러난 내 이야기는 내 토키가 배워요.';
/** 데모: 실제 상대 응답은 가상 데이터라는 안내 */
const DEMO_REAL_NOTICE = '데모 버전에서는 실제 상대의 응답을 테스트용 가상 데이터로 보여 드려요.';

/** 실제 대화에서 두 사람이 주고받은 메시지 수 (시스템 안내 제외) — 후속 설문 기준 */
function realMessageCount(room: ChatRoom): number {
  return room.messages.filter((m) => m.phase === 'real' && (m.sender === 'me' || m.sender === 'partner')).length;
}

/** 실제 대화에서 내가 보낸 메시지 수 — 사후 설문 기준 (상대 메시지는 세지 않는다) */
function myRealMessageCount(room: ChatRoom): number {
  return room.messages.filter((m) => m.phase === 'real' && m.sender === 'me').length;
}

/**
 * 브라우저 안에서만 동작하는 데모용 데이터 계층.
 * 백엔드와 같은 규칙·오류 코드를 쓰며, 상대는 모두 가상 프로필이다.
 */
export class LocalApi implements Api {
  readonly mode = 'local' as const;
  private state: AppState = loadState();
  private listeners = new Set<(e: ApiEvent) => void>();
  /** 가입 질문을 마치기 전까지는 저장하지 않는다 (원래 흐름과 같음) */
  private draft: Me | null = null;
  private draftPassword: string | null = null;
  /** 온보딩 진행 초안 — 백엔드 Store의 OnboardingDraft와 같은 역할 (메모리 전용) */
  private onboardingAnswers: Answer[] = [];
  /** 데모용 꼬리 질문 상태 (실제 서비스에서는 백엔드 LLM이 정한다) */
  private pendingFollowUp: FollowUpPrompt | null = null;
  private followUpsUsed = 0;

  /** 아직 도착하지 않은 AI 페르소나 답장 (방 id → 지금 바로 도착시키는 함수들, 보낸 순서대로) */
  private pendingPersonaReplies = new Map<string, Array<() => void>>();

  /**
   * delays: 데모 응답 지연(ms). persona = 토키 답장, partner = 실제 상대 답장,
   * accept = 가상 상대가 실제 대화 요청을 읽고 수락하기까지 (없으면 partner의 2배, 0이면 바로)
   */
  constructor(
    private delays: { persona: number; partner: number; accept?: number } = { persona: 900, partner: 1400, accept: 3000 },
  ) {}

  private commit(next: AppState) {
    this.state = next;
    saveState(next);
  }

  private emit(e: ApiEvent) {
    this.listeners.forEach((l) => l(e));
  }

  private later(fn: () => void, ms: number) {
    if (ms <= 0) fn();
    else setTimeout(fn, ms);
  }

  private requireUser() {
    if (!this.state.user) throw new ApiError(401, 'unauthorized', '다시 시작해 주세요.');
    return this.state.user;
  }

  private requireRoom(roomId: string): ChatRoom {
    const room = this.state.rooms.find((r) => r.id === roomId);
    if (!room) throw new ApiError(404, 'not_found', '대화방을 찾을 수 없어요.');
    return room;
  }

  private updateRoom(roomId: string, fn: (r: ChatRoom) => ChatRoom): ChatRoom {
    let updated!: ChatRoom;
    this.commit({
      ...this.state,
      rooms: this.state.rooms.map((r) => (r.id === roomId ? (updated = fn(r)) : r)),
    });
    return updated;
  }

  private view(room: ChatRoom): RoomView {
    const p = getMockProfile(room.partnerId)!;
    const last = [...room.messages].reverse().find((m) => m.sender !== 'system') ?? null;
    return {
      id: room.id,
      partner: { id: p.id, nickname: p.nickname, animal: p.animal, photo: p.photo ?? null, intro: p.intro, isMock: true },
      role: room.role ?? 'initiator',
      mode: room.mode,
      personaTurns: room.personaTurns,
      partnerPersonaTurns: room.partnerPersonaTurns ?? 0,
      maxPersonaTurns: MAX_PERSONA_TURNS,
      createdAt: room.createdAt,
      // 내가 요청하면 가상 프로필이 잠시 뒤 수락해야 실제 대화가 시작된다. 가상 프로필이 보낸 요청은 내가 정한다
      realRequestedAt: room.realRequestedAt ?? room.realStartedAt ?? null,
      realStartedAt: room.realStartedAt ?? null,
      lastMessage: last,
    };
  }

  async restore(): Promise<Session | null> {
    const u = this.state.user;
    return u ? { user: { id: u.id, nickname: u.nickname, animal: u.animal, photo: u.photo ?? null, gender: u.gender ?? null }, hasPersona: true, hasOpener: Boolean(u.opener) } : null;
  }

  async signUp(nickname: string, photo: string, password: string, gender: Gender): Promise<Me> {
    // 백엔드와 같은 규칙: 고른 성별의 사람 캐릭터 사진만
    if (!photosFor(gender).some((p) => p.path === photo)) throw new ApiError(422, 'invalid_photo', '프로필 사진을 골라 주세요.');
    // 설문 실험 그룹은 가입할 때 정하지 않는다: 매칭마다 토키와 대화했는지로 정해진다 (ChatRoom.studyGroup)
    this.draft = { id: this.state.user?.id ?? uid('user'), nickname, animal: null, photo, gender };
    this.draftPassword = password;
    // 가입한 계정을 기기에 남겨 둔다: 가입 뒤 로그인 화면에서 이 닉네임·비밀번호로 들어와 토키를 만든다
    this.commit({ ...this.state, pendingAccount: { id: this.draft.id, nickname, photo, gender, password } });
    return this.draft;
  }

  logout() {
    // 데모: 만들던 토키 초안만 비운다. 저장된 계정(토키를 만든 계정·가입만 한 계정)은 그대로 둔다
    this.draft = null;
    this.draftPassword = null;
    this.onboardingAnswers = [];
    this.pendingFollowUp = null;
    this.followUpsUsed = 0;
  }

  async login(nickname: string, password: string): Promise<Session> {
    const u = this.state.user;
    const pending = this.state.pendingAccount;
    // 가입만 하고 토키를 아직 만들지 않은 계정: 로그인하면 '토키 만들기'부터 시작한다
    if (pending && pending.nickname === nickname && pending.password === password && !(u && u.nickname === nickname && this.state.password === password)) {
      this.logout();
      this.draft = { id: pending.id, nickname: pending.nickname, animal: null, photo: pending.photo, gender: pending.gender };
      this.draftPassword = pending.password;
      return { user: { ...this.draft, photo: pending.photo, gender: pending.gender }, hasPersona: false, hasOpener: false };
    }
    if (!u || u.nickname !== nickname || this.state.password !== password) {
      throw new ApiError(401, 'invalid_credentials', '닉네임 또는 비밀번호가 올바르지 않아요.');
    }
    return { user: { id: u.id, nickname: u.nickname, animal: u.animal, photo: u.photo ?? null, gender: u.gender ?? null }, hasPersona: true, hasOpener: Boolean(u.opener) };
  }

  async getOnboarding(): Promise<OnboardingState> {
    const answered = this.onboardingAnswers.map((a) => a.questionId);
    const nextQuestion = QUESTIONS.find((q) => !answered.includes(q.id));
    if (this.pendingFollowUp) {
      return { draft: { answered, followUpsUsed: this.followUpsUsed }, followUp: this.pendingFollowUp };
    }
    return {
      draft: { answered, followUpsUsed: this.followUpsUsed },
      ...(nextQuestion ? { nextQuestion: nextQuestion satisfies OnboardingQuestion } : {}),
    };
  }

  async answerOnboarding(answer: Answer): Promise<OnboardingResult> {
    const base = this.draft ?? this.state.user;
    if (!base) throw new ApiError(401, 'unauthorized', '다시 시작해 주세요.');
    // 서버와 같은 규칙: 토키는 가입 질문으로 한 번만 만든다 (만든 뒤에 다시 답해 카드를 덮어쓰지 않게)
    if (!this.draft) throw new ApiError(409, 'persona_exists', '이미 토키를 만들었어요.');
    if (answer.text.length > TEXT_MAX) throw new ApiError(422, 'invalid_answer', `답변은 ${TEXT_MAX}자 이내로 적어 주세요.`);
    if (!answer.text.trim()) throw new ApiError(422, 'invalid_answer', '답변을 적어 주세요.');
    if (this.onboardingAnswers.some((a) => a.questionId === answer.questionId)) {
      throw new ApiError(422, 'invalid_answer', '이미 답한 질문이에요.');
    }
    if (this.pendingFollowUp) {
      // 꼬리 질문에 대한 답변 차례
      if (answer.questionId !== this.pendingFollowUp.questionId) {
        throw new ApiError(422, 'invalid_answer', '지금은 꼬리 질문에 답해 주세요.');
      }
      this.onboardingAnswers.push(answer);
      this.pendingFollowUp = null;
      return this.afterOnboardingAnswer(base);
    }
    const next = QUESTIONS.find((q) => !this.onboardingAnswers.some((a) => a.questionId === q.id));
    if (!next) throw new ApiError(409, 'onboarding_done', '온보딩 질문에 모두 답했어요.');
    if (answer.questionId !== next.id) throw new ApiError(422, 'invalid_answer', '질문 순서대로 답해 주세요.');

    this.onboardingAnswers.push(answer);
    // 데모: 답이 짧으면 꼬리 질문을 한다 (서버와 같은 한도: 질문당 1개, 전체 개수 제한 없음)
    if (answer.text.trim().length < DEMO_FOLLOW_UP_UNDER) {
      this.followUpsUsed += 1;
      this.pendingFollowUp = { questionId: `${next.id}_more`, text: '조금만 더 들려줄래요? 예를 들면 어떤 장면이 떠올라요?' };
      return { step: 'followUp', followUp: this.pendingFollowUp };
    }
    return this.afterOnboardingAnswer(base);
  }

  private afterOnboardingAnswer(base: Me): OnboardingResult {
    const after = QUESTIONS.find((q) => !this.onboardingAnswers.some((a) => a.questionId === q.id));
    if (after) return { step: 'question', nextQuestion: after satisfies OnboardingQuestion };

    // 모든 질문 완료: 데모용 빌더로 5섹션 카드 확정 (실제 서비스에서는 백엔드 LLM이 작성)
    const persona = buildPersona(this.onboardingAnswers);
    // 상태 메시지 기본값: 카드로 만든 추천의 첫 문장 (서버는 Claude가 추천한다)
    const intro = demoIntroSuggestions(persona)[0] ?? null;
    const user = { id: base.id, nickname: base.nickname, animal: base.animal, photo: base.photo ?? null, gender: base.gender ?? null, persona, intro, createdAt: Date.now() };
    // 새로 가입했다면 이전 기록은 비우고 시작한다
    const isNew = this.draft && this.draft.id !== this.state.user?.id;
    // (토키를 다 만들었으니 '가입만 한 계정' 기록은 지운다)
    this.commit(isNew ? { ...EMPTY_STATE, user, password: this.draftPassword } : { ...this.state, user, refinements: [], pendingAccount: null });
    this.draft = null;
    this.draftPassword = null;
    this.onboardingAnswers = [];
    this.pendingFollowUp = null;
    this.followUpsUsed = 0;
    return { step: 'done' };
  }

  private refineState(): RefineState {
    const list = this.state.refinements;
    const pending = list.find((r) => r.answer === null);
    return {
      turns: list.filter((r) => r.answer !== null).length,
      maxTurns: MAX_REFINE_TURNS,
      question: pending ? { text: pending.question } : null,
    };
  }

  async getRefine(): Promise<RefineState> {
    this.requireUser();
    return this.refineState();
  }

  async nextRefineQuestion(): Promise<RefineState> {
    this.requireUser();
    const list = this.state.refinements;
    if (list.some((r) => r.answer === null)) return this.refineState();
    if (list.length >= MAX_REFINE_TURNS) {
      throw new ApiError(409, 'refine_limit', `추가 대화는 ${MAX_REFINE_TURNS}번까지 할 수 있어요.`);
    }
    const next = DEMO_REFINE_QUESTIONS[list.length];
    this.commit({
      ...this.state,
      refinements: [...list, { turn: list.length + 1, section: next.section, question: next.text, answer: null }],
    });
    return this.refineState();
  }

  async answerRefine(text: string): Promise<RefineState> {
    const user = this.requireUser();
    const pending = this.state.refinements.find((r) => r.answer === null);
    if (!pending) throw new ApiError(409, 'refine_no_question', '먼저 질문을 받아 주세요.');
    if (text.length > TEXT_MAX) throw new ApiError(422, 'invalid_answer', `답변은 ${TEXT_MAX}자 이내로 적어 주세요.`);
    if (!text.trim()) throw new ApiError(422, 'invalid_answer', '답변을 적어 주세요.');
    // 답변에서 찾은 내용만 카드에 덧붙인다. 기존 내용은 그대로 둔다
    this.commit({
      ...this.state,
      user: { ...user, persona: refineCard(user.persona, pending.section, text) },
      refinements: this.state.refinements.map((r) => (r === pending ? { ...r, answer: text.trim() } : r)),
    });
    return this.refineState();
  }

  private dailyQuota(): DailyQuota {
    const today = kstDay();
    const used = this.state.dailySwipes.day === today ? this.state.dailySwipes.count : 0;
    return { limit: DEMO_DAILY_LIMIT, used, remaining: Math.max(0, DEMO_DAILY_LIMIT - used) };
  }

  async recommendations(): Promise<RecommendationPage> {
    const daily = this.dailyQuota();
    return { items: (await this.rankedProfiles()).slice(0, daily.remaining), daily };
  }

  async setOpener(text: string): Promise<void> {
    const user = this.requireUser();
    const opener = text.trim();
    if (!opener || opener.length > OPENER_MAX) {
      throw new ApiError(422, 'invalid_opener', `첫마디는 1~${OPENER_MAX}자로 적어 주세요.`);
    }
    this.commit({ ...this.state, user: { ...user, opener } });
    this.seedDemoRequest();
  }

  async getIntro(): Promise<{ intro: string; saved: boolean }> {
    const user = this.requireUser();
    return { intro: user.intro || introFromCard(user.persona), saved: Boolean(user.intro) };
  }

  /** 데모: 카드 내용으로 만든 예시 문장을 추천한다 (실제 서비스는 백엔드 Claude) */
  async suggestIntros(): Promise<string[]> {
    return demoIntroSuggestions(this.requireUser().persona);
  }

  async setIntro(text: string): Promise<string> {
    const user = this.requireUser();
    // 서버와 같은 규칙: 한 줄로 정리, 1~INTRO_MAX자, 단정 표현 금지
    const problem = introProblem(text);
    if (problem) throw new ApiError(422, 'invalid_intro', problem);
    const intro = normalizeIntro(text);
    this.commit({ ...this.state, user: { ...user, intro } });
    return intro;
  }

  /**
   * 데모: 가상 프로필 한 명이 내 AI 토키와 미리 대화한 뒤 실제 대화를 요청해 온 방을 한 번 만든다.
   * (서버에서는 다른 사용자가 '대화하기'를 누르면 생기는 방. 대화를 보고 밀어서 수락·거절한다)
   * 요청과 함께 그 사람의 AI 토키가 첫마디로 말을 건다: 정하기 전에 그 토키와 대화해 볼 수 있다 (send)
   */
  private seedDemoRequest() {
    const user = this.state.user;
    if (!user || this.state.demoRequestSeeded) return;
    const wanted = oppositeGender(user.gender);
    const taken = new Set([...this.state.rooms.map((r) => r.partnerId), ...this.state.blocked]);
    // 추천 맨 앞 사람들은 남겨 두도록 뒤에서부터 고른다
    const from = [...MOCK_PROFILES].reverse().find((p) => (!wanted || p.gender === wanted) && !taken.has(p.id));
    if (!from) return;
    const now = Date.now();
    const mine = asProfile(user);
    const lines = [
      // 가상 프로필의 취미가 문장이면 그대로 말하고, 라벨이면 문장으로 만든다
      isSentence(from.persona.hobbies[0])
        ? `프로필 보고 궁금해서 말 걸어요! ${from.persona.hobbies[0]} 주말엔 보통 뭐 하세요?`
        : `프로필 보고 궁금해서 말 걸어요! 저는 ${from.persona.hobbies[0]} 좋아하는데, 주말엔 보통 뭐 하세요?`,
      '오, 저랑 통하는 데가 있네요 ㅎㅎ 직접 이야기해 보고 싶어요!',
    ];
    const messages: ChatMessage[] = [makeMessage('persona', user.opener || DEFAULT_OPENER, 'persona', { personaOf: 'me', createdAt: now - 5000 })];
    lines.forEach((line, turn) => {
      messages.push(makeMessage('partner', line, 'persona', { createdAt: now - 4000 + turn * 2000 }));
      messages.push(makeMessage('persona', replyAsPersona(mine, line, turn).text, 'persona', { personaOf: 'me', createdAt: now - 3000 + turn * 2000 }));
    });
    // 요청과 함께: 나에게만 띄우는 안내와, 요청한 사람의 토키가 건네는 첫마디 (모의 대화 횟수에 들어가지 않는다)
    messages.push(
      makeMessage('system', REQUEST_TOKI_NOTICE, 'persona', { kind: 'notice', ownerOnly: true, createdAt: now }),
      makeMessage('persona', from.opener || DEFAULT_OPENER, 'persona', { personaOf: 'partner', createdAt: now }),
    );
    const room: ChatRoom = {
      ...createRoom(from.id, now),
      role: 'partner',
      personaTurns: lines.length,
      partnerPersonaTurns: 0,
      realRequestedAt: now,
      // 설문: 내가 받은 첫 번째 요청 (내가 연 매칭과 따로 센다). 내 그룹은 아직 미정
      matchIndex: 0,
      partnerStudyGroup: null,
      messages,
    };
    this.commit({ ...this.state, rooms: [...this.state.rooms, room], demoRequestSeeded: true });
    this.emit({ type: 'room', roomId: room.id });
  }

  private async rankedProfiles(): Promise<Recommendation[]> {
    const user = this.requireUser();
    const exclude = [
      ...this.state.swiped.map((s) => s.profileId),
      ...this.state.rooms.map((r) => r.partnerId),
      ...this.state.blocked,
    ];
    // 남성에게는 여성, 여성에게는 남성만 추천한다 (성별 정보가 없는 이전 데모 데이터는 거르지 않음)
    const wanted = oppositeGender(user.gender);
    const candidates = wanted ? MOCK_PROFILES.filter((p) => p.gender === wanted) : MOCK_PROFILES;
    return rankProfiles(user.persona, candidates, exclude).map((m) => {
      const p = getMockProfile(m.profileId)!;
      return {
        profile: { id: p.id, nickname: p.nickname, animal: p.animal, photo: p.photo ?? null, intro: p.intro, isMock: true },
        score: m.score,
      };
    });
  }

  async swipe(targetId: string, liked: boolean): Promise<RoomView | null> {
    this.requireUser();
    if (!getMockProfile(targetId)) throw new ApiError(404, 'not_found', '프로필을 찾을 수 없어요.');
    if (this.state.blocked.includes(targetId)) throw new ApiError(404, 'not_found', '프로필을 찾을 수 없어요.');
    // 서버와 같은 규칙: 이미 넘긴 사람을 다시 넘겨도 하루 횟수를 또 쓰지 않고, 닫힌 방을 다시 열지 않는다
    const prior = this.state.swiped.find((s) => s.profileId === targetId)?.liked ?? null;
    const existing = this.state.rooms.find((r) => r.partnerId === targetId);
    if (prior === true) {
      if (existing) return this.view(existing);
      throw new ApiError(409, 'already_swiped', '이미 대화를 나눴던 프로필이에요.');
    }
    if (prior === null) {
      const daily = this.dailyQuota();
      if (daily.remaining <= 0) {
        throw new ApiError(429, 'daily_limit', '오늘 볼 수 있는 프로필을 모두 봤어요. 내일 새 프로필을 보여 드릴게요.', daily);
      }
      this.commit({ ...this.state, dailySwipes: { day: kstDay(), count: daily.used + 1 } });
    }
    const swiped = [...this.state.swiped.filter((s) => s.profileId !== targetId), { profileId: targetId, liked }];
    if (!liked) {
      this.commit({ ...this.state, swiped });
      return null;
    }
    const target = getMockProfile(targetId)!;
    if (existing) {
      this.commit({ ...this.state, swiped });
      return this.view(existing);
    }
    // 설문: 내가 연 몇 번째 매칭인지 기록한다 (처음 3번만 설문)
    // 설문 실험 그룹은 아직 미정: 토키에게 말을 걸면 B, 대화 없이 '대화하기'를 누르면 A (서버 Room.studyGroup과 같다)
    const opened: ChatRoom = { ...createRoom(targetId), matchIndex: this.state.matchesOpened, studyGroup: null };
    // 누구나 같은 방으로 시작한다: 안내를 띄우고, 상대의 AI 토키가 상대가 써 둔 첫마디로 먼저 말을 건다 (횟수에 들어가지 않는다)
    const room = addMessages(
      opened,
      makeMessage('system', PERSONA_NOTICE, 'persona', { kind: 'notice', ownerOnly: true }),
      makeMessage('persona', target.opener || DEFAULT_OPENER, 'persona', { personaOf: 'partner' }),
    );
    this.commit({ ...this.state, swiped, rooms: [...this.state.rooms, room], matchesOpened: this.state.matchesOpened + 1 });
    return this.view(room);
  }

  async resetPassed() {
    this.commit({ ...this.state, swiped: this.state.swiped.filter((s) => s.liked) });
  }

  async listRooms() {
    return this.state.rooms.map((r) => this.view(r));
  }

  async getRoom(roomId: string) {
    const room = this.requireRoom(roomId);
    return { room: this.view(room), messages: visibleMessages(room, 'me') };
  }

  async send(roomId: string, text: string, phase?: 'persona' | 'real') {
    const room = this.requireRoom(roomId);
    const profile = getMockProfile(room.partnerId)!;
    const body = text.trim();
    if (!body) throw new ApiError(422, 'invalid_message', '메시지를 입력해 주세요.');
    // 서버와 같은 규칙: 쓰는 사이 실제 대화로 바뀌었으면 보내지 않는다 (토키에게 쓴 글이 실제 상대에게 가지 않게)
    if (phase && phase !== room.mode) {
      throw new ApiError(409, 'phase_changed', '상대가 수락해서 이제 실제 대화예요. 보낼 글을 다시 확인해 주세요.');
    }

    if (room.mode === 'persona') {
      // 서버와 같은 규칙: 토키 대화는 둘이다. 내가 말을 건 방에서는 상대의 토키와,
      // 요청을 받은 방(데모: 가상 프로필이 요청해 온 방)에서는 정하기 전에 요청한 사람의 토키와 대화한다. 횟수는 따로 센다
      const asPartner = room.role === 'partner';
      const turn = asPartner ? (room.partnerPersonaTurns ?? 0) : room.personaTurns;
      // 서버와 같은 규칙: 상대 토키에게는 한 번에 PERSONA_MESSAGE_MAX자까지
      if (body.length > PERSONA_MESSAGE_MAX) {
        throw new ApiError(422, 'invalid_message', `AI 토키에게는 한 번에 ${PERSONA_MESSAGE_MAX}자까지 보낼 수 있어요.`);
      }
      if (turn >= MAX_PERSONA_TURNS) {
        throw new ApiError(
          409,
          'persona_turn_limit',
          asPartner
            ? `모의 대화 ${MAX_PERSONA_TURNS}회를 모두 사용했어요. 수락하면 실제 상대와 이어갈 수 있어요.`
            : `모의 대화 ${MAX_PERSONA_TURNS}회를 모두 사용했어요. '대화하기'로 실제 상대와 이어가 보세요.`,
        );
      }
      const created: ChatMessage[] = [makeMessage('me', body, 'persona')];
      const updated = this.updateRoom(room.id, (r) =>
        asPartner
          ? // 요청한 사람의 토키에게 말을 걸면 받은 사람(나)의 그룹은 B. 요청한 사람의 그룹과는 따로다
            withPartnerStudyGroup({ ...addMessages(r, ...created), partnerPersonaTurns: (r.partnerPersonaTurns ?? 0) + 1 }, false)
          : // 토키에게 먼저 말을 걸면 이 매칭은 B (이미 A로 정해졌으면 그대로)
            withStudyGroup({ ...addMessages(r, ...created), personaTurns: r.personaTurns + 1 }),
      );
      // 토키 대화에서 배우기: 내가 쓴 메시지에서 드러난 내 이야기를 내 토키 카드에 덧붙인다 (보여 주지 않는다)
      const me = this.state.user;
      if (me) this.commit({ ...this.state, user: { ...me, persona: learnFromChat(me.persona, body) } });

      const replyText = replyAsPersona(profile, body, turn).text;
      const deliver = () => {
        // 이미 도착시킨 답장이면 건너뛴다 ('대화하기'·수락이 먼저 도착시킨 경우)
        const waiting = this.pendingPersonaReplies.get(room.id) ?? [];
        if (!waiting.includes(deliver)) return;
        this.pendingPersonaReplies.set(room.id, waiting.filter((d) => d !== deliver));
        const reply = makeMessage('persona', replyText, 'persona', { personaOf: 'partner' });
        const extra =
          turn + 1 >= MAX_PERSONA_TURNS
            ? [
                makeMessage(
                  'system',
                  asPartner
                    ? `모의 대화 ${MAX_PERSONA_TURNS}회를 모두 사용했어요. 수락하면 실제 상대와 이어가고, 거절하면 이 방은 닫혀요.`
                    : `모의 대화 ${MAX_PERSONA_TURNS}회를 모두 사용했어요. '대화하기'로 실제 상대와 이어가거나, 방을 나가 다음 프로필을 볼 수 있어요.`,
                  'persona',
                  { kind: 'notice', ownerOnly: true },
                ),
              ]
            : [];
        if (!this.state.rooms.some((r) => r.id === room.id)) return;
        this.updateRoom(room.id, (r) => addMessages(r, reply, ...extra));
        for (const m of [reply, ...extra]) this.emit({ type: 'message', roomId: room.id, message: m });
      };
      this.pendingPersonaReplies.set(room.id, [...(this.pendingPersonaReplies.get(room.id) ?? []), deliver]);
      this.later(deliver, this.delays.persona);
      return { room: this.view(updated), messages: created };
    }

    const created = [makeMessage('me', body, 'real')];
    const updated = this.updateRoom(room.id, (r) => addMessages(r, ...created));
    this.simulatePartner(room.id, body);
    return { room: this.view(updated), messages: created };
  }

  async switchToReal(roomId: string) {
    const room = this.requireRoom(roomId);
    if (room.mode === 'real') return { room: this.view(room), messages: visibleMessages(room, 'me') };
    if (room.role === 'partner') throw new ApiError(403, 'not_initiator', '실제 대화 요청은 상대에게 관심을 보낸 사람만 할 수 있어요.');
    // 요청만 남긴다. 상대(가상 프로필)가 수락해야 실제 대화가 시작된다 (서버와 같은 동의 절차)
    const first = !room.realRequestedAt;
    // 토키와 한 번도 대화하지 않고 요청하면 이 매칭은 A (이미 B로 정해졌으면 그대로)
    const updated = this.updateRoom(roomId, (r) => withStudyGroup(requestRealChat(r)));
    if (first) this.emit({ type: 'room', roomId });
    this.later(() => this.mockAccept(roomId), this.delays.accept ?? this.delays.partner * 2);
    // 대기 시간이 0이면 위에서 이미 수락됐으므로, 최신 상태를 다시 읽어 돌려준다
    const latest = this.state.rooms.find((r) => r.id === roomId) ?? updated;
    return { room: this.view(latest), messages: visibleMessages(latest, 'me') };
  }

  /**
   * 데모: 가상 프로필이 실제 대화 요청에 동의(수락)한다.
   * 방이 아직 있고, 토키 대화 중 + 요청 상태일 때만. 그사이 나가거나 차단했으면 아무것도 하지 않는다.
   */
  private mockAccept(roomId: string) {
    const room = this.state.rooms.find((r) => r.id === roomId);
    if (!room || room.mode === 'real' || !room.realRequestedAt) return;
    // AI 토키의 답장을 기다리는 중이면 그 답장을 먼저 도착시킨다 (전환 알림 뒤로 밀리거나 빠지지 않게)
    for (const deliver of this.pendingPersonaReplies.get(roomId) ?? []) deliver();
    this.updateRoom(roomId, (r) =>
      addMessages(
        startRealChat(r),
        makeMessage('system', DEMO_REAL_NOTICE, 'real', { kind: 'notice', ownerOnly: true }),
      ),
    );
    this.emit({ type: 'room', roomId });
    this.simulatePartner(roomId, '');
  }

  /** 데모: 가상 프로필이 보낸 요청을 수락한다. 같은 방에서 실제 대화가 시작된다 */
  async acceptReal(roomId: string): Promise<{ room: RoomView; messages: ChatMessage[] }> {
    const room = this.requireRoom(roomId);
    if (room.mode === 'real') return { room: this.view(room), messages: visibleMessages(room, 'me') };
    if (room.role !== 'partner') throw new ApiError(403, 'not_partner', '요청을 받은 사람만 수락할 수 있어요.');
    // 요청한 사람의 AI 토키가 답하는 중이면 그 답장을 먼저 도착시킨다 (전환 알림 뒤로 밀리거나 빠지지 않게)
    for (const deliver of this.pendingPersonaReplies.get(roomId) ?? []) deliver();
    const updated = this.updateRoom(roomId, (r) =>
      addMessages(
        // 토키와 대화하지 않고 수락했으면 받은 사람(나)의 그룹은 A (이미 B면 그대로)
        withPartnerStudyGroup(startRealChat(r), true),
        makeMessage('system', DEMO_REAL_NOTICE, 'real', { kind: 'notice', ownerOnly: true }),
      ),
    );
    this.emit({ type: 'room', roomId });
    this.simulatePartner(roomId, '');
    return { room: this.view(updated), messages: visibleMessages(updated, 'me') };
  }

  /** 데모: 가상 프로필이 보낸 요청을 거절한다. 방이 닫힌다 */
  async declineReal(roomId: string): Promise<void> {
    const room = this.requireRoom(roomId);
    if (room.role !== 'partner') throw new ApiError(403, 'not_partner', '요청을 받은 사람만 거절할 수 있어요.');
    if (room.mode === 'real') throw new ApiError(409, 'real_started', '이미 실제 대화가 시작됐어요. 방 나가기를 이용해 주세요.');
    // 거절한 요청도 받은 요청으로 남긴다 (관리자 통계의 매칭 수, 서버에서는 닫힌 방으로 남는다)
    this.commit({ ...this.state, ...this.removeRooms((r) => r.id === roomId) });
  }

  private simulatePartner(roomId: string, text: string) {
    const profile = getMockProfile(this.requireRoom(roomId).partnerId)!;
    this.later(() => {
      const room = this.state.rooms.find((r) => r.id === roomId);
      if (!room) return;
      // 몇 번째 말인지는 보내는 순간에 센다. 미리 세어 두면, 첫 인사가 나가기 전에 온 메시지에도 첫 인사를 또 한다.
      // 실제 대화에서 상대가 보낸 말만 센다 (요청받은 방의 토키 대화는 빼고)
      const count = room.messages.filter((m) => m.sender === 'partner' && m.phase === 'real').length;
      const line =
        room.role === 'partner' && count === 0
          ? '수락해 주셔서 고마워요! 토키랑 이야기해 보니 실제로도 궁금했어요 🙂'
          : // 토키와 한 번도 대화하지 않고 바로 요청한 방(A)이면 토키 이야기를 꺼내지 않는다 (서버와 같다)
            simulatePartnerReply(profile, text, room.role === 'partner' ? Math.max(1, count) : count, room.role !== 'partner' && room.personaTurns === 0);
      const m = makeMessage('partner', line, 'real');
      this.updateRoom(roomId, (r) => addMessages(r, m));
      this.emit({ type: 'message', roomId, message: m });
    }, this.delays.partner);
  }

  /**
   * 방을 목록에서 지운다. 설문 관리자 화면이 나간 방의 실제 대화 메시지 수와 그룹도 셀 수 있도록,
   * 내가 연 방은 matchLog에 남겨 둔다 (서버의 match_message_counts와 같은 역할).
   */
  private removeRooms(remove: (r: ChatRoom) => boolean): Pick<AppState, 'rooms' | 'matchLog'> {
    const logged = matchLogOf(this.state.rooms.filter(remove));
    return { rooms: this.state.rooms.filter((r) => !remove(r)), matchLog: [...this.state.matchLog, ...logged] };
  }

  async leave(roomId: string) {
    this.requireRoom(roomId);
    this.commit({ ...this.state, ...this.removeRooms((r) => r.id === roomId) });
  }

  async block(targetId: string) {
    this.requireUser();
    if (!getMockProfile(targetId)) throw new ApiError(404, 'not_found', '상대를 찾을 수 없어요.');
    this.commit({
      ...this.state,
      blocked: this.state.blocked.includes(targetId) ? this.state.blocked : [...this.state.blocked, targetId],
      ...this.removeRooms((r) => r.partnerId === targetId),
    });
  }

  async report(input: { targetId: string; roomId?: string; reason: string; detail?: string }) {
    this.requireUser();
    if (!REPORT_REASONS.some((r) => r.id === input.reason)) throw new ApiError(422, 'invalid_reason', '신고 사유를 골라 주세요.');
    const detail = (input.detail ?? '').trim();
    if (detail.length > REPORT_DETAIL_MAX) {
      throw new ApiError(422, 'invalid_detail', `내용은 ${REPORT_DETAIL_MAX}자 이내로 적어 주세요.`);
    }
    if (!getMockProfile(input.targetId)) throw new ApiError(404, 'not_found', '상대를 찾을 수 없어요.');
    const report = { targetId: input.targetId, roomId: input.roomId ?? null, reason: input.reason, detail, createdAt: Date.now() };
    this.commit({ ...this.state, reports: [...this.state.reports, report] });
    await this.block(input.targetId);
  }

  async listBlocks(): Promise<BlockedProfile[]> {
    this.requireUser();
    return [...this.state.blocked]
      .reverse()
      .map((id) => getMockProfile(id))
      .filter((p) => p !== undefined)
      .map((p) => ({
        profile: { id: p.id, nickname: p.nickname, animal: p.animal, photo: p.photo ?? null, intro: p.intro, isMock: true },
        blockedAt: 0,
      }));
  }

  async unblock(targetId: string) {
    this.requireUser();
    if (!this.state.blocked.includes(targetId)) return;
    // 서버와 같은 규칙: 차단을 풀면 그 사람에 대한 내 넘김 기록도 지워, 추천에 다시 나올 수 있다
    this.commit({
      ...this.state,
      blocked: this.state.blocked.filter((id) => id !== targetId),
      swiped: this.state.swiped.filter((s) => s.profileId !== targetId),
    });
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    this.requireUser();
    if (this.state.password !== currentPassword) throw new ApiError(403, 'wrong_password', '지금 비밀번호가 맞지 않아요.');
    if (!/^\d{6,64}$/.test(newPassword)) throw new ApiError(422, 'invalid_password', '비밀번호는 숫자로만 6자리 이상 정해 주세요.');
    if (newPassword === currentPassword) throw new ApiError(422, 'same_password', '지금과 다른 비밀번호로 정해 주세요.');
    this.commit({ ...this.state, password: newPassword });
  }

  async deleteAll() {
    clearState();
    this.state = EMPTY_STATE;
    this.draft = null;
    this.draftPassword = null;
    this.onboardingAnswers = [];
    this.pendingFollowUp = null;
    this.followUpsUsed = 0;
  }

  subscribe(listener: (e: ApiEvent) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  // ---------------------------------------------------------------- 설문 (서버와 같은 규칙)
  async getSurvey(roomId: string): Promise<SurveyStatus> {
    this.requireUser();
    const room = this.requireRoom(roomId);
    const role = roleOf(room);
    // 설문을 만들기 전에 연 방(matchIndex 없음)은 대상이 아니다.
    // 받은 요청은 데모에서 한 번만 만들어 보이므로 늘 첫 번째(0)다
    const matchIndex = room.matchIndex ?? (role === 'partner' ? 0 : null);
    const recorded = this.state.surveys.filter((r) => r.matchId === room.id).map((r) => r.phase);
    const count = realMessageCount(room);
    const mine = myRealMessageCount(room);
    const group = groupOf(room);
    // 데모의 상대는 모두 가상 프로필이고 나는 실제 사용자다. 서버는 가상 프로필이 연 매칭을 실험에서 빼지만,
    // 데모에서는 받은 사람의 설문을 보여 줄 방이 가상 프로필이 요청해 온 방뿐이라 그 방에서도 띄운다
    const eligible = isSurveyEligible({ isMock: false, initiatorIsMock: false, matchIndex });
    return {
      role,
      group,
      eligible,
      due: dueSurveyPhases({ eligible, recorded, role, room: { mode: room.mode, group, requested: !!room.realRequestedAt }, realMessageCount: count, myRealMessageCount: mine }),
      realMessageCount: count,
      myRealMessageCount: mine,
    };
  }

  async submitSurvey(roomId: string, answer: SurveyAnswer): Promise<SurveyStatus> {
    const user = this.requireUser();
    const status = await this.getSurvey(roomId);
    if (!status.due.includes(answer.phase)) throw new ApiError(409, 'survey_not_due', '지금은 이 설문에 답할 수 없어요.');
    const scores = normalizeAnswers(answer);
    if (!scores) throw new ApiError(422, 'invalid_survey', '모든 문항에 1~5 중 하나를 골라 주세요.');
    // 그룹은 응답에 저장하지 않는다 (사전 설문은 그룹이 정해지기 전에 받을 수 있다). 집계할 때 매칭에서 가져온다
    const row = { userId: user.id, matchId: roomId, group: null, phase: answer.phase, ...scores, skipped: answer.skipped, createdAt: Date.now() };
    this.commit({ ...this.state, surveys: [...this.state.surveys, row] });
    return this.getSurvey(roomId);
  }

  /**
   * 데모: 이 기기에 남은 내 응답만 집계한다 (관리자 화면의 '예시 데이터'는 화면에서 따로 만든다).
   * 서버처럼 역할별로 따로: 내가 연 매칭에서 답한 것 / 요청을 받은 방에서 답한 것
   */
  async surveySummary(range: SurveyRange, _adminPassword?: string, role: SurveyRole = 'initiator'): Promise<SurveySummary> {
    const matches = [...this.state.matchLog, ...matchLogOf(this.state.rooms)].filter((m) => (m.role ?? 'initiator') === role);
    // 응답의 그룹은 그 매칭의 지금 그룹으로 채운다 (서버의 chat_rooms 조인과 같다). 데모의 방은 내 역할이 하나다
    const groupByMatch = new Map(matches.map((m) => [m.matchId, m.group]));
    const rows = this.state.surveys.filter((r) => groupByMatch.has(r.matchId)).map((r) => ({ ...r, group: groupByMatch.get(r.matchId) ?? null }));
    return summarizeSurvey(range, rows, matches);
  }
}

const roleOf = (room: ChatRoom): SurveyRole => room.role ?? 'initiator';

/**
 * 이 매칭에서 내 설문 실험 그룹. 그룹을 기록하기 전에 만든 예전 데모 방은 지금까지의 행동으로 정한다
 * (DB 마이그레이션 020의 기존 방 채우기와 같다). 요청을 받은 방은 받은 사람의 그룹(partnerStudyGroup)이고,
 * 수락할 때 정해지는 A는 지난 행동으로 채우지 않는다 (서버와 같다: 예전에 수락한 방은 미정으로 남는다)
 */
function groupOf(room: ChatRoom): 'A' | 'B' | null {
  if (roleOf(room) === 'partner') {
    return decidePartnerStudyGroup({ partnerStudyGroup: room.partnerStudyGroup ?? null, partnerPersonaTurns: room.partnerPersonaTurns ?? 0 }, false);
  }
  return room.studyGroup ?? decideStudyGroup({ studyGroup: null, personaTurns: room.personaTurns, realRequestedAt: room.realRequestedAt ?? null });
}

/** 행동이 일어난 뒤(토키에게 말을 걸거나 실제 대화를 요청한 뒤) 그룹을 정해 둔다. 한 번 정해지면 그대로 */
function withStudyGroup(room: ChatRoom): ChatRoom {
  return { ...room, studyGroup: groupOf(room) };
}

/**
 * 요청을 받은 방에서 내 그룹을 정해 둔다: 요청한 사람의 토키에게 말을 걸면 B, 토키 대화 없이 수락하면(accepting) A.
 * 한 번 정해지면 그대로
 */
function withPartnerStudyGroup(room: ChatRoom, accepting: boolean): ChatRoom {
  const current = { partnerStudyGroup: room.partnerStudyGroup ?? null, partnerPersonaTurns: room.partnerPersonaTurns ?? 0 };
  return { ...room, partnerStudyGroup: decidePartnerStudyGroup(current, accepting) };
}

/**
 * 관리자 통계용 매치 기록 (서버의 match_message_counts와 같은 역할).
 * 내가 연 방은 설문을 만든 뒤의 방만. 요청을 받은 방은 받은 사람 기준으로 남긴다
 * (내 그룹·내가 토키와 대화한 횟수·요청을 받은 때. 그룹 없이 이미 실제 대화 중인 예전 방은 뺀다)
 */
function matchLogOf(rooms: readonly ChatRoom[]): AppState['matchLog'] {
  const log: AppState['matchLog'] = [];
  for (const r of rooms) {
    const role = roleOf(r);
    const group = groupOf(r);
    const base = { matchId: r.id, role, group, realStarted: r.mode === 'real', realMessageCount: realMessageCount(r) };
    if (role === 'initiator') {
      if (r.matchIndex !== undefined) log.push({ ...base, personaTurns: r.personaTurns, createdAt: r.createdAt });
    } else if (r.realRequestedAt && !(r.mode === 'real' && group === null)) {
      log.push({ ...base, personaTurns: r.partnerPersonaTurns ?? 0, createdAt: r.realRequestedAt });
    }
  }
  return log;
}

/** 내 카드로 답하는 데모 토키 (가상 프로필과 같은 규칙 기반 응답을 쓴다) */
function asProfile(user: UserProfile): MockProfile {
  // 상태 메시지가 있으면 그대로, 없으면 취미로 만든 문장 (서버 profileOf와 같음)
  const intro = user.intro || introFromCard(user.persona);
  return { id: user.id, nickname: user.nickname, animal: user.animal, gender: user.gender ?? null, photo: user.photo ?? null, intro, opener: user.opener || DEFAULT_OPENER, persona: user.persona };
}
