import { unwrap } from "./request";
import type { ReportReason } from "../data/reportReasons";
import type { SurveyAnswer, SurveyRange, SurveyRole, SurveyStatus, SurveySummary } from "../lib/survey";
import type { AnimalId, Answer, ChatMessage, Gender } from "../types";
import {
  bfiveAcceptRealFn,
  bfiveAdminModerationFn,
  bfiveAdminReportsFn,
  bfiveAnswerOnboardingFn,
  bfiveAnswerRefineFn,
  bfiveBlockFn,
  bfiveChangePasswordFn,
  bfiveSetAgeFn,
  bfiveDeclineRealFn,
  bfiveDeferProfileFn,
  bfiveDeleteMeFn,
  bfiveGetIntroFn,
  bfiveGetMeFn,
  bfiveGetOnboardingFn,
  bfiveGetRefineFn,
  bfiveGetRoomFn,
  bfiveGetSurveyFn,
  bfiveLeaveRoomFn,
  bfiveListBlocksFn,
  bfiveListRoomsFn,
  bfiveLoginFn,
  bfiveNextRefineQuestionFn,
  bfiveRealtimeChannelFn,
  bfiveRecommendationsFn,
  bfiveReportFn,
  bfiveResetPassedFn,
  bfiveSendMessageFn,
  bfiveSetIntroFn,
  bfiveSetOpenerFn,
  bfiveSuggestIntrosFn,
  bfiveSignUpFn,
  bfiveSubmitSurveyFn,
  bfiveSurveySummaryFn,
  bfiveSwipeFn,
  bfiveSwitchToRealFn,
  bfiveUnblockFn,
} from "./bfive.functions";
import {
  ApiError,
  type AdminCursor,
  type AdminModerationPage,
  type AdminReportPage,
  type Api,
  type ApiEvent,
  type BlockedProfile,
  type Me,
  type DailyQuota,
  type OnboardingResult,
  type OnboardingState,
  type RecommendationPage,
  type RefineState,
  type RoomView,
  type Session,
} from "./types";

export * from "./types";

const TOKEN_KEY = "b-five:token";
/** 서버 rooms.ts의 MOCK_ACCEPT_DELAY_MS와 같다 (가상 프로필이 실제 대화 요청을 수락하기까지) */
const MOCK_ACCEPT_DELAY_MS = 2400;

function readToken(): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(TOKEN_KEY) : null;
  } catch {
    return null;
  }
}

function writeToken(token: string | null) {
  try {
    if (typeof localStorage === "undefined") return;
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* noop */
  }
}


class ServerApi implements Api {
  readonly mode = "remote" as const;
  private token: string | null = readToken();
  private listeners = new Set<(e: ApiEvent) => void>();

  // 실시간 갱신 (main의 WebSocket 자리): 내 전용 채널에서 "다시 읽기" 신호를 받는다.
  // 자체 서버의 SSE(/api/bfive/events)로 받는다. EventSource는 끊기면 스스로 다시 연결한다
  private channel: EventSource | null = null;
  /** 연결 시도 번호. 로그아웃·재로그인 뒤 늦게 끝난 예전 시도를 버린다 */
  private connectSeq = 0;
  private connecting = false;
  private joined = false;
  private retry = 0;
  private timers = new Set<number>();
  /** 마지막으로 연 대화방 (다시 연결됐을 때 그 방을 다시 읽게 한다) */
  private lastRoomId: string | null = null;
  private opening: { room: RoomView; messages: ChatMessage[]; at: number } | null = null;
  /** 같은 방의 새 메시지 신호가 겹치면 한 번만 읽는다 */
  private roomFetches = new Map<string, Promise<ChatMessage[]>>();

  private emit(e: ApiEvent) {
    for (const l of this.listeners) l(e);
  }

  private later(fn: () => void, ms: number) {
    if (typeof window === "undefined") return;
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.add(id);
  }

