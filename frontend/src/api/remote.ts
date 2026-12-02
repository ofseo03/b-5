import type { AnimalId, Answer, ChatMessage } from '../types';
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

const TOKEN_KEY = 'b-five:token';

function readToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function writeToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* noop */
  }
}

const toList = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(String).filter(Boolean) : typeof v === 'string' && v.trim() ? [v.trim()] : [];

/**
 * 서버 페르소나 카드(취미·성격·말투·가치관·이상형)를 화면용으로 맞춘다.
 * 카드 작성 에이전트는 섹션을 문자열 하나 또는 배열로 채울 수 있어서 둘 다 받는다.
 */
export function toPersonaView(raw: unknown): PersonaView | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  return {
    personality: toList(p.personality),
    tone: toList(p.tone).join(' '),
    hobbies: toList(p.hobbies),
    values: toList(p.values),
    ideal: toList(p.ideal).join(' '),
    intro: toList(p.intro).join(' '),
  };
}

interface Meta {
  questions: OnboardingQuestion[];
  maxFollowUps: number;
}

type ServerStep =
  | { step: 'question'; nextQuestion: OnboardingQuestion }
  | { step: 'followUp'; followUp: { questionId: string; text: string } }
  | { step: 'done'; persona: unknown };

/** 백엔드 API 클라이언트 (REST + WebSocket) */
export class RemoteApi implements Api {
  readonly mode = 'remote' as const;
  readonly accounts = true;
  private token = readToken();
  private meta: Meta | null = null;
  private followUpsUsed = 0;
  private listeners = new Set<(e: ApiEvent) => void>();
  private ws: WebSocket | null = null;
  private retry = 0;

