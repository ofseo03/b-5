import { randomUUID } from 'node:crypto';
import { introFromCard } from '../domain/intro.js';
import { buildIdf, keywordMatch } from '../domain/matching.js';
import {
  RuleError,
  type Answer,
  type Message,
  type NewMessage,
  type NewModerationFlag,
  type NewReport,
  type Persona,
  type Recommendation,
  type Room,
  type TokiThread,
  type User,
} from '../domain/model.js';
import { MAX_PERSONA_TURNS } from '../domain/personaChat.js';
import { QUESTIONS } from '../domain/questions.js';
import { MAX_REFINE_TURNS, appendAllToCard, type CardAdditions, type CardSection, type Refinement } from '../domain/refine.js';
import { oppositeGender, type Gender, type PersonaCard } from '../domain/types.js';
import {
  FOLLOWUP_MESSAGE_THRESHOLD,
  POST_MESSAGE_THRESHOLD,
  SURVEY_MATCH_LIMIT,
  decidePartnerStudyGroup,
  decideStudyGroup,
  type MatchMessageCount,
  type SurveyPhase,
  type SurveyResponse,
  type SurveyRole,
} from '../domain/survey.js';
import { canSee, tokiThreadOf } from '../domain/visibility.js';
import { loadSeedProfiles, type SeedProfile } from './seedProfiles.js';
import { TRANSITION_TEXT, type OnboardingDraft, type Store } from './store.js';

/** 개발·테스트용 메모리 저장소. 데이터베이스 없이 같은 규칙으로 동작한다. */
export class MemoryStore implements Store {
  private users = new Map<string, User>();
  /** 탈퇴한 사용자 (DB의 users.deleted_at). 행은 남겨 두고 조회·로그인에서만 뺀다 */
  private deleted = new Set<string>();
  private passwordHashes = new Map<string, string>();
  private onboardingDrafts = new Map<string, OnboardingDraft>();
  private personas = new Map<string, Persona>();
  private answers = new Map<string, Answer[]>();
  private refinements = new Map<string, Refinement[]>();
  private swipes = new Map<string, Map<string, boolean>>();
  private rooms = new Map<string, Room>();
  private messages = new Map<string, Message[]>();
  /** `${userId}:${day}` → 그날 넘긴 수 */
  private dailySwipes = new Map<string, number>();
  /** `${blocker}:${blocked}` */
  private blocks = new Map<string, Date>();
  /** 검토용 신고 기록 (테스트에서 확인) */
  /** 위험·욕설 표현 플래그 기록 (테스트에서 확인) */
  readonly moderationFlags: NewModerationFlag[] = [];
  readonly reports: (Omit<NewReport, 'reporterId' | 'targetId'> & { reporterId: string | null; targetId: string | null })[] = [];
  /** 설문 응답 (DB survey_responses와 같은 모양) */
  private surveys: Omit<SurveyResponse, 'group'>[] = [];
  private seq = 0;

  /** 가상 프로필은 database/seeds/mock_profiles.json에서 읽는다 (DB 시드와 같은 내용·같은 id) */
  constructor({ profiles = loadSeedProfiles() }: { profiles?: SeedProfile[] } = {}) {
    profiles.forEach((p, i) => {
      this.users.set(p.id, { id: p.id, nickname: p.nickname, animal: p.animal, gender: p.gender, photo: p.photo ?? null, isMock: true, sessionVersion: 0, createdAt: new Date(2026, 0, 1, 0, i) });
      this.personas.set(p.id, { ...p.persona, intro: p.intro, opener: p.opener, flagCount: 0, doc: p.doc ?? null });
    });
  }

