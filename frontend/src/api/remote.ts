import type { SurveyAnswer, SurveyRange, SurveyRole, SurveyStatus, SurveySummary } from '../lib/survey';
import type { Answer, ChatMessage, Gender } from '../types';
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
  type RefineState,
  type RoomView,
  type Session,
} from './types';

const TOKEN_KEY = 'b-five:token';
/** 서버에 닿지 못했을 때 보여 주는 말 */
export const NETWORK_ERROR_MESSAGE = '연결이 불안정해요. 인터넷을 확인하고 잠시 뒤 다시 해 주세요.';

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
  /** 실시간 연결이 끊긴 적이 있는지 (다시 이어지면 화면을 새로 불러오게 알린다) */
  private dropped = false;
  /** 이 기기에서 비밀번호를 바꾸는 중 (서버가 예전 연결을 끊어도 로그아웃으로 보지 않는다) */
  private rotating = false;

  constructor(private baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  private async req<T>(method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
          ...extraHeaders,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      // 인터넷이 끊겼거나 서버에 닿지 못했다: 브라우저의 영어 오류 대신 우리 말로 알린다
      throw new ApiError(0, 'network', NETWORK_ERROR_MESSAGE);
    }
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

  async signUp(nickname: string, photo: string, password: string, gender: Gender): Promise<Me> {
    const { user, token } = await this.req<{ user: Me; token: string }>('POST', '/api/users', { nickname, photo, password, gender });
    this.token = token;
    writeToken(token);
    this.connect();
    return user;
  }

  async getOnboarding(): Promise<OnboardingState> {
    return this.req<OnboardingState>('GET', '/api/me/onboarding');
  }

  async answerOnboarding(answer: Answer): Promise<OnboardingResult> {
    return this.req<OnboardingResult>('POST', '/api/me/onboarding/answer', { answer });
  }

  getRefine(): Promise<RefineState> {
    return this.req<RefineState>('GET', '/api/me/refine');
  }

  nextRefineQuestion(): Promise<RefineState> {
    return this.req<RefineState>('POST', '/api/me/refine/question');
  }

  answerRefine(text: string): Promise<RefineState> {
    return this.req<RefineState>('POST', '/api/me/refine/answer', { text });
  }

  async changePassword(currentPassword: string, newPassword: string) {
    // 다른 기기는 로그아웃되고, 지금 기기는 새 토큰으로 이어간다
    this.rotating = true;
    try {
      const { token } = await this.req<{ token: string }>('PUT', '/api/me/password', { currentPassword, newPassword });
      this.token = token;
      writeToken(token);
      const old = this.ws;
      this.ws = null;
      old?.close();
      this.connect();
    } finally {
      this.rotating = false;
    }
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

  async setOpener(text: string): Promise<void> {
    await this.req('PUT', '/api/me/opener', { text });
  }

  async getIntro(): Promise<{ intro: string; saved: boolean }> {
    return this.req<{ intro: string; saved: boolean }>('GET', '/api/me/intro');
  }

  async suggestIntros(): Promise<string[]> {
    return (await this.req<{ suggestions: string[] }>('POST', '/api/me/intro/suggestions')).suggestions;
  }

  async setIntro(text: string): Promise<string> {
    return (await this.req<{ intro: string }>('PUT', '/api/me/intro', { text })).intro;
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

  send(roomId: string, text: string, phase?: 'persona' | 'real') {
    return this.req<{ room: RoomView; messages: ChatMessage[] }>('POST', `/api/rooms/${roomId}/messages`, phase ? { text, phase } : { text });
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

  async getSurvey(roomId: string): Promise<SurveyStatus> {
    return this.req<SurveyStatus>('GET', `/api/rooms/${roomId}/survey`);
  }

  async submitSurvey(roomId: string, answer: SurveyAnswer): Promise<SurveyStatus> {
    return this.req<SurveyStatus>('POST', `/api/rooms/${roomId}/survey`, answer);
  }

  /** 관리자 설문 결과: 로그인 토큰과 함께 관리자 비밀번호를 X-Admin-Password 헤더로 보낸다 */
  async surveySummary(range: SurveyRange, adminPassword = '', role: SurveyRole = 'initiator'): Promise<SurveySummary> {
    return this.req<SurveySummary>('GET', `/api/admin/survey/summary?range=${range}&role=${role}`, undefined, { 'X-Admin-Password': adminPassword });
  }

  async leave(roomId: string) {
    await this.req('POST', `/api/rooms/${roomId}/leave`);
  }

  logout() {
    // 토큰과 실시간 연결만 끊는다. 서버의 계정·토키는 그대로 남아 다시 로그인할 수 있다
    this.token = null;
    writeToken(null);
    this.ws?.close();
    this.ws = null;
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
      // 끊겼다가 다시 이어졌으면, 그사이 놓친 메시지·요청을 화면이 다시 불러오게 한다
      if (this.dropped) {
        this.dropped = false;
        this.listeners.forEach((l) => l({ type: 'sync' }));
      }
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
      if (!this.token) return;
      if (ev.code === 4401) {
        // 서버가 이 로그인을 끊었다 (다른 기기에서 비밀번호 변경·탈퇴). 화면이 다시 불러오다 401을 받고 로그인 화면으로 간다
        if (!this.rotating) this.listeners.forEach((l) => l({ type: 'sync' }));
        return;
      }
      this.dropped = true;
      const delay = Math.min(30_000, 1000 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
  }
}
