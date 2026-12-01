// b-5 백엔드 API 호출. 모든 화면은 여기 있는 함수만 사용한다.
//
// 백엔드 계약(backend/README.md):
// - 인증: POST /api/users·/api/auth/login 이 돌려주는 토큰을 `Authorization: Bearer <token>`으로 보낸다.
// - 오류: { error: { code, message, details? } }
// - id는 UUID 문자열, 시각은 밀리초 숫자.
// 이 파일은 백엔드 응답(Raw*)을 화면용 타입(lib/types.ts)으로 바꾸는 역할도 한다.
import type {
  AnimalId,
  FeedCard,
  InterviewQuestion,
  InterviewState,
  Me,
  Message,
  MessageAuthor,
  Meta,
  Persona,
  RoomDetail,
  RoomRole,
  RoomSummary,
} from "./types";

// ---------------------------------------------------------------------------
// 연결 설정
// ---------------------------------------------------------------------------

/**
 * 백엔드 주소. 비워 두면 같은 주소로 요청한다(개발 중에는 vite.config.ts의 프록시가 8787번으로 넘긴다).
 * 프론트와 백엔드를 다른 주소에 둘 때만 VITE_API_URL을 설정한다. 예) https://api.example.com
 */
export const API_BASE: string = ((import.meta.env?.VITE_API_URL as string | undefined) ?? "").replace(/\/$/, "");

const TOKEN_KEY = "b-five:token";

/** 저장된 로그인 토큰. 사생활 보호 모드 등으로 저장소를 못 쓰면 null */
export function getToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function setToken(token: string | null): void {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* 저장소를 못 쓰면 이번 탭에서만 로그인이 유지되지 않는다 */
  }
}

/** 토큰이 바뀔 때(로그인·로그아웃) 실시간 연결이 다시 붙을 수 있도록 알려 준다 */
const tokenListeners = new Set<(token: string | null) => void>();
export function onTokenChange(listener: (token: string | null) => void): () => void {
  tokenListeners.add(listener);
  return () => tokenListeners.delete(listener);
}
function changeToken(token: string | null): void {
  setToken(token);
  tokenListeners.forEach((fn) => fn(token));
}

// ---------------------------------------------------------------------------
// 오류
// ---------------------------------------------------------------------------

/** 백엔드 오류 code → 가입 화면에서 오류를 표시할 입력칸 */
const FIELD_OF_CODE: Record<string, string> = {
  invalid_nickname: "nickname",
  nickname_taken: "nickname",
  invalid_password: "password",
  invalid_animal: "animal",
};

export class ApiError extends Error {
  status: number;
  code: string;
  details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }

  /** 입력칸별 오류 문구 (가입 화면에서 해당 칸 아래에 보여 준다) */
  get fields(): Record<string, string> {
    const field = FIELD_OF_CODE[this.code];
    return field ? { [field]: this.message } : {};
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "문제가 생겼어요. 잠시 후 다시 시도해 주세요.";
}

type Method = "GET" | "POST" | "PUT" | "DELETE";

async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "network", "네트워크에 연결할 수 없어요. 인터넷 연결을 확인해 주세요.");
  }
  // 나가기·삭제 등은 204(본문 없음)로 끝난다
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string; details?: unknown } } | null;
  if (!res.ok) {
    // 토큰이 만료됐거나 서버가 다시 시작돼 사용자가 사라진 경우: 저장된 토큰을 지워 로그인 화면으로 보낸다
    if (res.status === 401 && token) changeToken(null);
    const err = data?.error ?? {};
    throw new ApiError(res.status, err.code ?? "unknown", err.message ?? "문제가 생겼어요. 잠시 후 다시 시도해 주세요.", err.details);
  }
  return data as T;
}

// ---------------------------------------------------------------------------
// 백엔드 응답 모양 (backend/src/serialize.ts)
// ---------------------------------------------------------------------------

interface RawUser {
  id: string;
  nickname: string;
  animal: AnimalId;
}