  async createUser(nickname: string, photo: string, passwordHash: string, gender: Gender): Promise<User> {
    // DB의 users_nickname_unique와 같이 가상 프로필 이름도 겹칠 수 없다
    // 탈퇴한 사람의 닉네임은 다시 쓸 수 있다 (고유 인덱스가 deleted_at IS NULL 조건)
    if ([...this.users.values()].some((u) => !this.deleted.has(u.id) && u.nickname.trim() === nickname.trim())) {
      throw new RuleError('invalid', 'nickname already taken');
    }
    const user: User = { id: randomUUID(), nickname, animal: null, gender, photo, isMock: false, sessionVersion: 0, createdAt: new Date() };
    this.users.set(user.id, user);
    this.passwordHashes.set(user.id, passwordHash);
    return user;
  }

  async setPasswordHash(userId: string, passwordHash: string) {
    const user = this.users.get(userId);
    if (!user || this.deleted.has(userId)) throw new RuleError('invalid', 'user not found');
    this.passwordHashes.set(userId, passwordHash);
    user.sessionVersion += 1;
    return user.sessionVersion;
  }

  async getUserByNickname(nickname: string) {
    const user = [...this.users.values()].find((u) => u.nickname === nickname.trim() && !u.isMock && !this.deleted.has(u.id));
    if (!user) return null;
    const passwordHash = this.passwordHashes.get(user.id);
    if (!passwordHash) return null;
    return { user: { ...user }, passwordHash };
  }

  async getUser(id: string) {
    return this.deleted.has(id) ? null : (this.users.get(id) ?? null);
  }

  // DB 함수 delete_account와 같은 규칙: '삭제됨' 표시만 하고, 상대와 나눈 방·메시지·설문·신고 기록은 남긴다
  async deleteUser(id: string) {
    const user = this.users.get(id);
    if (!user || user.isMock || this.deleted.has(id)) return [];
    this.deleted.add(id);
    user.sessionVersion += 1;
    this.passwordHashes.delete(id);
    this.onboardingDrafts.delete(id);
    this.personas.delete(id);
    this.answers.delete(id);
    this.refinements.delete(id);
    this.swipes.delete(id);
    for (const s of this.swipes.values()) s.delete(id);
    for (const key of [...this.dailySwipes.keys()]) if (key.startsWith(`${id}:`)) this.dailySwipes.delete(key);
    for (const key of [...this.blocks.keys()]) if (key.startsWith(`${id}:`)) this.blocks.delete(key);
    const closed: Room[] = [];
    for (const r of this.rooms.values()) {
      if (r.closedAt || (r.initiatorId !== id && r.partnerId !== id)) continue;
      r.closedAt = new Date();
      closed.push({ ...r });
    }
    return closed;
  }

  async getOnboardingDraft(userId: string) {
    const draft = this.onboardingDrafts.get(userId);
    return draft ? structuredClone(draft) : null;
  }

  async saveOnboardingDraft(userId: string, draft: OnboardingDraft) {
    this.onboardingDrafts.set(userId, structuredClone(draft));
  }

  async deleteOnboardingDraft(userId: string) {
    this.onboardingDrafts.delete(userId);
  }

  async savePersona(userId: string, answers: Answer[], persona: PersonaCard) {
    // 꼬리 질문은 가입 질문마다 1개 (DB 트리거 enforce_follow_up_limit과 같은 규칙)
    const parents = answers.filter((a) => !QUESTIONS.some((q) => q.id === a.questionId)).map((a) => a.questionId.replace(/_more$/, ''));
    if (new Set(parents).size !== parents.length) throw new RuleError('follow_up_limit', 'follow-up questions are limited to 1 per question');
    this.answers.set(userId, answers);
    const prev = this.personas.get(userId);
    this.personas.set(userId, { ...persona, intro: prev?.intro ?? null, opener: prev?.opener ?? null, flagCount: prev?.flagCount ?? 0 });
  }

  async setOpener(userId: string, opener: string) {
    const prev = this.personas.get(userId);
    if (!prev) throw new RuleError('invalid', 'persona not found');
    this.personas.set(userId, { ...prev, opener });
  }

