import { MOCK_PROFILES, getMockProfile } from '../data/mockProfiles';
import { REPORT_DETAIL_MAX, REPORT_REASONS } from '../data/reportReasons';
import { icebreakers } from '../lib/icebreakers';
import { QUESTIONS } from '../data/questions';
import { addMessages, createRoom, makeMessage, startRealChat, visibleMessages } from '../lib/chatRoom';
import { uid } from '../lib/id';
import { josa } from '../lib/josa';
import { rankProfiles } from '../lib/matching';
import { buildPersona } from '../lib/persona';
import { DEMO_REFINE_QUESTIONS, MAX_REFINE_TURNS, refineCard } from '../lib/refine';
import { MAX_PERSONA_TURNS, replyAsPersona, simulatePartnerReply } from '../lib/personaChat';
import { CRISIS_NOTICE, ROLE_NOTICE, detectPersonalInfo, isCounselingQuestion, isCrisisSignal } from '../lib/safety';
import { EMPTY_STATE, clearState, loadState, saveState, type AppState } from '../lib/storage';
import { oppositeGender, type AnimalId, type Answer, type ChatMessage, type ChatRoom, type Gender } from '../types';
import {
  ApiError,
  type Api,
  type ApiEvent,
  type BlockedProfile,
  type DailyQuota,
  type RecommendationPage,
  type Me,
  type OnboardingQuestion,
  type OnboardingResult,
  type OnboardingState,
  type Recommendation,
  type RefineState,
  type RoomView,
  type Session,
} from './types';