  /** 로그인돼 있으면 실시간 채널에 한 번만 연결한다 (이미 연결됐거나 연결 중이면 아무것도 하지 않는다) */
  private connect() {
    if (typeof window === "undefined" || !this.token || this.channel || this.connecting) return;
    const seq = this.connectSeq;
    const token = this.token;
    this.connecting = true;
    void (async () => {
      try {
        const { topic } = await unwrap(bfiveRealtimeChannelFn({ data: { token } }));
        if (seq !== this.connectSeq || this.token !== token) return;
        const channel = new EventSource(`/api/bfive/events?topic=${encodeURIComponent(topic)}`);
        this.channel = channel;
        channel.addEventListener("ring", (e) => {
          if (this.channel !== channel) return;
          try {
            this.onRing(JSON.parse((e as MessageEvent<string>).data));
          } catch {
            /* 읽을 수 없는 신호는 무시 */
          }
        });
        // 서버가 연결 직후 보내는 신호. 끊겼다 다시 연결됐으면 그 사이 놓친 것을 한 번 다시 읽는다
        channel.addEventListener("ready", () => {
          if (this.channel !== channel) return;
          if (this.joined) this.emit({ type: "sync" });
          this.joined = true;
        });
        channel.onerror = () => {
          if (this.channel !== channel) return;
          // 서버가 연결을 거부해 완전히 닫혔으면(CLOSED) 새 topic을 받아 다시 연결한다
          if (channel.readyState === EventSource.CLOSED) {
            this.channel = null;
            this.later(() => this.connect(), Math.min(30_000, 1000 * 2 ** this.retry++));
          }
        };
        this.retry = 0;
      } catch (err) {
        if (seq !== this.connectSeq) return;
        if (err instanceof ApiError && err.status === 401) return;
        this.later(() => this.connect(), Math.min(30_000, 1000 * 2 ** this.retry++));
      } finally {
        if (seq === this.connectSeq) this.connecting = false;
      }
    })();
  }

  /** 로그아웃·탈퇴·비밀번호 변경: 채널과 대기 중인 타이머를 정리한다 */
  private disconnect() {
    this.connectSeq++;
    this.connecting = false;
    this.joined = false;
    this.retry = 0;
    this.lastRoomId = null;
    this.opening = null;
    this.roomFetches.clear();
    if (typeof window !== "undefined") this.timers.forEach((id) => window.clearTimeout(id));
    this.timers.clear();
    const channel = this.channel;
    this.channel = null;
    channel?.close();
  }

  /** 서버가 보낸 신호. 내용은 없고 방·메시지 id만 있다. 내용은 공개 규칙이 걸린 서버 함수로 다시 읽는다 */
  private onRing(payload: unknown) {
    const p = payload as { type?: unknown; roomId?: unknown; ids?: unknown } | null;
    if (!p || typeof p.roomId !== "string") return;
    const roomId = p.roomId;
    if (p.type === "room") {
      this.emit({ type: "room", roomId });
      return;
    }
    if (p.type !== "message" || !Array.isArray(p.ids)) return;
    const ids = new Set(p.ids.map(String));
    const token = this.token;
    if (!token) return;
    let fetching = this.roomFetches.get(roomId);
    if (!fetching) {
      fetching = (async () => (await unwrap(bfiveGetRoomFn({ data: { token, roomId } }))).messages)();
      this.roomFetches.set(roomId, fetching);
      void fetching.catch(() => {}).finally(() => this.roomFetches.delete(roomId));
    }
    fetching
      .then((messages) => {
        if (this.token !== token) return;
        for (const message of messages) if (ids.has(message.id)) this.emit({ type: "message", roomId, message });
      })
      .catch(() => {
        /* 닫혔거나 볼 수 없는 방: 무시 */
      });
  }

  private requireToken(): string {
    if (!this.token) throw new ApiError(401, "unauthorized", "다시 시작해 주세요.");
    return this.token;
  }

