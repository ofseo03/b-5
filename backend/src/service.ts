import { EventEmitter } from 'node:events';
import { RuleError, type Answer, type Message, type Room, type User } from './domain/model.js';
import { buildPersona } from './domain/persona.js';
import { MAX_PERSONA_TURNS, simulatePartnerReply } from './domain/personaChat.js';
import { MAX_FOLLOW_UPS, QUESTIONS } from './domain/questions.js';
import {
  CRISIS_NOTICE,
  ROLE_NOTICE,
  detectPersonalInfo,
  isCounselingQuestion,
  isCrisisSignal,
} from './domain/safety.js';
import { josa } from './domain/josa.js';
import type { AnimalId, MockProfile } from './domain/types.js';
import { canSee } from './domain/visibility.js';
import type { PersonaEngine } from './persona/engine.js';
import type { Store } from './store/store.js';

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export type ServiceEvent =
  | { type: 'message'; userId: string; roomId: string; message: Message }
  | { type: 'room'; userId: string; room: Room };

const ANIMALS: AnimalId[] = ['cat', 'dog', 'rabbit', 'fox', 'bear', 'penguin', 'hamster', 'otter'];
const TEXT_MAX = 200;
const MESSAGE_MAX = 300;

export interface ServiceOptions {
  /** 가상 프로필 상대의 실제 대화 응답 지연 (데모). 0이면 요청 안에서 바로 답한다 */
  mockReplyDelayMs?: number;
}

export class BFiveService {
  readonly events = new EventEmitter();

  constructor(
    readonly store: Store,
    private engine: PersonaEngine,
    private options: ServiceOptions = {},
  ) {}

  // ---------------------------------------------------------------- users
  async createUser(nickname: string, animal: string): Promise<User> {
    const name = nickname.trim();
    if (name.length < 2 || name.length > 10) throw new HttpError(422, 'invalid_nickname', '닉네임은 2~10자로 정해 주세요.');
    const pii = detectPersonalInfo(name);
    if (pii.length) throw new HttpError(422, 'personal_info', '개인정보 대신 별명을 써 주세요.', { kinds: pii });
    if (!ANIMALS.includes(animal as AnimalId)) throw new HttpError(422, 'invalid_animal', '동물 캐릭터를 골라 주세요.');
    return this.store.createUser(name, animal as AnimalId);
  }

  async requireUser(id: string): Promise<User> {
    const user = await this.store.getUser(id);
    if (!user) throw new HttpError(401, 'unauthorized', '다시 시작해 주세요.');
    return user;
  }

  // ---------------------------------------------------------------- persona
  validateAnswers(answers: Answer[]): void {
    const seen = new Set<string>();
    let followUps = 0;
    for (const a of answers) {
      if (seen.has(a.questionId)) throw new HttpError(422, 'invalid_answers', `중복된 답변: ${a.questionId}`);
      seen.add(a.questionId);
      if (a.text.length > TEXT_MAX) throw new HttpError(422, 'invalid_answers', `답변은 ${TEXT_MAX}자 이내로 적어 주세요.`);
      const pii = detectPersonalInfo(a.text);
      if (pii.length) {
        throw new HttpError(422, 'personal_info', '개인정보는 페르소나 생성에 필요하지 않아요. 지운 뒤 다시 보내 주세요.', {
          questionId: a.questionId,
          kinds: pii,
        });
      }
      const q = QUESTIONS.find((x) => x.id === a.questionId);
      if (!q) {
        const parent = QUESTIONS.find((x) => x.followUp && `${x.id}_more` === a.questionId);
        if (!parent) throw new HttpError(422, 'invalid_answers', `알 수 없는 질문: ${a.questionId}`);
        followUps += 1;
        continue;
      }
      const valid = new Set(q.choices.map((c) => c.id));
      if (a.choiceIds.some((c) => !valid.has(c))) throw new HttpError(422, 'invalid_answers', `알 수 없는 선택지: ${q.id}`);
      if (q.select === 'single' && a.choiceIds.length !== 1) throw new HttpError(422, 'invalid_answers', `하나를 골라 주세요: ${q.id}`);
      if (q.select === 'multi' && (a.choiceIds.length < 1 || a.choiceIds.length > (q.maxSelect ?? Infinity))) {
        throw new HttpError(422, 'invalid_answers', `선택 개수를 확인해 주세요: ${q.id}`);
      }
      if (q.textRequired && !a.text.trim()) throw new HttpError(422, 'invalid_answers', `답변을 적어 주세요: ${q.id}`);
    }
    if (followUps > MAX_FOLLOW_UPS) throw new HttpError(422, 'follow_up_limit', `꼬리 질문은 최대 ${MAX_FOLLOW_UPS}개예요.`);
    const missing = QUESTIONS.filter((q) => !seen.has(q.id)).map((q) => q.id);
    if (missing.length) throw new HttpError(422, 'invalid_answers', '답하지 않은 질문이 있어요.', { missing });
  }