/** 데모 모드의 하루 프로필 제한 (서버 기본값과 같음) */
export const DEMO_DAILY_LIMIT = 10;
/** 한국 시간 기준 날짜 (서버 kstDay와 같음) */
export function kstDay(date = new Date()): string {
  return new Date(date.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
const TEXT_MAX = 200;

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

  constructor(private delays = { persona: 900, partner: 1400 }) {}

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
      partner: { id: p.id, nickname: p.nickname, animal: p.animal, intro: p.intro, isMock: true },
      role: 'initiator',
      mode: room.mode,
      personaTurns: room.personaTurns,
      maxPersonaTurns: MAX_PERSONA_TURNS,
      createdAt: room.createdAt,
      // 데모 상대는 모두 가상 프로필이라 요청하면 바로 수락한다
      realRequestedAt: room.realStartedAt ?? null,
      realStartedAt: room.realStartedAt ?? null,
      lastMessage: last,
    };
  }

  async restore(): Promise<Session | null> {
    const u = this.state.user;
    return u ? { user: { id: u.id, nickname: u.nickname, animal: u.animal, gender: u.gender ?? null }, hasPersona: true } : null;
  }

  async signUp(nickname: string, animal: AnimalId, password: string, gender: Gender): Promise<Me> {
    this.draft = { id: this.state.user?.id ?? uid('user'), nickname, animal, gender };
    this.draftPassword = password;
    return this.draft;
  }

  async login(nickname: string, password: string): Promise<Session> {
    const u = this.state.user;
    if (!u || u.nickname !== nickname || this.state.password !== password) {
      throw new ApiError(401, 'invalid_credentials', '닉네임 또는 비밀번호가 올바르지 않아요.');
    }
    return { user: { id: u.id, nickname: u.nickname, animal: u.animal, gender: u.gender ?? null }, hasPersona: true };
  }

  async getOnboarding(): Promise<OnboardingState> {
    const answered = this.onboardingAnswers.map((a) => a.questionId);
    const nextQuestion = QUESTIONS.find((q) => !answered.includes(q.id));
    return {
      draft: { answered, followUpsUsed: 0 },
      ...(nextQuestion ? { nextQuestion: nextQuestion satisfies OnboardingQuestion } : {}),
    };
  }

  async answerOnboarding(answer: Answer): Promise<OnboardingResult> {
    const base = this.draft ?? this.state.user;
    if (!base) throw new ApiError(401, 'unauthorized', '다시 시작해 주세요.');
    if (answer.text.length > TEXT_MAX) throw new ApiError(422, 'invalid_answer', `답변은 ${TEXT_MAX}자 이내로 적어 주세요.`);
    if (!answer.text.trim()) throw new ApiError(422, 'invalid_answer', '답변을 적어 주세요.');
    if (this.onboardingAnswers.some((a) => a.questionId === answer.questionId)) {
      throw new ApiError(422, 'invalid_answer', '이미 답한 질문이에요.');
    }
    const next = QUESTIONS.find((q) => !this.onboardingAnswers.some((a) => a.questionId === q.id));
    if (!next) throw new ApiError(409, 'onboarding_done', '온보딩 질문에 모두 답했어요.');
    if (answer.questionId !== next.id) throw new ApiError(422, 'invalid_answer', '질문 순서대로 답해 주세요.');

    this.onboardingAnswers.push(answer);
    const after = QUESTIONS.find((q) => !this.onboardingAnswers.some((a) => a.questionId === q.id));
    if (after) return { step: 'question', nextQuestion: after satisfies OnboardingQuestion };

    // 모든 질문 완료: 데모용 빌더로 5섹션 카드 확정 (실제 서비스에서는 백엔드 LLM이 작성)
    const persona = buildPersona(this.onboardingAnswers);
    const user = { id: base.id, nickname: base.nickname, animal: base.animal, gender: base.gender ?? null, persona, createdAt: Date.now() };
    // 새로 가입했다면 이전 기록은 비우고 시작한다
    const isNew = this.draft && this.draft.id !== this.state.user?.id;
    this.commit(isNew ? { ...EMPTY_STATE, user, password: this.draftPassword } : { ...this.state, user, refinements: [] });
    this.draft = null;
    this.draftPassword = null;
    this.onboardingAnswers = [];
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
    const pii = detectPersonalInfo(text);
    if (pii.length) {
      throw new ApiError(422, 'personal_info', '개인정보는 페르소나 생성에 필요하지 않아요. 지운 뒤 다시 보내 주세요.', { kinds: pii });
    }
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

  async icebreakers(roomId: string): Promise<string[]> {
    const room = this.requireRoom(roomId);
    // AI 페르소나와 대화하는 동안에만 추천한다
    if (room.mode !== 'persona') return [];
    const profile = getMockProfile(room.partnerId);
    return profile ? icebreakers(this.state.user?.persona ?? null, profile.persona) : [];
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
        profile: { id: p.id, nickname: p.nickname, animal: p.animal, intro: p.intro, isMock: true },
        score: m.score,
        common: m.common,
        different: m.different,
      };
    });
  }

  async swipe(targetId: string, liked: boolean): Promise<RoomView | null> {
    this.requireUser();
    if (!getMockProfile(targetId)) throw new ApiError(404, 'not_found', '프로필을 찾을 수 없어요.');
    if (this.state.blocked.includes(targetId)) throw new ApiError(404, 'not_found', '프로필을 찾을 수 없어요.');
    const daily = this.dailyQuota();
    if (daily.remaining <= 0) {
      throw new ApiError(429, 'daily_limit', '오늘 볼 수 있는 프로필을 모두 봤어요. 내일 새 프로필을 보여 드릴게요.', daily);
    }
    this.commit({ ...this.state, dailySwipes: { day: kstDay(), count: daily.used + 1 } });
    const swiped = [...this.state.swiped.filter((s) => s.profileId !== targetId), { profileId: targetId, liked }];
    if (!liked) {
      this.commit({ ...this.state, swiped });
      return null;
    }
    const room = this.state.rooms.find((r) => r.partnerId === targetId) ?? createRoom(targetId);
    const rooms = this.state.rooms.some((r) => r.id === room.id) ? this.state.rooms : [...this.state.rooms, room];
    this.commit({ ...this.state, swiped, rooms });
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

  async send(roomId: string, text: string, confirmPersonalInfo = false) {
    const room = this.requireRoom(roomId);
    const profile = getMockProfile(room.partnerId)!;
    const body = text.trim();
    if (!body) throw new ApiError(422, 'invalid_message', '메시지를 입력해 주세요.');
    const pii = detectPersonalInfo(body);

    if (room.mode === 'persona') {
      if (pii.length) throw new ApiError(422, 'personal_info', 'AI 페르소나에게는 개인정보를 보내지 않아도 돼요.', { kinds: pii });
      if (room.personaTurns >= MAX_PERSONA_TURNS) {
        throw new ApiError(409, 'persona_turn_limit', `모의 대화 ${MAX_PERSONA_TURNS}회를 모두 사용했어요. '대화하기'로 실제 상대와 이어가 보세요.`);
      }
      const turn = room.personaTurns;
      const counseling = isCounselingQuestion(body);
      const created: ChatMessage[] = [makeMessage('me', body, 'persona')];
      if (counseling) created.push(makeMessage('system', ROLE_NOTICE, 'persona', { kind: 'role', ownerOnly: true }));
      if (isCrisisSignal(body)) created.push(makeMessage('system', CRISIS_NOTICE, 'persona', { kind: 'role', ownerOnly: true }));
      const updated = this.updateRoom(room.id, (r) => ({ ...addMessages(r, ...created), personaTurns: r.personaTurns + 1 }));

      const replyText = counseling
        ? `저는 ${josa(profile.nickname, '을', '를')} 소개하는 AI 페르소나라서, 잘될 확률이나 관계에 대한 판단은 드릴 수 없어요. 대신 서로 좋아하는 것들 이야기해 볼까요?`
        : replyAsPersona(profile, body, turn).text;
      this.later(() => {
        const reply = makeMessage('persona', replyText, 'persona');
        const extra =
          turn + 1 >= MAX_PERSONA_TURNS
            ? [
                makeMessage(
                  'system',
                  `모의 대화 ${MAX_PERSONA_TURNS}회를 모두 사용했어요. '대화하기'로 실제 상대와 이어가거나, 방을 나가 다음 프로필을 볼 수 있어요.`,
                  'persona',
                  { kind: 'notice', ownerOnly: true },
                ),
              ]
            : [];
        if (!this.state.rooms.some((r) => r.id === room.id)) return;
        this.updateRoom(room.id, (r) => addMessages(r, reply, ...extra));
        for (const m of [reply, ...extra]) this.emit({ type: 'message', roomId: room.id, message: m });
      }, this.delays.persona);
      return { room: this.view(updated), messages: created };
    }

    if (pii.length && !confirmPersonalInfo) {
      throw new ApiError(409, 'personal_info_confirm', '연락처·주소 같은 정보는 충분히 대화하고 신뢰가 쌓인 뒤에 신중하게 공유해 주세요.', { kinds: pii });
    }
    const created = [makeMessage('me', body, 'real')];
    if (isCrisisSignal(body)) created.push(makeMessage('system', CRISIS_NOTICE, 'real', { kind: 'role', ownerOnly: true }));
    const updated = this.updateRoom(room.id, (r) => addMessages(r, ...created));
    this.simulatePartner(room.id, body);
    return { room: this.view(updated), messages: created };
  }

  async switchToReal(roomId: string) {
    const room = this.requireRoom(roomId);
    if (room.mode === 'real') return { room: this.view(room), messages: visibleMessages(room, 'me') };
    const updated = this.updateRoom(roomId, (r) =>
      addMessages(
        startRealChat(r),
        makeMessage('system', '데모 버전에서는 실제 상대의 응답을 테스트용 가상 데이터로 보여 드려요.', 'real', {
          kind: 'notice',
          ownerOnly: true,
        }),
      ),
    );
    this.emit({ type: 'room', roomId });
    this.simulatePartner(roomId, '');
    return { room: this.view(updated), messages: visibleMessages(updated, 'me') };
  }

  async acceptReal(): Promise<{ room: RoomView; messages: ChatMessage[] }> {
    throw new ApiError(404, 'not_found', '데모 모드에서는 받은 요청이 없어요.');
  }

  async declineReal(): Promise<void> {
    throw new ApiError(404, 'not_found', '데모 모드에서는 받은 요청이 없어요.');
  }

  private simulatePartner(roomId: string, text: string) {
    const room = this.requireRoom(roomId);
    const profile = getMockProfile(room.partnerId)!;
    const count = room.messages.filter((m) => m.sender === 'partner').length;
    this.later(() => {
      if (!this.state.rooms.some((r) => r.id === roomId)) return;
      const m = makeMessage('partner', simulatePartnerReply(profile, text, count), 'real');
      this.updateRoom(roomId, (r) => addMessages(r, m));
      this.emit({ type: 'message', roomId, message: m });
    }, this.delays.partner);
  }

  async leave(roomId: string) {
    this.requireRoom(roomId);
    this.commit({ ...this.state, rooms: this.state.rooms.filter((r) => r.id !== roomId) });
  }

  async block(targetId: string) {
    this.requireUser();
    if (!getMockProfile(targetId)) throw new ApiError(404, 'not_found', '상대를 찾을 수 없어요.');
    this.commit({
      ...this.state,
      blocked: this.state.blocked.includes(targetId) ? this.state.blocked : [...this.state.blocked, targetId],
      rooms: this.state.rooms.filter((r) => r.partnerId !== targetId),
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
        profile: { id: p.id, nickname: p.nickname, animal: p.animal, intro: p.intro, isMock: true },
        blockedAt: 0,
      }));
  }

  async unblock(targetId: string) {
    this.requireUser();
    this.commit({ ...this.state, blocked: this.state.blocked.filter((id) => id !== targetId) });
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
  }

  subscribe(listener: (e: ApiEvent) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