  async restore(): Promise<Session | null> {
    if (!this.token) return null;
    try {
      const res = await unwrap(bfiveGetMeFn({ data: { token: this.token } }));
      this.connect();
      return res.session;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        this.token = null;
        writeToken(null);
        this.disconnect();
        return null;
      }
      throw err;
    }
  }

  async signUp(nickname: string, photo: string, password: string, gender: Gender, age: number): Promise<Me> {
    const res = await unwrap(bfiveSignUpFn({ data: { nickname, photo, password, gender, age } }));
    this.token = res.token;
    writeToken(res.token);
    return res.user;
  }

  async login(nickname: string, password: string): Promise<Session> {
    const res = await unwrap(bfiveLoginFn({ data: { nickname, password } }));
    this.disconnect();
    this.token = res.token;
    writeToken(res.token);
    this.connect();
    return res.session;
  }

  async getOnboarding(): Promise<OnboardingState> {
    return await unwrap(bfiveGetOnboardingFn({ data: { token: this.requireToken() } }));
  }

  async answerOnboarding(answer: Answer): Promise<OnboardingResult> {
    return await unwrap(bfiveAnswerOnboardingFn({ data: { token: this.requireToken(), answer } }));
  }

  async getRefine(): Promise<RefineState> {
    return await unwrap(bfiveGetRefineFn({ data: { token: this.requireToken() } }));
  }

  async nextRefineQuestion(): Promise<RefineState> {
    return await unwrap(bfiveNextRefineQuestionFn({ data: { token: this.requireToken() } }));
  }

  async answerRefine(text: string): Promise<RefineState> {
    return await unwrap(bfiveAnswerRefineFn({ data: { token: this.requireToken(), text } }));
  }

  async setOpener(text: string): Promise<void> {
    await unwrap(bfiveSetOpenerFn({ data: { token: this.requireToken(), text } }));
  }

  async getIntro(): Promise<{ intro: string; saved: boolean }> {
    return await unwrap(bfiveGetIntroFn({ data: { token: this.requireToken() } }));
  }

  async suggestIntros(): Promise<string[]> {
    return await unwrap(bfiveSuggestIntrosFn({ data: { token: this.requireToken() } }));
  }

  async setIntro(text: string): Promise<string> {
    return await unwrap(bfiveSetIntroFn({ data: { token: this.requireToken(), text } }));
  }

  async recommendations(): Promise<RecommendationPage> {
    return await unwrap(bfiveRecommendationsFn({ data: { token: this.requireToken() } }));
  }

  async swipe(targetId: string, liked: boolean): Promise<RoomView | null> {
    const { room, messages } = await unwrap(bfiveSwipeFn({ data: { token: this.requireToken(), targetId, liked } }));
    if (room) this.watchMockConsent(room);
    // 방금 연 방은 첫 화면을 이미 받았다: 대화방이 곧바로 그려지게 한 번만 건네준다
    this.opening = room && messages ? { room, messages, at: Date.now() } : null;
    return room;
  }

  async deferProfile(targetId: string): Promise<DailyQuota> {
    return await unwrap(bfiveDeferProfileFn({ data: { token: this.requireToken(), targetId } }));
  }

  /**
   * 데모: 가상 프로필은 요청을 받고 잠시 뒤 수락한다. 서버에는 타이머가 없어서, 그 시간이 지난 뒤
   * 방을 한 번 읽어 수락을 일으킨다. 화면은 서버가 보내는 실시간 신호로 바뀐다
   * (실시간 연결이 없을 때만 여기서 직접 방을 다시 읽게 한다).
   */
  private watchMockConsent(room: RoomView) {
    if (room.mode !== "persona" || !room.realRequestedAt || !room.partner.isMock) return;
    this.later(() => {
      const token = this.token;
      if (!token) return;
      void bfiveGetRoomFn({ data: { token, roomId: room.id } })
        .catch(() => null)
        .then(() => {
          if (!this.joined && this.token === token) this.emit({ type: "room", roomId: room.id });
        });
    }, MOCK_ACCEPT_DELAY_MS + 300);
  }

  async resetPassed(): Promise<void> {
    await unwrap(bfiveResetPassedFn({ data: { token: this.requireToken() } }));
  }

  async listRooms(): Promise<RoomView[]> {
    return await unwrap(bfiveListRoomsFn({ data: { token: this.requireToken() } }));
  }

  async getRoom(roomId: string): Promise<{ room: RoomView; messages: ChatMessage[] }> {
    this.lastRoomId = roomId;
    const opening = this.opening;
    this.opening = null;
    if (opening && opening.room.id === roomId && Date.now() - opening.at < 10_000) {
      return { room: opening.room, messages: opening.messages };
    }
    return await unwrap(bfiveGetRoomFn({ data: { token: this.requireToken(), roomId } }));
  }

  async send(
    roomId: string,
    text: string,
    phase?: "persona" | "real",
  ): Promise<{ room: RoomView; messages: ChatMessage[] }> {
    return await unwrap(bfiveSendMessageFn({ data: { token: this.requireToken(), roomId, text, ...(phase ? { phase } : {}) } }));
  }

  async switchToReal(roomId: string): Promise<{ room: RoomView; messages: ChatMessage[] }> {
    const res = await unwrap(bfiveSwitchToRealFn({ data: { token: this.requireToken(), roomId } }));
    this.watchMockConsent(res.room);
    return res;
  }

  async acceptReal(roomId: string): Promise<{ room: RoomView; messages: ChatMessage[] }> {
    return await unwrap(bfiveAcceptRealFn({ data: { token: this.requireToken(), roomId } }));
  }

  async declineReal(roomId: string): Promise<void> {
    await unwrap(bfiveDeclineRealFn({ data: { token: this.requireToken(), roomId } }));
  }

  async leave(roomId: string): Promise<void> {
    await unwrap(bfiveLeaveRoomFn({ data: { token: this.requireToken(), roomId } }));
  }

  async setAge(age: number): Promise<Me> {
    const res = await unwrap(bfiveSetAgeFn({ data: { token: this.requireToken(), age } }));
    return res.user;
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    const res = await unwrap(
      bfiveChangePasswordFn({ data: { token: this.requireToken(), currentPassword, newPassword } }),
    );
    // 비밀번호가 바뀌면 채널 이름도 바뀐다: 예전 채널을 정리하고 새 채널로 다시 연결한다
    this.disconnect();
    this.token = res.token;
    writeToken(res.token);
    this.connect();
  }

  async block(targetId: string): Promise<void> {
    await unwrap(bfiveBlockFn({ data: { token: this.requireToken(), targetId } }));
  }

  async report(input: { targetId: string; roomId?: string; reason: ReportReason; detail?: string }): Promise<void> {
    await unwrap(bfiveReportFn({ data: { token: this.requireToken(), ...input } }));
  }

  async listBlocks(): Promise<BlockedProfile[]> {
    return await unwrap(bfiveListBlocksFn({ data: { token: this.requireToken() } }));
  }

  async unblock(targetId: string): Promise<void> {
    await unwrap(bfiveUnblockFn({ data: { token: this.requireToken(), targetId } }));
  }

  async getSurvey(roomId: string): Promise<SurveyStatus> {
    return await unwrap(bfiveGetSurveyFn({ data: { token: this.requireToken(), roomId } }));
  }

  async submitSurvey(roomId: string, answer: SurveyAnswer): Promise<SurveyStatus> {
    return await unwrap(bfiveSubmitSurveyFn({ data: { token: this.requireToken(), roomId, answer } }));
  }

  /** 관리자 설문 결과: 로그인 토큰과 함께 관리자 비밀번호를 보낸다 (서버의 ADMIN_PASSWORD와 비교) */
  async surveySummary(range: SurveyRange, adminPassword = "", role: SurveyRole = "initiator"): Promise<SurveySummary> {
    return await unwrap(bfiveSurveySummaryFn({ data: { token: this.requireToken(), range, adminPassword, role } }));
  }

  async adminReports(adminPassword: string, cursor: AdminCursor | null = null): Promise<AdminReportPage> {
    return await unwrap(bfiveAdminReportsFn({ data: { token: this.requireToken(), adminPassword, cursor } }));
  }

  async adminModeration(adminPassword: string, cursor: AdminCursor | null = null): Promise<AdminModerationPage> {
    return await unwrap(bfiveAdminModerationFn({ data: { token: this.requireToken(), adminPassword, cursor } }));
  }

  logout() {
    // 토큰과 실시간 연결만 끊는다. 서버의 계정·토키는 그대로 남아 다시 로그인할 수 있다
    this.token = null;
    writeToken(null);
    this.disconnect();
  }

  async deleteAll(): Promise<void> {
    if (this.token) {
      await unwrap(bfiveDeleteMeFn({ data: { token: this.token } }));
    }
    this.token = null;
    writeToken(null);
    this.disconnect();
  }

  subscribe(listener: (e: ApiEvent) => void): () => void {
    this.listeners.add(listener);
    this.connect();
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export function createApi(): Api {
  return new ServerApi();
}