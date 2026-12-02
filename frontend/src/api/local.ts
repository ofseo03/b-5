import { MOCK_PROFILES, getMockProfile } from '../data/mockProfiles';
import { MAX_FOLLOW_UPS, QUESTIONS } from '../data/questions';
import { REPORT_DETAIL_MAX, REPORT_REASONS } from '../data/reportReasons';
import { normalizeCard, validateCard } from '../lib/cardEdit';
import { icebreakers } from '../lib/icebreakers';
import { addMessages, createRoom, makeMessage, startRealChat, visibleMessages } from '../lib/chatRoom';
import { uid } from '../lib/id';
import { josa } from '../lib/josa';
import { rankProfiles } from '../lib/matching';
import { buildPersona } from '../lib/persona';
import { MAX_PERSONA_TURNS, replyAsPersona, simulatePartnerReply } from '../lib/personaChat';
import { CRISIS_NOTICE, ROLE_NOTICE, detectPersonalInfo, isCounselingQuestion, isCrisisSignal } from '../lib/safety';
import { EMPTY_STATE, clearState, loadState, saveState, type AppState } from '../lib/storage';
import type { AnimalId, Answer, ChatMessage, ChatRoom, FollowUpQuestion, PersonaCard, Question } from '../types';
import {
  ApiError,
  type Api,
  type ApiEvent,
  type Me,
  type OnboardingQuestion,
  type OnboardingStep,
  type PersonaView,
  type BlockedProfile,
  type DailyQuota,
  type Recommendation,
  type RecommendationPage,
  type RoomView,
  type Session,
} from './types';

/** 데모 모드의 하루 프로필 제한 (서버 기본값과 같음) */
export const DEMO_DAILY_LIMIT = 10;