  async setIntro(userId: string, intro: string, options: { onlyIfEmpty?: boolean } = {}) {
    const prev = this.personas.get(userId);
    if (!prev) throw new RuleError('invalid', 'persona not found');
    // PgStore와 같은 규칙: onlyIfEmpty면 이미 있는 상태 메시지를 덮어쓰지 않는다
    if (options.onlyIfEmpty && prev.intro) return false;
    this.personas.set(userId, { ...prev, intro });
    return true;
  }

  async getPersona(userId: string) {
    return this.personas.get(userId) ?? null;
  }

  async listRefinements(userId: string) {
    return structuredClone(this.refinements.get(userId) ?? []);
  }

  async addRefineQuestion(userId: string, section: CardSection, question: string) {
    if (!this.personas.has(userId)) throw new RuleError('invalid', 'persona not found');
    const list = this.refinements.get(userId) ?? [];
    if (list.length >= MAX_REFINE_TURNS) throw new RuleError('refine_limit', 'persona refinements are limited to 5 turns');
    if (list.some((r) => r.answer === null)) throw new RuleError('invalid', 'a refine question is already pending');
    const item: Refinement = { turn: list.length + 1, section, question, answer: null };
    this.refinements.set(userId, [...list, item]);
    return { ...item };
  }

  async answerRefinement(userId: string, turn: number, answer: string, section: CardSection, added: string[]) {
    const prev = this.personas.get(userId);
    const item = this.refinements.get(userId)?.find((r) => r.turn === turn && r.answer === null);
    if (!prev || !item) throw new RuleError('invalid', 'no pending refine question');
    item.answer = answer;
    this.personas.set(userId, appendAllToCard(prev, { [section]: added }));
  }

  async appendToPersona(userId: string, additions: CardAdditions) {
    const prev = this.personas.get(userId);
    if (prev) this.personas.set(userId, appendAllToCard(prev, additions));
  }

  async recommend(userId: string, limit: number): Promise<Recommendation[]> {
    const me = this.personas.get(userId);
    if (!me) return [];
    const swiped = this.swipes.get(userId) ?? new Map();
    // IDF는 지금 있는 모든 카드(가상 프로필 + 가입한 사람)로 계산한다. 새 사람이 들어오면 함께 바뀐다
    const idf = buildIdf([...this.personas.values()]);
    // 남성에게는 여성, 여성에게는 남성만 추천한다 (내 성별 정보가 없으면 거르지 않음)
    const wanted = oppositeGender(this.users.get(userId)?.gender);
    const result: Recommendation[] = [];
    for (const user of this.users.values()) {
      if (user.id === userId || swiped.has(user.id) || (await this.findOpenRoom(userId, user.id))) continue;
      if (await this.isBlocked(userId, user.id)) continue;
      if (wanted && user.gender !== wanted) continue;
      const persona = this.personas.get(user.id);
      if (!persona) continue;
      const m = keywordMatch(me, persona, idf);
      result.push({ user, intro: persona.intro || introFromCard(persona), ...m });
    }
    return result
      .sort((a, b) => b.score - a.score || +a.user.createdAt - +b.user.createdAt)
      .slice(0, limit);
  }

  async swipe(swiperId: string, targetId: string, liked: boolean) {
    if (swiperId === targetId) throw new RuleError('invalid', 'cannot swipe yourself');
    const s = this.swipes.get(swiperId) ?? new Map<string, boolean>();
    s.set(targetId, liked);
    this.swipes.set(swiperId, s);
  }

  async getSwipe(swiperId: string, targetId: string) {
    return this.swipes.get(swiperId)?.get(targetId) ?? null;
  }

  async getDailySwipes(userId: string, day: string) {
    return this.dailySwipes.get(`${userId}:${day}`) ?? 0;
  }

  async addDailySwipe(userId: string, day: string) {
    const next = (this.dailySwipes.get(`${userId}:${day}`) ?? 0) + 1;
    this.dailySwipes.set(`${userId}:${day}`, next);
    return next;
  }