  async savePersona(user: User, answers: Answer[]) {
    this.validateAnswers(answers);
    const persona = buildPersona(answers);
    await this.store.savePersona(user.id, answers, persona);
    return (await this.store.getPersona(user.id))!;
  }

  // ---------------------------------------------------------------- explore
  async recommendations(user: User, limit = 20) {
    if (!(await this.store.getPersona(user.id))) throw new HttpError(409, 'persona_required', '먼저 페르소나를 만들어 주세요.');
    return this.store.recommend(user.id, limit);
  }

  async swipe(user: User, targetId: string, liked: boolean): Promise<Room | null> {
    const target = await this.store.getUser(targetId);
    if (!target || target.id === user.id) throw new HttpError(404, 'not_found', '프로필을 찾을 수 없어요.');
    await this.store.swipe(user.id, target.id, liked);
    if (!liked) return null;
    const existing = await this.store.findOpenRoom(user.id, target.id);
    if (existing) return existing;
    const room = await this.store.createRoom(user.id, target.id);
    await this.store.addMessage({
      roomId: room.id,
      senderType: 'system',
      phase: 'persona',
      kind: 'notice',
      audienceId: user.id,
      body: '지금은 상대의 AI 페르소나와 대화 중이에요. AI 페르소나는 실제 상대와 다를 수 있어요. 이 대화는 실제 대화를 시작하기 전까지 나만 볼 수 있어요.',
    });
    return (await this.store.getRoom(room.id))!;
  }

  // ---------------------------------------------------------------- rooms
  async requireRoom(user: User, roomId: string): Promise<Room> {
    const room = await this.store.getRoom(roomId);
    if (!room || (room.initiatorId !== user.id && room.partnerId !== user.id)) {
      throw new HttpError(404, 'not_found', '대화방을 찾을 수 없어요.');
    }
    // 실제 대화 전에는 partner에게 방의 존재도 알리지 않는다
    if (room.partnerId === user.id && room.mode !== 'real') throw new HttpError(404, 'not_found', '대화방을 찾을 수 없어요.');
    if (room.closedAt) throw new HttpError(410, 'room_closed', '이미 나간 대화방이에요.');
    return room;
  }

  async messages(user: User, roomId: string) {
    const room = await this.requireRoom(user, roomId);
    return { room, messages: await this.store.visibleMessages(room.id, user.id) };
  }

  async sendMessage(user: User, roomId: string, text: string, confirmPersonalInfo = false): Promise<Message[]> {
    const room = await this.requireRoom(user, roomId);
    const body = text.trim();
    if (!body || body.length > MESSAGE_MAX) throw new HttpError(422, 'invalid_message', `메시지는 1~${MESSAGE_MAX}자로 보내 주세요.`);
    const pii = detectPersonalInfo(body);
    const created: Message[] = [];

    if (room.mode === 'persona') {
      if (room.initiatorId !== user.id) throw new HttpError(403, 'not_initiator', '페르소나와는 상대에게 관심을 보낸 사람만 대화할 수 있어요.');
      if (pii.length) {
        throw new HttpError(422, 'personal_info', 'AI 페르소나에게는 개인정보를 보내지 않아도 돼요.', { kinds: pii });
      }
      if (room.personaTurns >= MAX_PERSONA_TURNS) {
        throw new HttpError(409, 'persona_turn_limit', `모의 대화 ${MAX_PERSONA_TURNS}회를 모두 사용했어요. '대화하기'로 실제 상대와 이어가 보세요.`);
      }
      const profile = await this.profileOf(room.partnerId);
      const history = (await this.store.personaHistory(room.id)).map((m) => ({
        from: m.senderType === 'user' ? ('user' as const) : ('persona' as const),
        text: m.body,
      }));
      const turn = room.personaTurns;

      created.push(await this.store.addMessage({ roomId: room.id, senderType: 'user', senderUserId: user.id, phase: 'persona', body }));

      let reply: string;
      if (isCounselingQuestion(body)) {
        created.push(
          await this.store.addMessage({ roomId: room.id, senderType: 'system', phase: 'persona', kind: 'role', audienceId: user.id, body: ROLE_NOTICE }),
        );
        reply = `저는 ${josa(profile.nickname, '을', '를')} 소개하는 AI 페르소나라서, 잘될 확률이나 관계에 대한 판단은 드릴 수 없어요. 대신 서로 좋아하는 것들 이야기해 볼까요?`;
      } else {
        reply = await this.engine.reply({ profile, history, userText: body, turn });
      }
      if (isCrisisSignal(body)) {
        created.push(
          await this.store.addMessage({ roomId: room.id, senderType: 'system', phase: 'persona', kind: 'role', audienceId: user.id, body: CRISIS_NOTICE }),
        );
      }
      created.push(await this.store.addMessage({ roomId: room.id, senderType: 'persona', phase: 'persona', body: reply }));

      if (turn + 1 >= MAX_PERSONA_TURNS) {
        created.push(
          await this.store.addMessage({
            roomId: room.id,
            senderType: 'system',
            phase: 'persona',
            kind: 'notice',
            audienceId: user.id,
            body: `모의 대화 ${MAX_PERSONA_TURNS}회를 모두 사용했어요. '대화하기'로 실제 상대와 이어가거나, 방을 나가 다음 프로필을 볼 수 있어요.`,
          }),
        );
      }
      // 페르소나 단계 메시지는 본인에게만 전달
      for (const m of created) this.emit({ type: 'message', userId: user.id, roomId: room.id, message: m });
      return created;
    }

    // 실제 대화
    if (pii.length && !confirmPersonalInfo) {
      throw new HttpError(
        409,
        'personal_info_confirm',
        '연락처·주소 같은 정보는 충분히 대화하고 신뢰가 쌓인 뒤에 신중하게 공유해 주세요.',
        { kinds: pii },
      );
    }
    created.push(await this.store.addMessage({ roomId: room.id, senderType: 'user', senderUserId: user.id, phase: 'real', body }));
    if (isCrisisSignal(body)) {
      created.push(
        await this.store.addMessage({ roomId: room.id, senderType: 'system', phase: 'real', kind: 'role', audienceId: user.id, body: CRISIS_NOTICE }),
      );
    }
    await this.broadcast(room, created);
    await this.maybeSimulatePartner(room, user, body);
    return created;
  }