/** 한국 시간 기준 날짜 (서버 kstDay와 같음) */
export function kstDay(date = new Date()): string {
  return new Date(date.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** 데모용 페르소나 카드를 화면용으로 바꾼다 */
export function localPersonaView(persona: PersonaCard, ideal = '', intro = ''): PersonaView {
  return {
    personality: persona.personality,
    tone: persona.tone,
    hobbies: persona.hobbies,
    values: persona.values,
    ideal,
    intro,
  };
}

function questionView(q: Question): OnboardingQuestion {
  return {
    id: q.id,
    title: q.title,
    helper: q.helper,
    textPlaceholder: q.textPlaceholder,
    choices: q.choices,
    select: q.select,
    maxSelect: q.maxSelect,
    textRequired: q.select === 'none' || Boolean(q.textRequired),
  };
}

/** 진행 중인 온보딩 (메모리에만 둔다) */
interface LocalOnboarding {
  answers: Answer[];
  /** 지금 답할 꼬리 질문 */
  pendingFollowUp: FollowUpQuestion | null;
  followUpsUsed: number;
}

/**
 * 브라우저 안에서만 동작하는 데모용 데이터 계층.
 * 백엔드와 같은 규칙·오류 코드를 쓰며, 상대는 모두 가상 프로필이다.
 */
export class LocalApi implements Api {
  readonly mode = 'local' as const;
  readonly accounts = false;
  private onboarding: LocalOnboarding | null = null;
  private state: AppState = loadState();
  private listeners = new Set<(e: ApiEvent) => void>();
  /** 가입 질문을 마치기 전까지는 저장하지 않는다 (원래 흐름과 같음) */
  private draft: Me | null = null;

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
    return u ? { user: { id: u.id, nickname: u.nickname, animal: u.animal }, persona: this.personaView() } : null;
  }

  private personaView(): PersonaView | null {
    const u = this.state.user;
    return u ? localPersonaView(u.persona, u.ideal ?? '', u.intro ?? '') : null;
  }

  async login(): Promise<Session> {
    throw new ApiError(400, 'not_supported', '데모 모드에서는 로그인 없이 이 기기에 저장돼요.');
  }

  async changePassword(): Promise<void> {
    throw new ApiError(400, 'not_supported', '데모 모드에서는 비밀번호를 쓰지 않아요.');
  }

  private step(): OnboardingStep {
    const o = this.onboarding!;
    const answered = (id: string) => o.answers.some((a) => a.questionId === id);
    const progress = (parentId: string) => ({
      index: QUESTIONS.findIndex((q) => q.id === parentId),
      total: QUESTIONS.length,
      followUpsUsed: o.followUpsUsed - (o.pendingFollowUp ? 1 : 0),
      maxFollowUps: MAX_FOLLOW_UPS,
    });
    if (o.pendingFollowUp) {
      const fu = o.pendingFollowUp;
      return {
        step: 'followUp',
        question: { id: fu.id, title: fu.title, textPlaceholder: fu.textPlaceholder, textRequired: true },
        ...progress(fu.parentId),
      };
    }
    const next = QUESTIONS.find((q) => !answered(q.id))!;
    return { step: 'question', question: questionView(next), ...progress(next.id) };
  }

  async startOnboarding(): Promise<OnboardingStep> {
    if (!this.draft && !this.state.user) throw new ApiError(401, 'unauthorized', '다시 시작해 주세요.');
    this.onboarding = { answers: [], pendingFollowUp: null, followUpsUsed: 0 };
    return this.step();
  }

  async answerOnboarding(answer: Answer): Promise<OnboardingStep> {
    const o = this.onboarding;
    if (!o) throw new ApiError(409, 'onboarding_required', '질문을 처음부터 다시 시작해 주세요.');
    const expected = o.pendingFollowUp?.id ?? QUESTIONS.find((q) => !o.answers.some((a) => a.questionId === q.id))?.id;
    if (answer.questionId !== expected) throw new ApiError(422, 'invalid_answer', '질문 순서대로 답해 주세요.');
    if (detectPersonalInfo(answer.text).length) {
      throw new ApiError(422, 'personal_info', '개인정보는 페르소나 생성에 필요하지 않아요.');
    }
    o.answers.push(answer);

    if (o.pendingFollowUp) {
      o.pendingFollowUp = null;
    } else {
      const q = QUESTIONS.find((x) => x.id === answer.questionId)!;
      const fu = o.followUpsUsed < MAX_FOLLOW_UPS ? (q.followUp?.(answer) ?? null) : null;
      if (fu) {
        o.pendingFollowUp = fu;
        o.followUpsUsed += 1;
        return this.step();
      }
    }

    if (QUESTIONS.every((q) => o.answers.some((a) => a.questionId === q.id))) {
      const answers = o.answers;
      this.onboarding = null;
      await this.savePersona(answers);
      return { step: 'done', persona: this.personaView()! };
    }
    return this.step();
  }

  async signUp(nickname: string, animal: AnimalId, _password?: string): Promise<Me> {
    const pii = detectPersonalInfo(nickname);
    if (pii.length) throw new ApiError(422, 'personal_info', '개인정보 대신 별명을 써 주세요.', { kinds: pii });
    this.draft = { id: this.state.user?.id ?? uid('user'), nickname, animal };
    return this.draft;
  }

  async savePersona(answers: Answer[]) {
    const base = this.draft ?? this.state.user;
    if (!base) throw new ApiError(401, 'unauthorized', '다시 시작해 주세요.');
    const persona = buildPersona(answers);
    const ideal = answers.find((a) => a.questionId === 'ideal')?.text.trim() ?? '';
    const user = { id: base.id, nickname: base.nickname, animal: base.animal, persona, ideal, createdAt: Date.now() };
    // 새로 가입했다면 이전 기록은 비우고 시작한다
    this.commit(this.draft && this.draft.id !== this.state.user?.id ? { ...EMPTY_STATE, user } : { ...this.state, user });
    this.draft = null;
    return persona;
  }

  async updatePersona(input: PersonaView): Promise<PersonaView> {
    const u = this.requireUser();
    const card = normalizeCard(input);
    const problem = validateCard(card);
    if (problem) {
      const code = problem.code === 'personal_info' ? 'personal_info' : 'invalid_card';
      throw new ApiError(422, code, problem.message, { field: problem.field, reason: problem.code });
    }
    const persona = { ...u.persona, personality: card.personality, tone: card.tone, hobbies: card.hobbies, values: card.values };
    this.commit({ ...this.state, user: { ...u, persona, ideal: card.ideal, intro: card.intro } });
    return this.personaView()!;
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

  private async rankedProfiles(): Promise<Recommendation[]> {
    const user = this.requireUser();
    const exclude = [
      ...this.state.swiped.map((s) => s.profileId),
      ...this.state.rooms.map((r) => r.partnerId),
      ...this.state.blocked,
    ];
    return rankProfiles(user.persona, MOCK_PROFILES, exclude).map((m) => {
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
    if (!getMockProfile(targetId) || this.state.blocked.includes(targetId)) {
      throw new ApiError(404, 'not_found', '프로필을 찾을 수 없어요.');
    }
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

  async icebreakers(roomId: string): Promise<string[]> {
    const room = this.requireRoom(roomId);
    const profile = getMockProfile(room.partnerId);
    return profile ? icebreakers(this.state.user?.persona ?? null, profile.persona) : [];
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

  async deleteAll() {
    clearState();
    this.state = EMPTY_STATE;
  }

  subscribe(listener: (e: ApiEvent) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