  constructor(private baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.status === 204) return undefined as T;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = data?.error ?? {};
      throw new ApiError(res.status, e.code ?? 'error', e.message ?? '잠시 후 다시 시도해 주세요.', e.details);
    }
    return data as T;
  }

  async restore(): Promise<Session | null> {
    if (!this.token) return null;
    try {
      const s = await this.req<{ user: Me; persona: unknown }>('GET', '/api/me');
      this.connect();
      return { user: s.user, persona: toPersonaView(s.persona) };
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        this.setToken(null);
        return null;
      }
      throw err;
    }
  }

  private setToken(token: string | null) {
    this.token = token;
    writeToken(token);
  }

  async signUp(nickname: string, animal: AnimalId, password = ''): Promise<Me> {
    const { user, token } = await this.req<{ user: Me; token: string }>('POST', '/api/users', {
      nickname,
      animal,
      password,
    });
    this.setToken(token);
    this.connect();
    return user;
  }

  async login(nickname: string, password: string): Promise<Session> {
    const { token } = await this.req<{ user: Me; token: string }>('POST', '/api/auth/login', { nickname, password });
    this.setToken(token);
    const session = await this.restore();
    if (!session) throw new ApiError(401, 'unauthorized', '다시 로그인해 주세요.');
    return session;
  }

  async changePassword(currentPassword: string, newPassword: string) {
    await this.req('PUT', '/api/me/password', { currentPassword, newPassword });
  }

  private async loadMeta(): Promise<Meta> {
    this.meta ??= await this.req<Meta>('GET', '/api/meta');
    return this.meta;
  }

  /** 서버 응답을 화면용 단계로 바꾼다. 진행률은 질문 id의 순서로 계산한다 */
  private async toStep(s: ServerStep): Promise<OnboardingStep> {
    if (s.step === 'done') {
      this.followUpsUsed = 0;
      return { step: 'done', persona: toPersonaView(s.persona)! };
    }
    const meta = await this.loadMeta();
    const progress = (id: string) => ({
      index: Math.max(0, meta.questions.findIndex((q) => q.id === id.replace(/_more$/, ''))),
      total: meta.questions.length,
      followUpsUsed: this.followUpsUsed,
      maxFollowUps: meta.maxFollowUps,
    });
    if (s.step === 'followUp') {
      return {
        step: 'followUp',
        question: { id: s.followUp.questionId, title: s.followUp.text, textPlaceholder: '조금만 더 자세히 알려 주세요' },
        ...progress(s.followUp.questionId),
      };
    }
    return { step: 'question', question: s.nextQuestion, ...progress(s.nextQuestion.id) };
  }

  async startOnboarding(): Promise<OnboardingStep> {
    const res = await this.req<{
      draft: { followUpsUsed: number } | null;
      nextQuestion?: OnboardingQuestion;
      followUp?: { questionId: string; text: string };
    }>('GET', '/api/me/onboarding');
    this.followUpsUsed = res.draft?.followUpsUsed ?? 0;
    if (res.followUp) {
      // 이미 센 꼬리 질문을 이어서 답하는 중
      this.followUpsUsed = Math.max(0, this.followUpsUsed - 1);
      return this.toStep({ step: 'followUp', followUp: res.followUp });
    }
    if (res.nextQuestion) return this.toStep({ step: 'question', nextQuestion: res.nextQuestion });
    throw new ApiError(409, 'onboarding_done', '온보딩 질문에 모두 답했어요.');
  }

  async answerOnboarding(answer: Answer): Promise<OnboardingStep> {
    const res = await this.req<ServerStep>('POST', '/api/me/onboarding/answer', {
      answer: { questionId: answer.questionId, text: answer.text },
    });
    const step = await this.toStep(res);
    if (res.step === 'followUp') this.followUpsUsed += 1;
    return step;
  }

  async updatePersona(card: PersonaView): Promise<PersonaView> {
    const { persona } = await this.req<{ persona: unknown }>('PUT', '/api/me/persona', card);
    return toPersonaView(persona)!;
  }

  async recommendations(): Promise<RecommendationPage> {
    const res = await this.req<{ items: Recommendation[]; daily?: DailyQuota | null }>('GET', '/api/recommendations');
    return { items: res.items, daily: res.daily ?? null };
  }

  async swipe(targetId: string, liked: boolean): Promise<RoomView | null> {
    return (await this.req<{ room: RoomView | null }>('POST', '/api/swipes', { targetId, liked })).room;
  }

  async resetPassed() {
    await this.req('DELETE', '/api/swipes/passed');
  }

  async listRooms(): Promise<RoomView[]> {
    return (await this.req<{ items: RoomView[] }>('GET', '/api/rooms')).items;
  }

  getRoom(roomId: string) {
    return this.req<{ room: RoomView; messages: ChatMessage[] }>('GET', `/api/rooms/${roomId}`);
  }

  send(roomId: string, text: string, confirmPersonalInfo = false) {
    return this.req<{ room: RoomView; messages: ChatMessage[] }>('POST', `/api/rooms/${roomId}/messages`, {
      text,
      confirmPersonalInfo,
    });
  }

  switchToReal(roomId: string) {
    return this.req<{ room: RoomView; messages: ChatMessage[] }>('POST', `/api/rooms/${roomId}/switch`);
  }

  acceptReal(roomId: string) {
    return this.req<{ room: RoomView; messages: ChatMessage[] }>('POST', `/api/rooms/${roomId}/accept`);
  }

  async declineReal(roomId: string) {
    await this.req('POST', `/api/rooms/${roomId}/decline`);
  }

  async icebreakers(roomId: string): Promise<string[]> {
    return (await this.req<{ items: string[] }>('GET', `/api/rooms/${roomId}/icebreakers`)).items;
  }

  async leave(roomId: string) {
    await this.req('POST', `/api/rooms/${roomId}/leave`);
  }

  async block(targetId: string) {
    await this.req('POST', '/api/blocks', { targetId });
  }

  async listBlocks(): Promise<BlockedProfile[]> {
    return (await this.req<{ items: BlockedProfile[] }>('GET', '/api/blocks')).items;
  }

  async unblock(targetId: string) {
    await this.req('DELETE', `/api/blocks/${targetId}`);
  }

  async report(input: { targetId: string; roomId?: string; reason: string; detail?: string }) {
    await this.req('POST', '/api/reports', input);
  }

  async deleteAll() {
    await this.req('DELETE', '/api/me');
    this.setToken(null);
    this.ws?.close();
    this.ws = null;
  }

  subscribe(listener: (e: ApiEvent) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private connect() {
    if (!this.token || this.ws) return;
    const url = new URL(`${this.baseUrl || location.origin}/ws`);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('token', this.token);
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
    };
    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(String(ev.data));
        if (data.type === 'message' || data.type === 'room') this.listeners.forEach((l) => l(data));
      } catch {
        /* ignore */
      }
    };
    ws.onclose = (ev) => {
      this.ws = null;
      if (ev.code === 4401 || !this.token) return;
      const delay = Math.min(30_000, 1000 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
  }
}