interface RawQuestion {
  id: string;
  title: string;
  helper?: string;
  textPlaceholder?: string;
}

interface RawFollowUp {
  questionId: string;
  text: string;
}

interface RawMeta {
  animals: { id: AnimalId; emoji: string; name: string; color: string }[];
  questions: RawQuestion[];
  maxFollowUps: number;
  maxPersonaTurns: number;
}

export interface RawMessage {
  id: string;
  roomId: string;
  sender: "me" | "partner" | "persona" | "system";
  text: string;
  phase: "persona" | "real";
  kind?: "notice" | "role" | "transition";
  ownerOnly: boolean;
  createdAt: number;
}

interface RawRoom {
  id: string;
  partner: { id: string; nickname: string; animal: AnimalId; intro: string };
  role: "initiator" | "partner";
  mode: "persona" | "real";
  personaTurns: number;
  maxPersonaTurns: number;
  createdAt: number;
  realStartedAt: number | null;
  lastMessage?: RawMessage | null;
}

interface RawRecommendation {
  profile: { id: string; nickname: string; animal: AnimalId; intro: string; isMock: boolean };
  score: number;
  scoreNote: string;
  common: string[];
  different: string[];
}

// ---------------------------------------------------------------------------
// 응답 → 화면 타입 변환 (테스트: src/lib/__tests__/api.test.ts)
// ---------------------------------------------------------------------------

const iso = (ms: number) => new Date(ms).toISOString();

/** 백엔드 role(initiator/partner) → 화면 role(owner/target) */
export function toRole(role: RawRoom["role"]): RoomRole {
  return role === "initiator" ? "owner" : "target";
}

/**
 * 메시지 변환. 백엔드는 페르소나 메시지를 'persona' 하나로 보내므로,
 * 보는 사람이 owner면 상대의 페르소나, target이면 내 페르소나가 한 말로 표시한다.
 */
export function toMessage(m: RawMessage, viewerRole: RoomRole): Message {
  let author: MessageAuthor;
  if (m.sender === "persona") author = viewerRole === "owner" ? "partner_persona" : "my_persona";
  else author = m.sender;
  return {
    id: m.id,
    room_id: m.roomId,
    phase: m.phase,
    author,
    content: m.text,
    kind: m.kind ?? null,
    owner_only: m.ownerOnly,
    created_at: iso(m.createdAt),
  };
}

export function toRoom(r: RawRoom): RoomDetail {
  const role = toRole(r.role);
  const last = r.lastMessage ? toMessage(r.lastMessage, role) : null;
  const status = r.mode === "real" ? "active" : "persona";
  const updatedMs = Math.max(r.createdAt, r.realStartedAt ?? 0, r.lastMessage?.createdAt ?? 0);
  return {
    id: r.id,
    status,
    role,
    partner: { id: r.partner.id, nickname: r.partner.nickname, animal: r.partner.animal },
    persona_turns_used: r.personaTurns,
    persona_turn_limit: r.maxPersonaTurns,
    last_message: last,
    created_at: iso(r.createdAt),
    updated_at: iso(updatedMs),
    // 페르소나에게는 관심(Yes)을 보낸 사람만, 최대 횟수까지 보낼 수 있다 (백엔드 service.sendMessage와 같은 규칙)
    can_send: status === "active" || (role === "owner" && r.personaTurns < r.maxPersonaTurns),
    // '대화하기'는 페르소나 대화 중 항상 누를 수 있다 (횟수를 다 써도)
    can_switch: status === "persona" && role === "owner",
  };
}

/**
 * 페르소나 카드 정리. 백엔드 카드 작성 에이전트는 '성격'을 문자열 하나로 쓰도록 지시받는데(cardWriter.ts SECTION_SPEC),
 * 카드 타입은 배열이라 메모리 저장소에서는 문자열이 그대로 올 수 있다. 화면에서는 항상 배열로 다룬다.
 */