  async resetPassed(userId: string) {
    const s = this.swipes.get(userId);
    if (!s) return;
    for (const [k, liked] of s) if (!liked) s.delete(k);
  }

  async createRoom(initiatorId: string, partnerId: string): Promise<Room> {
    if (initiatorId === partnerId) throw new RuleError('invalid', 'cannot open a room with yourself');
    if (await this.isBlocked(initiatorId, partnerId)) throw new RuleError('blocked', 'users have blocked each other');
    if (await this.findOpenRoom(initiatorId, partnerId)) throw new RuleError('room_exists', 'an open room already exists');
    const room: Room = {
      id: randomUUID(),
      initiatorId,
      partnerId,
      mode: 'persona',
      personaTurns: 0,
      partnerPersonaTurns: 0,
      realRequestedAt: null,
      realStartedAt: null,
      closedAt: null,
      createdAt: new Date(),
      studyGroup: null,
      partnerStudyGroup: null,
    };
    this.rooms.set(room.id, room);
    this.messages.set(room.id, []);
    return { ...room };
  }

  async findOpenRoom(a: string, b: string) {
    for (const r of this.rooms.values()) {
      if (r.closedAt) continue;
      if ((r.initiatorId === a && r.partnerId === b) || (r.initiatorId === b && r.partnerId === a)) return { ...r };
    }
    return null;
  }

  async getRoom(id: string) {
    const r = this.rooms.get(id);
    return r ? { ...r } : null;
  }

  async listRooms(userId: string) {
    return [...this.rooms.values()]
      .filter((r) => !r.closedAt && (r.initiatorId === userId || r.partnerId === userId))
      .map((r) => ({ ...r }));
  }

  async closeRoom(roomId: string, userId: string) {
    const r = this.rooms.get(roomId);
    if (!r || (r.initiatorId !== userId && r.partnerId !== userId)) throw new RuleError('not_member', 'not a room member');
    r.closedAt = new Date();
  }

  async addMessage(input: NewMessage): Promise<Message> {
    const r = this.rooms.get(input.roomId);
    if (!r) throw new RuleError('not_member', 'room not found');
    if (r.closedAt) throw new RuleError('room_closed', 'room is closed');
    const senderUserId = input.senderUserId ?? null;
    const audienceId = input.audienceId ?? null;
    // DB 트리거 enforce_message_rules(022)와 같다: 토키 말에는 그 토키의 주인을 적는다 (적지 않으면 partner의 토키)
    const personaUserId = input.senderType === 'persona' ? (input.personaUserId ?? r.partnerId) : null;
    if (input.senderType !== 'persona' && input.personaUserId) throw new RuleError('invalid', 'only persona messages name a persona owner');
    if (personaUserId && personaUserId !== r.initiatorId && personaUserId !== r.partnerId) {
      throw new RuleError('invalid', 'the persona must belong to a room member (1:1 only)');
    }

    if (input.phase === 'persona') {
      if (r.mode !== 'persona') throw new RuleError('persona_phase_over', 'persona phase is over for this room');
      if (input.senderType === 'user') {
        if (senderUserId === r.initiatorId) {
          if (r.personaTurns >= MAX_PERSONA_TURNS) throw new RuleError('persona_turn_limit', `persona chat is limited to ${MAX_PERSONA_TURNS} turns`);
          r.personaTurns += 1;
          // DB 트리거 set_study_group과 같다: 토키에게 먼저 말을 걸면 B (이미 정해졌으면 그대로)
          r.studyGroup = decideStudyGroup(r);
        } else if (senderUserId === r.partnerId) {
          // 요청을 받은 사람은 요청한 사람의 토키와 대화할 수 있다 (횟수는 따로 세고, 요청한 사람의 설문 그룹에는 영향이 없다)
          if (!r.realRequestedAt) throw new RuleError('not_initiator', 'only the initiator talks to the persona before a real chat request');
          if (r.partnerPersonaTurns >= MAX_PERSONA_TURNS) throw new RuleError('persona_turn_limit', `persona chat is limited to ${MAX_PERSONA_TURNS} turns`);
          r.partnerPersonaTurns += 1;
          // DB 트리거 set_partner_study_group과 같다: 받은 사람이 토키에게 말을 걸면 받은 사람의 그룹은 B
          r.partnerStudyGroup = decidePartnerStudyGroup(r, false);
        } else {
          throw new RuleError('not_member', 'only the two members can talk (1:1 only)');
        }
      } else if (input.senderType === 'persona' && personaUserId === r.initiatorId && !r.realRequestedAt) {
        throw new RuleError('invalid', 'the persona of the initiator speaks only after a real chat request');
      }
    } else {
      if (r.mode !== 'real') throw new RuleError('real_not_started', 'real chat has not started');
      if (input.senderType === 'persona') throw new RuleError('invalid', 'personas do not speak in real chat');
      if (input.senderType === 'user' && senderUserId !== r.initiatorId && senderUserId !== r.partnerId) {
        throw new RuleError('not_member', 'only the two members can talk (1:1 only)');
      }
    }
    if (audienceId && audienceId !== r.initiatorId && audienceId !== r.partnerId) {
      throw new RuleError('invalid', 'audience must be a room member');
    }

    const message: Message = {
      id: String(++this.seq),
      roomId: r.id,
      senderType: input.senderType,
      senderUserId,
      personaUserId,
      phase: input.phase,
      kind: input.kind ?? null,
      audienceId,
      body: input.body,
      createdAt: new Date(),
    };
    this.messages.get(r.id)!.push(message);
    return { ...message };
  }

