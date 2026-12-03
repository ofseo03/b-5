import type { CardEdit } from '../lib/cardEdit';
import type { Answer, AnimalId, ChatMessage, PersonaCard } from '../types';
import {
  ApiError,
  type Api,
  type ApiEvent,
  type BlockedProfile,
  type DailyQuota,
  type RecommendationPage,
  type Me,
  type OnboardingResult,
  type OnboardingState,
  type Recommendation,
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

/** 백엔드 API 클라이언트 (REST + WebSocket) */
export class RemoteApi implements Api {
  readonly mode = 'remote' as const;
  private token = readToken();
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
      const s = await this.req<Session>('GET', '/api/me');
      this.connect();
      return s;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        this.token = null;
        writeToken(null);
        // 다른 기기에서 비밀번호를 바꿔 로그아웃된 경우에는 이유를 화면에 알린다
        if (err.code === 'session_expired') throw err;
        return null;
      }
      throw err;
    }
  }

  async signUp(nickname: string, animal: AnimalId, password: string): Promise<Me> {
    const { user, token } = await this.req<{ user: Me; token: string }>('POST', '/api/users', { nickname, animal, password });
    this.token = token;
    writeToken(token);
    this.connect();
    return user;
  }

  /** 상태 메시지 = 페르소나 카드의 한 줄 소개(intro). 추천 카드에도 보인다 */
  async getStatus(): Promise<string> {
    const me = await this.req<{ persona: (PersonaCard & { intro?: string }) | null }>('GET', '/api/me');
    return me.persona?.intro ?? '';
  }

  async getOnboarding(): Promise<OnboardingState> {
    return this.req<OnboardingState>('GET', '/api/me/onboarding');
  }

  async answerOnboarding(answer: Answer): Promise<OnboardingResult> {
    return this.req<OnboardingResult>('POST', '/api/me/onboarding/answer', { answer });
  }

  async setStatus(text: string): Promise<void> {
    const me = await this.req<{ persona: PersonaCard | null }>('GET', '/api/me');
    if (!me.persona) throw new ApiError(409, 'persona_required', '먼저 페르소나를 만들어 주세요.');
    await this.updatePersona({ ...me.persona, intro: text });
  }

  async updatePersona(card: CardEdit): Promise<CardEdit> {
    const { persona } = await this.req<{ persona: PersonaCard & { intro?: string } }>('PUT', '/api/me/persona', card);
    return { ...persona, intro: persona.intro ?? '' };
  }

  async changePassword(currentPassword: string, newPassword: string) {
    // 다른 기기는 로그아웃되고, 지금 기기는 새 토큰으로 이어간다
    const { token } = await this.req<{ token: string }>('PUT', '/api/me/password', { currentPassword, newPassword });
    this.token = token;
    writeToken(token);
    const old = this.ws;
    this.ws = null;
    old?.close();
    this.connect();
  }

  async login(nickname: string, password: string): Promise<Session> {
    const { token } = await this.req<{ token: string }>('POST', '/api/auth/login', { nickname, password });
    this.token = token;
    writeToken(token);
    this.connect();
    return this.req<Session>('GET', '/api/me');
  }

  async recommendations(): Promise<RecommendationPage> {
    const res = await this.req<{ items: Recommendation[]; daily?: DailyQuota | null }>('GET', '/api/recommendations');
    return { items: res.items, daily: res.daily ?? null };
  }

  async icebreakers(roomId: string): Promise<string[]> {
    return (await this.req<{ items: string[] }>('GET', `/api/rooms/${roomId}/icebreakers`)).items;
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

  async block(targetId: string) {
    await this.req('POST', '/api/blocks', { targetId });
  }

  async report(input: { targetId: string; roomId?: string; reason: string; detail?: string }) {
    await this.req('POST', '/api/reports', input);
  }

  async listBlocks(): Promise<BlockedProfile[]> {
    return (await this.req<{ items: BlockedProfile[] }>('GET', '/api/blocks')).items;
  }

  async unblock(targetId: string) {
    await this.req('DELETE', `/api/blocks/${targetId}`);
  }

  async leave(roomId: string) {
    await this.req('POST', `/api/rooms/${roomId}/leave`);
  }

  async deleteAll() {
    await this.req('DELETE', '/api/me');
    this.token = null;
    writeToken(null);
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
      // 새 토큰으로 바꿔 연결한 뒤 닫힌 예전 연결은 무시한다
      if (this.ws !== ws) return;
      this.ws = null;
      if (ev.code === 4401 || !this.token) return;
      const delay = Math.min(30_000, 1000 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
  }
}