  async startRealChat(user: User, roomId: string): Promise<{ room: Room; messages: Message[] }> {
    const before = await this.requireRoom(user, roomId);
    const room = await this.store.startRealChat(before.id, user.id);
    if (before.mode === 'persona') {
      for (const id of [room.initiatorId, room.partnerId]) this.emit({ type: 'room', userId: id, room });
      const all = await this.store.visibleMessages(room.id, room.partnerId);
      const transition = all.filter((m) => m.kind === 'transition');
      await this.broadcast(room, transition);
      await this.maybeSimulatePartner(room, user, '');
    }
    return { room, messages: await this.store.visibleMessages(room.id, user.id) };
  }

  async leave(user: User, roomId: string) {
    const room = await this.store.getRoom(roomId);
    if (!room || (room.initiatorId !== user.id && room.partnerId !== user.id) || room.closedAt) {
      throw new HttpError(404, 'not_found', '대화방을 찾을 수 없어요.');
    }
    await this.store.closeRoom(room.id, user.id);
  }

  async listRooms(user: User) {
    const rooms = await this.store.listRooms(user.id);
    return rooms.filter((r) => r.initiatorId === user.id || r.mode === 'real');
  }

  // ---------------------------------------------------------------- helpers
  async profileOf(userId: string): Promise<MockProfile> {
    const [user, persona] = await Promise.all([this.store.getUser(userId), this.store.getPersona(userId)]);
    if (!user || !persona) throw new HttpError(404, 'not_found', '상대 프로필을 찾을 수 없어요.');
    const { intro, ...card } = persona;
    return { id: user.id, nickname: user.nickname, animal: user.animal, intro: intro ?? '', persona: card };
  }

  async publicProfile(userId: string) {
    const p = await this.profileOf(userId);
    return { id: p.id, nickname: p.nickname, animal: p.animal, intro: p.intro };
  }

  private emit(e: ServiceEvent) {
    this.events.emit('event', e);
  }

  private async broadcast(room: Room, messages: Message[]) {
    const fresh = (await this.store.getRoom(room.id)) ?? room;
    for (const viewer of [fresh.initiatorId, fresh.partnerId]) {
      for (const m of messages) if (canSee(fresh, m, viewer)) this.emit({ type: 'message', userId: viewer, roomId: room.id, message: m });
    }
  }

  /** 데모: 상대가 가상 프로필이면 실제 상대 응답을 시뮬레이션한다 */
  private async maybeSimulatePartner(room: Room, sender: User, text: string) {
    const otherId = room.initiatorId === sender.id ? room.partnerId : room.initiatorId;
    const other = await this.store.getUser(otherId);
    if (!other?.isMock) return;
    const profile = await this.profileOf(other.id);
    const count = (await this.store.visibleMessages(room.id, other.id)).filter((m) => m.senderUserId === other.id).length;
    const send = async () => {
      try {
        const m = await this.store.addMessage({
          roomId: room.id,
          senderType: 'user',
          senderUserId: other.id,
          phase: 'real',
          body: simulatePartnerReply(profile, text, count),
        });
        await this.broadcast(room, [m]);
      } catch (err) {
        if (!(err instanceof RuleError)) console.warn('[demo] partner reply failed', err);
      }
    };
    const delay = this.options.mockReplyDelayMs ?? 1200;
    if (delay <= 0) await send();
    else setTimeout(send, delay).unref?.();
  }
}