export function normalizePersona(p: Persona | null | undefined): Persona | null {
  if (!p) return null;
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).filter(Boolean) : typeof v === "string" && v.trim() ? [v.trim()] : []);
  const text = (v: unknown): string => (Array.isArray(v) ? v.join(", ") : typeof v === "string" ? v : "");
  return { hobbies: list(p.hobbies), personality: list(p.personality), tone: text(p.tone), values: list(p.values), ideal: text(p.ideal) };
}

export function toFeedCard(r: RawRecommendation): FeedCard {
  return {
    user: { id: r.profile.id, nickname: r.profile.nickname, animal: r.profile.animal, intro: r.profile.intro, is_mock: r.profile.isMock },
    match_rate: Math.round(r.score),
    match_note: r.scoreNote,
    common_keywords: r.common,
    different_keywords: r.different,
  };
}

// ---------------------------------------------------------------------------
// 가입 질문 진행 상태
// 백엔드는 "다음 질문/꼬리 질문" 하나만 알려 준다. 화면에 필요한 진행률·지난 답변은 여기서 모은다.
// ---------------------------------------------------------------------------

interface InterviewMemory {
  questions: RawQuestion[];
  maxFollowUps: number;
  current: InterviewQuestion | null;
  answeredMain: number;
  followUpsUsed: number;
  history: InterviewState["history"];
  /** 마지막 답까지 보내 만들어진 카드 (결과 화면에서 보여 준다) */
  donePersona: Persona | null;
  /** 이미 페르소나가 있는데 '다시 하기'를 눌렀는지 */
  restarting: boolean;
}

const interview: InterviewMemory = {
  questions: [],
  maxFollowUps: 2,
  current: null,
  answeredMain: 0,
  followUpsUsed: 0,
  history: [],
  donePersona: null,
  restarting: false,
};

function mainQuestion(q: RawQuestion, number: number): InterviewQuestion {
  return { key: q.id, text: q.title, hint: q.textPlaceholder ?? "", helper: q.helper ?? "", is_followup: false, number };
}

function followUpQuestion(f: RawFollowUp, number: number): InterviewQuestion {
  return { key: f.questionId, text: f.text, hint: "", helper: "", is_followup: true, number };
}

function interviewState(status: InterviewState["status"]): InterviewState {
  return {
    status,
    question: status === "in_progress" ? interview.current : null,
    progress: { answered: interview.answeredMain, total: interview.questions.length },
    history: [...interview.history],
    followups_left: Math.max(0, interview.maxFollowUps - interview.followUpsUsed),
  };
}