  async requestRealChat(roomId: string, userId: string): Promise<Room> {
    const r = this.rooms.get(roomId);
    if (!r) throw new RuleError('not_member', 'room not found');
    if (r.initiatorId !== userId) throw new RuleError('not_initiator', 'only the initiator requests real chat');
    if (r.closedAt) throw new RuleError('room_closed', 'room is closed');
    r.realRequestedAt ??= new Date();
    // 토키와 한 번도 대화하지 않고 요청했으면 A (이미 B로 정해졌으면 그대로)
    r.studyGroup = decideStudyGroup(r);
    return { ...r };
  }

  async startRealChat(roomId: string, userId: string): Promise<Room> {
    const r = this.rooms.get(roomId);
    if (!r) throw new RuleError('not_member', 'room not found');
    if (r.initiatorId !== userId && r.partnerId !== userId) throw new RuleError('not_member', 'not a room member');
    if (r.closedAt) throw new RuleError('room_closed', 'room is closed');
    if (r.mode === 'real') return { ...r };
    if (r.partnerId !== userId) throw new RuleError('not_member', 'only the partner accepts real chat');
    if (!r.realRequestedAt) throw new RuleError('real_not_requested', 'real chat was not requested');
    r.mode = 'real';
    r.realStartedAt = new Date();
    // 토키와 대화하지 않고 수락했으면 받은 사람의 그룹은 A (이미 B로 정해졌으면 그대로)
    r.partnerStudyGroup = decidePartnerStudyGroup(r, true);
    await this.addMessage({ roomId, senderType: 'system', phase: 'real', kind: 'transition', body: TRANSITION_TEXT });
    return { ...r };
  }

  async visibleMessages(roomId: string, viewerId: string) {
    const r = this.rooms.get(roomId);
    if (!r) return [];
    return (this.messages.get(roomId) ?? []).filter((m) => canSee(r, m, viewerId)).map((m) => ({ ...m }));
  }

  async personaHistory(roomId: string, thread: TokiThread) {
    const r = this.rooms.get(roomId);
    if (!r) return [];
    return (this.messages.get(roomId) ?? []).filter((m) => tokiThreadOf(r, m) === thread).map((m) => ({ ...m }));
  }

