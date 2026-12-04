import type { Answer, AnimalId, ChatMessage } from '../types';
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

  async getStatus(): Promise<string> {
    // 서버에 상태 메시지 엔드포인트가 아직 없다
    return '';
  }

  async getOnboarding(): Promise<OnboardingState> {
    return this.req<OnboardingState>('GET', '/api/me/onboarding');
  }

  async answerOnboarding(answer: Answer): Promise<OnboardingResult> {
    return this.req<OnboardingResult>('POST', '/api/me/onboarding/answer', { answer });
  }

  async setStatus(_text: string): Promise<void> {
    throw new ApiError(501, 'status_unsupported', '상태 메시지는 아직 서버에서 지원하지 않아요.');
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
      this.ws = null;
      if (ev.code === 4401 || !this.token) return;
      const delay = Math.min(30_000, 1000 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
  }
}