async function loadMeta(): Promise<RawMeta> {
  const meta = await request<RawMeta>("GET", "/api/meta");
  interview.questions = meta.questions;
  interview.maxFollowUps = meta.maxFollowUps;
  return meta;
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

async function fetchMe(): Promise<{ me: Me; persona: Persona | null }> {
  const res = await request<{ user: RawUser; persona: Persona | null }>("GET", "/api/me");
  return { me: { ...res.user, persona_ready: Boolean(res.persona) }, persona: normalizePersona(res.persona) };
}

export const api = {
  // 공통
  async meta(): Promise<Meta> {
    const m = await loadMeta();
    return {
      animals: m.animals.map((a) => ({ id: a.id, label: a.name })),
      questions_total: m.questions.length,
      max_follow_ups: m.maxFollowUps,
      persona_turn_limit: m.maxPersonaTurns,
    };
  },

  // 계정 -------------------------------------------------------------------
  /** 저장된 토큰으로 내 정보를 불러온다. 토큰이 없으면 401과 같은 취급 */
  async me(): Promise<{ me: Me }> {
    if (!getToken()) throw new ApiError(401, "unauthorized", "로그인이 필요해요.");
    return { me: (await fetchMe()).me };
  },

  /** 가입: 닉네임(2~10자) · 동물 캐릭터 · 숫자 비밀번호(6자 이상)만 받는다 */
  async signup(body: { nickname: string; animal: AnimalId; password: string }): Promise<{ me: Me }> {
    const res = await request<{ user: RawUser; token: string }>("POST", "/api/users", body);
    changeToken(res.token);
    return { me: { ...res.user, persona_ready: false } };
  },

  async login(nickname: string, password: string): Promise<{ me: Me }> {
    const res = await request<{ user: RawUser; token: string }>("POST", "/api/auth/login", { nickname, password });
    changeToken(res.token);
    return { me: (await fetchMe()).me };
  },

  /** 백엔드 토큰은 서버에 세션이 없으므로 이 기기에서 지우면 로그아웃이다 */
  async logout(): Promise<void> {
    changeToken(null);
  },

  /** 내 데이터(답변·페르소나·대화방) 모두 삭제 */
  async deleteAccount(): Promise<void> {
    await request("DELETE", "/api/me");
    changeToken(null);
  },

  // 가입 질문 ---------------------------------------------------------------
  /** 지금 답할 질문을 불러온다 (GET /api/me/onboarding) */
  async onboarding(): Promise<InterviewState> {
    const [, res, mine] = await Promise.all([
      loadMeta(),
      request<{
        draft: { answered: string[]; followUpsUsed: number } | null;
        followUp?: RawFollowUp;
        nextQuestion?: RawQuestion;
      }>("GET", "/api/me/onboarding"),
      fetchMe(),
    ]);
    // 이미 페르소나가 있고 진행 중인 초안도 없으면 '다 마쳤어요' 화면
    if (!res.draft && mine.persona && !interview.restarting) return interviewState("completed");
    // 모든 질문에 답했는데 카드가 저장되지 않은 상태 (서버에서 카드 저장이 실패한 경우).
    // '다 마쳤어요'로 보내면 페르소나가 없어 다시 이 화면으로 돌아오므로, 오류로 알린다
    if (res.draft && !res.followUp && !res.nextQuestion && !mine.persona) {
      throw new ApiError(409, "persona_not_saved", "답변은 모두 받았지만 페르소나 카드를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.");
    }

    const answered = res.draft?.answered ?? [];
    interview.answeredMain = answered.filter((id) => !id.endsWith("_more")).length;
    interview.followUpsUsed = res.draft?.followUpsUsed ?? 0;
    if (!res.draft) interview.history = [];
    if (res.followUp) {
      // 꼬리 질문은 방금 답한 메인 질문과 같은 번호로 보여 준다
      interview.current = followUpQuestion(res.followUp, interview.answeredMain);
    } else if (res.nextQuestion) {
      interview.current = mainQuestion(res.nextQuestion, interview.answeredMain + 1);
    } else {
      interview.current = null;
    }
    return interviewState(interview.current ? "in_progress" : "completed");
  },

  /** 지금 질문에 답한다. 백엔드가 꼬리 질문·다음 질문·완성 중 하나를 돌려준다 */
  async answer(text: string): Promise<InterviewState> {
    const current = interview.current;
    if (!current) throw new ApiError(409, "no_question", "답할 질문이 없어요. 화면을 새로 고쳐 주세요.");
    const res = await request<
      | { step: "followUp"; followUp: RawFollowUp }
      | { step: "question"; nextQuestion: RawQuestion }
      | { step: "done"; persona: Persona }
    >("POST", "/api/me/onboarding/answer", { answer: { questionId: current.key, text } });

    interview.history.push({ question: current.text, answer: text, is_followup: current.is_followup });
    if (!current.is_followup) interview.answeredMain += 1;

    if (res.step === "followUp") {
      interview.followUpsUsed += 1;
      interview.current = followUpQuestion(res.followUp, current.number);
      return interviewState("in_progress");
    }
    if (res.step === "question") {
      interview.current = mainQuestion(res.nextQuestion, interview.answeredMain + 1);
      return interviewState("in_progress");
    }
    interview.current = null;
    interview.donePersona = normalizePersona(res.persona);
    interview.restarting = false;
    return interviewState("ready");
  },

  /** 다시 하기: 백엔드는 초안이 없으면 첫 질문부터 받으므로, 화면 상태만 처음으로 돌린다 */
  async restartOnboarding(): Promise<InterviewState> {
    interview.restarting = true;
    interview.history = [];
    interview.donePersona = null;
    return api.onboarding();
  },

  /** 완성된 카드를 돌려준다 (카드는 마지막 답을 보낼 때 이미 저장돼 있다) */
  async completeOnboarding(): Promise<{ persona: Persona; me: Me }> {
    const mine = await fetchMe();
    const persona = mine.persona ?? interview.donePersona;
    if (!persona) throw new ApiError(409, "persona_required", "페르소나가 아직 없어요. 가입 질문을 마쳐 주세요.");
    interview.donePersona = null;
    return { persona, me: mine.me };
  },

  // 내 페르소나 ---------------------------------------------------------------
  async persona(): Promise<{ persona: Persona | null; me: Me }> {
    const mine = await fetchMe();
    return { persona: mine.persona, me: mine.me };
  },

  // 추천 -----------------------------------------------------------------------
  /** 키워드 일치도 순 추천 (Yes/No를 고른 사람은 빠진다) */
  async feed(): Promise<{ cards: FeedCard[] }> {
    const res = await request<{ items: RawRecommendation[] }>("GET", "/api/recommendations");
    return { cards: res.items.map(toFeedCard) };
  },

  /** Yes면 페르소나 대화방이 만들어져 room_id가 온다 */
  async swipe(targetId: string, decision: "yes" | "no"): Promise<{ room_id: string | null }> {
    const res = await request<{ room: RawRoom | null }>("POST", "/api/swipes", { targetId, liked: decision === "yes" });
    return { room_id: res.room?.id ?? null };
  },

  /** No로 넘긴 프로필을 다시 추천에 넣는다 */
  async resetPassed(): Promise<void> {
    await request("DELETE", "/api/swipes/passed");
  },

  // 대화방 ---------------------------------------------------------------------
  /** 내 대화방 목록. 상대는 실제 대화가 시작된 방만 보인다 (공개 규칙) */
  async rooms(): Promise<{ rooms: RoomSummary[] }> {
    const res = await request<{ items: RawRoom[] }>("GET", "/api/rooms");
    const rooms = res.items.map(toRoom).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return { rooms };
  },

  /** 방 정보와, 공개 규칙을 적용한 메시지 */
  async room(id: string): Promise<{ room: RoomDetail; messages: Message[] }> {
    const res = await request<{ room: RawRoom; messages: RawMessage[] }>("GET", `/api/rooms/${encodeURIComponent(id)}`);
    const room = toRoom(res.room);
    return { room, messages: res.messages.map((m) => toMessage(m, room.role)) };
  },

  /** 메시지 보내기. 페르소나 단계면 페르소나 답장까지 함께 온다 */
  async send(id: string, content: string): Promise<{ room: RoomDetail; messages: Message[] }> {
    const res = await request<{ room: RawRoom; messages: RawMessage[] }>("POST", `/api/rooms/${encodeURIComponent(id)}/messages`, { text: content });
    const room = toRoom(res.room);
    return { room, messages: res.messages.map((m) => toMessage(m, room.role)) };
  },

  /** '대화하기': 새 방을 만들지 않고 같은 방에서 실제 대화로 바꾼다 */
  async switchToReal(id: string): Promise<{ room: RoomDetail; messages: Message[] }> {
    const res = await request<{ room: RawRoom; messages: RawMessage[] }>("POST", `/api/rooms/${encodeURIComponent(id)}/switch`);
    const room = toRoom(res.room);
    return { room, messages: res.messages.map((m) => toMessage(m, room.role)) };
  },

  async leave(id: string): Promise<void> {
    await request("POST", `/api/rooms/${encodeURIComponent(id)}/leave`);
  },
};