  async block(blockerId: string, blockedId: string) {
    if (blockerId === blockedId) throw new RuleError('invalid', 'cannot block yourself');
    if (this.blocks.has(`${blockerId}:${blockedId}`)) return;
    this.blocks.set(`${blockerId}:${blockedId}`, new Date());
    const open = await this.findOpenRoom(blockerId, blockedId);
    if (open) await this.closeRoom(open.id, blockerId);
  }

  async listBlocks(blockerId: string) {
    return [...this.blocks.entries()]
      .filter(([key]) => key.startsWith(`${blockerId}:`))
      .map(([key, createdAt]) => ({ userId: key.split(':')[1], createdAt }))
      .sort((x, y) => +y.createdAt - +x.createdAt);
  }

  async unblock(blockerId: string, blockedId: string) {
    // 차단을 실제로 풀었을 때만, 그 사람에게 남긴 스와이프도 지운다 (다시 추천에 나올 수 있게)
    if (this.blocks.delete(`${blockerId}:${blockedId}`)) this.swipes.get(blockerId)?.delete(blockedId);
  }

  async isBlocked(a: string, b: string) {
    return this.blocks.has(`${a}:${b}`) || this.blocks.has(`${b}:${a}`);
  }

  async addModerationFlag(flag: NewModerationFlag) {
    if (!this.users.has(flag.userId)) throw new RuleError('invalid', 'user not found');
    if (!flag.categories.length) throw new RuleError('invalid', 'categories are required');
    this.moderationFlags.push({ ...flag });
    const persona = this.personas.get(flag.userId);
    if (persona) persona.flagCount = (persona.flagCount ?? 0) + 1;
  }

  async addReport(report: NewReport) {
    this.reports.push({ ...report });
  }

  // ---------------------------------------------------------------- 설문
  async matchIndex(roomId: string, role: SurveyRole) {
    const r = this.rooms.get(roomId);
    if (!r) throw new RuleError('not_member', 'room not found');
    // 방 id가 무작위라 같은 시각이면 만든 순서(Map 순서)로 정한다
    const rooms = [...this.rooms.values()];
    if (role === 'initiator') return rooms.filter((o) => o.initiatorId === r.initiatorId).findIndex((o) => o.id === r.id);
    // 받은 사람: 요청을 받은 순서 (DB 함수 survey_request_index와 같다). 아직 요청이 없으면 순번이 없다
    if (!r.realRequestedAt) return null;
    return rooms
      .filter((o) => o.partnerId === r.partnerId && o.realRequestedAt)
      .sort((x, y) => x.realRequestedAt!.getTime() - y.realRequestedAt!.getTime())
      .findIndex((o) => o.id === r.id);
  }

  async realMessageCount(roomId: string, senderId?: string) {
    return (this.messages.get(roomId) ?? []).filter(
      (m) => m.phase === 'real' && m.senderType === 'user' && (senderId === undefined || m.senderUserId === senderId),
    ).length;
  }

  async listSurveyPhases(userId: string, matchId: string): Promise<SurveyPhase[]> {
    return this.surveys.filter((r) => r.userId === userId && r.matchId === matchId).map((r) => r.phase);
  }

  async addSurveyResponse(input: Omit<SurveyResponse, 'createdAt' | 'group'>) {
    // DB 트리거 enforce_survey_rules(023)와 CHECK 제약과 같은 규칙
    const r = this.rooms.get(input.matchId);
    if (!r) throw new RuleError('not_member', 'room not found');
    if (input.userId !== r.initiatorId && input.userId !== r.partnerId) {
      throw new RuleError('invalid', 'survey: only the two people in the match answer');
    }
    const role: SurveyRole = input.userId === r.initiatorId ? 'initiator' : 'partner';
    const group = role === 'initiator' ? r.studyGroup : r.partnerStudyGroup;
    if (this.users.get(input.userId)?.isMock || this.users.get(r.initiatorId)?.isMock) {
      throw new RuleError('invalid', 'survey: mock profiles are not surveyed');
    }
    const index = await this.matchIndex(r.id, role);
    if (role === 'partner') {
      if (index === null) throw new RuleError('invalid', 'survey: the recipient answers only after a real chat request');
      if (index >= SURVEY_MATCH_LIMIT) throw new RuleError('invalid', 'survey: only the first 3 received requests are surveyed');
      if (input.phase === 'pre' && r.mode !== 'persona') {
        throw new RuleError('invalid', 'survey: pre survey must come before accepting the request');
      }
    } else {
      if (index! >= SURVEY_MATCH_LIMIT) throw new RuleError('invalid', 'survey: only the first 3 matches are surveyed');
      if (input.phase === 'pre' && (r.mode !== 'persona' || r.realRequestedAt !== null)) {
        throw new RuleError('invalid', 'survey: pre survey must come before the real chat request');
      }
    }
    if (
      input.phase === 'post' &&
      (r.mode !== 'real' || group === null || (await this.realMessageCount(r.id, input.userId)) < POST_MESSAGE_THRESHOLD)
    ) {
      throw new RuleError('invalid', 'survey: post survey needs 3 real messages from the respondent');
    }
    if (input.phase === 'followup' && group !== 'B') {
      throw new RuleError('invalid', 'survey: follow-up is only for matches that talked with the toki');
    }
    if (input.phase === 'followup' && (r.mode !== 'real' || (await this.realMessageCount(r.id)) < FOLLOWUP_MESSAGE_THRESHOLD)) {
      throw new RuleError('invalid', 'survey: follow-up needs 10 real messages');
    }
    if (this.surveys.some((x) => x.userId === input.userId && x.matchId === input.matchId && x.phase === input.phase)) {
      throw new RuleError('survey_duplicate', 'survey: this phase is already recorded for the match');
    }
    this.surveys.push({ ...input, createdAt: new Date() });
  }

  async listSurveyResponses(since: Date | null, role: SurveyRole): Promise<SurveyResponse[]> {
    // 그룹은 응답에 저장하지 않고 매칭에서 응답자 역할의 그룹을 가져온다 (pgStore의 chat_rooms 조인과 같다)
    const out: SurveyResponse[] = [];
    for (const s of this.surveys) {
      const r = this.rooms.get(s.matchId);
      if (!r || (since && s.createdAt < since)) continue;
      if (s.userId !== (role === 'initiator' ? r.initiatorId : r.partnerId)) continue;
      out.push({ ...s, group: role === 'initiator' ? r.studyGroup : r.partnerStudyGroup });
    }
    return out;
  }

  async listMatchMessageCounts(since: Date | null, role: SurveyRole): Promise<MatchMessageCount[]> {
    const out: MatchMessageCount[] = [];
    for (const r of this.rooms.values()) {
      // 가상 프로필이 연 매칭은 실험에서 뺀다. 그룹이 아직 미정인 매칭도 넣는다 (관리자 통계의 '미정')
      if (this.users.get(r.initiatorId)?.isMock !== false) continue;
      const base = { matchId: r.id, realStarted: r.mode === 'real', realMessageCount: await this.realMessageCount(r.id) };
      if (role === 'initiator') {
        if (since && r.createdAt < since) continue;
        out.push({ ...base, group: r.studyGroup, personaTurns: r.personaTurns, createdAt: r.createdAt });
        continue;
      }
      // 받은 사람: 요청을 받은 매칭만. 가상 프로필이 받은 요청과, 그룹 없이 이미 실제 대화 중인 이전 방은 뺀다
      if (!r.realRequestedAt || (since && r.realRequestedAt < since)) continue;
      if (this.users.get(r.partnerId)?.isMock !== false) continue;
      if (r.mode === 'real' && r.partnerStudyGroup === null) continue;
      out.push({ ...base, group: r.partnerStudyGroup, personaTurns: r.partnerPersonaTurns, createdAt: r.realRequestedAt });
    }
    return out;
  }

  async close() {}
}
