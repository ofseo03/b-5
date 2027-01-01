import { isSentence, josa } from "@/bfive/lib/josa";
import { MAX_PERSONA_TURNS } from "@/bfive/lib/personaChat";
import type { AnimalId, ChatMessage, Gender, MockProfile, PersonaCard } from "@/bfive/types";
import type { DailyQuota, PublicProfile, RoomView } from "@/bfive/api/types";
import type { StudyGroup } from "@/bfive/lib/survey";
import { checkModeration } from "./ai";
import { verifyToken } from "./crypto";

export const VALID_ANIMALS: AnimalId[] = [
  "cat", "dog", "rabbit", "fox", "bear", "penguin", "hamster", "otter",
];
export const VALID_GENDERS: Gender[] = ["male", "female"];
export const TEXT_MAX = 200;
export const MESSAGE_MAX = 300;
export const OPENER_MAX = 80;
export const DEFAULT_OPENER = "안녕하세요! 만나서 반가워요 🙂";
export const DAILY_SWIPE_LIMIT = 10;
/** 상태 메시지(한 줄 소개) 최대 길이 (DB personas_intro_length, 화면 lib/intro.ts와 같은 값) */
export const INTRO_MAX = 60;

export class BFiveError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

/** 자체 PostgreSQL 클라이언트 (DATABASE_URL). 서버 함수 안에서만 불러 화면 번들에 DB 코드가 들어가지 않게 한다 */
export async function getDb() {
  const { getPgDb } = await import("./db");
  return getPgDb();
}

export interface UserRow {
  id: string;
  nickname: string;
  animal: string | null;
  gender: string | null;
  photo: string | null;
  /** 가입할 때 받은 만 나이. 이전 가입자·가상 프로필은 null */
  age: number | null;
  is_mock: boolean;
  session_version: number;
  deleted_at: string | null;
}

export interface RoomRow {
  study_group: StudyGroup | null;
  id: string;
  initiator_id: string;
  partner_id: string;
  mode: string;
  persona_turns: number;
  partner_persona_turns: number;
  partner_study_group: StudyGroup | null;
  created_at: string;
  real_requested_at: string | null;
  real_started_at: string | null;
  closed_at: string | null;
  closed_by: string | null;
}

export interface MessageRow {
  id: number;
  room_id: string;
  sender_type: string;
  sender_user_id: string | null;
  persona_user_id: string | null;
  phase: string;
  kind: string | null;
  audience_id: string | null;
  body: string;
  created_at: string;
}

export function introFromCard(card: Pick<PersonaCard, "hobbies">): string {
  const [first, second] = card.hobbies.map((h) => h.trim()).filter(Boolean);
  if (!first) return "";
  if (isSentence(first)) {
    const sentence = /[.!?~]$/.test(first) ? first : `${first}.`;
    return sentence.length > INTRO_MAX ? `${sentence.slice(0, INTRO_MAX - 1)}…` : sentence;
  }
  if (!second || isSentence(second)) return `${josa(first, "을", "를")} 좋아해요.`;
  return `${josa(first, "이랑", "랑")} ${josa(second, "을", "를")} 좋아해요.`;
}

export function kstDay(date = new Date()): string {
  return new Date(date.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function toPersonaCard(row: {
  hobbies: string[];
  personality: string[];
  tone: string;
  values: string[];
  ideal: string;
}): PersonaCard {
  return {
    hobbies: row.hobbies,
    personality: row.personality,
    tone: row.tone,
    values: row.values,
    ideal: row.ideal,
  };
}

export function canSeeRoomRow(room: RoomRow, viewerId: string): boolean {
  if (room.closed_at) return false;
  if (viewerId === room.initiator_id) return true;
  return viewerId === room.partner_id && (room.mode === "real" || room.real_requested_at !== null);
}

/** Which private Toki conversation a message belongs to. */
export function tokiThreadOfRow(room: Pick<RoomRow, "initiator_id" | "partner_id">, msg: Pick<MessageRow, "phase" | "sender_type" | "sender_user_id" | "persona_user_id">): "initiator" | "partner" | null {
  if (msg.phase !== "persona") return null;
  if (msg.sender_type === "user") return msg.sender_user_id === room.partner_id ? "partner" : "initiator";
  if (msg.sender_type === "persona") return msg.persona_user_id === room.initiator_id ? "partner" : "initiator";
  return null;
}

export function canSeeMessageRow(room: RoomRow, msg: MessageRow, viewerId: string): boolean {
  if (viewerId !== room.initiator_id && viewerId !== room.partner_id) return false;
  if (msg.audience_id && msg.audience_id !== viewerId) return false;
  if (room.mode === "real") return true;
  if (tokiThreadOfRow(room, msg) === "partner") return viewerId === room.partner_id;
  return viewerId === room.initiator_id || room.real_requested_at !== null;
}

/**
 * 예전에 방마다 넣었던 시스템 안내. 기록은 그대로 두고, 어느 대화방에서도 불러오지 않는다.
 * 토키 단계의 공개 범위와 학습 안내는 사용법 가이드로 옮겼다 (main에는 아직 이 안내가 있다).
 */
const RETIRED_NOTICES = new Set([
  "지금은 상대의 AI 토키와 대화 중이에요. AI 토키는 실제 상대와 다를 수 있어요. 이 대화는 '대화하기'로 실제 대화를 요청하기 전까지 상대에게 보이지 않아요. 내가 쓴 말에서 드러난 내 이야기는 내 토키가 배워요.",
  "정하기 전에 요청한 상대의 AI 토키와 이야기해 볼 수 있어요. AI 토키는 실제 상대와 다를 수 있어요. 이 대화는 내가 수락하기 전까지 상대에게 보이지 않아요. 내가 쓴 말에서 드러난 내 이야기는 내 토키가 배워요.",
]);

/** 지운 안내의 기록인지. 본문이 같은 사람 메시지는 지우지 않는다 */
export function isRetiredNotice(msg: MessageRow): boolean {
  return msg.sender_type === "system" && RETIRED_NOTICES.has(msg.body);
}

export function toMessageDto(row: MessageRow, viewerId: string): ChatMessage {
  const sender: ChatMessage["sender"] =
    row.sender_type === "user"
      ? row.sender_user_id === viewerId
        ? "me"
        : "partner"
      : (row.sender_type as "persona" | "system");
  const msg: ChatMessage = {
    id: String(row.id),
    sender,
    text: row.body,
    phase: row.phase as "persona" | "real",
    createdAt: new Date(row.created_at).getTime(),
    ownerOnly: Boolean(row.audience_id),
  };
  if (row.sender_type === "persona") msg.personaOf = row.persona_user_id === viewerId ? "me" : "partner";
  if (row.kind === "notice" || row.kind === "role" || row.kind === "transition") {
    msg.kind = row.kind;
  }
  return msg;
}

export function buildRoomView(
  row: RoomRow,
  viewerId: string,
  partner: PublicProfile,
  lastMessage?: ChatMessage | null,
): RoomView {
  const view: RoomView = {
    id: row.id,
    partner,
    role: row.initiator_id === viewerId ? "initiator" : "partner",
    mode: row.mode as "persona" | "real",
    personaTurns: row.persona_turns,
    partnerPersonaTurns: row.partner_id === viewerId || row.mode === "real" ? row.partner_persona_turns : 0,
    maxPersonaTurns: MAX_PERSONA_TURNS,
    createdAt: new Date(row.created_at).getTime(),
    realRequestedAt: row.real_requested_at ? new Date(row.real_requested_at).getTime() : null,
    realStartedAt: row.real_started_at ? new Date(row.real_started_at).getTime() : null,
  };
  if (lastMessage !== undefined) view.lastMessage = lastMessage;
  return view;
}

/**
 * 로그인한 사용자를 확인한다.
 * 연령을 아직 입력하지 않은 이전 가입자는 연령을 넣기 전까지 쓸 수 없다 (allowNoAge: 세션 확인·연령 입력만 허용).
 */
export async function requireUser(
  token: string | null | undefined,
  opts: { allowNoAge?: boolean } = {},
): Promise<UserRow> {
  const parsed = await verifyToken(token);
  if (!parsed) throw new BFiveError(401, "unauthorized", "다시 시작해 주세요.");
  const db = await getDb();
  const { data } = await db
    .from("users")
    .select("id, nickname, animal, gender, photo, age, is_mock, session_version, deleted_at")
    .eq("id", parsed.userId)
    .is("deleted_at", null)
    .maybeSingle();
  if (!data) throw new BFiveError(401, "unauthorized", "다시 시작해 주세요.");
  if (data.session_version !== parsed.version) {
    throw new BFiveError(401, "session_expired", "다른 기기에서 비밀번호가 바뀌어 로그아웃됐어요. 다시 로그인해 주세요.");
  }
  if (data.age == null && !data.is_mock && !opts.allowNoAge) {
    throw new BFiveError(403, "age_required", "나이를 먼저 입력해 주세요.");
  }
  return data as UserRow;
}

export async function getDailyQuota(userId: string): Promise<DailyQuota> {
  const db = await getDb();
  const day = kstDay();
  const { data } = await db
    .from("daily_swipes")
    .select("count")
    .eq("user_id", userId)
    .eq("day", day)
    .maybeSingle();
  const used = data?.count ?? 0;
  return { limit: DAILY_SWIPE_LIMIT, used, remaining: Math.max(0, DAILY_SWIPE_LIMIT - used) };
}

export async function incrementDailySwipe(userId: string): Promise<void> {
  const db = await getDb();
  const day = kstDay();
  const { data, error: readError } = await db
    .from("daily_swipes")
    .select("count")
    .eq("user_id", userId)
    .eq("day", day)
    .maybeSingle();
  if (readError) throw new BFiveError(500, "quota_failed", "남은 프로필 수를 저장하지 못했어요. 다시 시도해 주세요.");
  const { error } = data
    ? await db.from("daily_swipes").update({ count: data.count + 1 }).eq("user_id", userId).eq("day", day)
    : await db.from("daily_swipes").insert({ user_id: userId, day, count: 1 });
  if (error) throw new BFiveError(500, "quota_failed", "남은 프로필 수를 저장하지 못했어요. 다시 시도해 주세요.");
}

export async function isBlockedBetween(a: string, b: string): Promise<boolean> {
  const db = await getDb();
  const { data } = await db
    .from("blocks")
    .select("blocker_id")
    .or(`and(blocker_id.eq.${a},blocked_id.eq.${b}),and(blocker_id.eq.${b},blocked_id.eq.${a})`)
    .limit(1);
  return (data?.length ?? 0) > 0;
}

export async function getPublicProfile(userId: string): Promise<PublicProfile> {
  const db = await getDb();
  const [{ data: u }, { data: p }] = await Promise.all([
    db.from("users").select("id, nickname, animal, photo, age, is_mock").eq("id", userId).maybeSingle(),
    db.from("personas").select("hobbies, intro").eq("user_id", userId).maybeSingle(),
  ]);
  if (!u) throw new BFiveError(404, "not_found", "상대 프로필을 찾을 수 없어요.");
  const intro = p?.intro || (p ? introFromCard({ hobbies: p.hobbies }) : "");
  return { id: u.id, nickname: u.nickname, animal: u.animal as AnimalId | null, photo: u.photo, age: u.age ?? null, intro, isMock: u.is_mock };
}

export async function getMockProfile(userId: string): Promise<MockProfile> {
  const db = await getDb();
  const [{ data: u }, { data: p }] = await Promise.all([
    db.from("users").select("id, nickname, animal, gender, photo").eq("id", userId).maybeSingle(),
    db.from("personas").select("*").eq("user_id", userId).maybeSingle(),
  ]);
  if (!u || !p) throw new BFiveError(404, "not_found", "상대 프로필을 찾을 수 없어요.");
  const card = toPersonaCard(p);
  return {
    id: u.id,
    nickname: u.nickname,
    animal: u.animal as AnimalId | null,
    gender: (u.gender as Gender | null) ?? null,
    photo: u.photo,
    intro: p.intro || introFromCard(card),
    opener: p.opener || DEFAULT_OPENER,
    persona: card,
    // 카드로 줄이기 전의 페르소나 문서 원문 (가상 프로필 일부만). 토키 프롬프트에만 쓰고 화면·응답에는 담지 않는다
    doc: p.persona_doc ?? null,
  };
}

export function fireModeration(
  flag: { userId: string; roomId?: string; messageId?: number; source: "message" | "opener" | "intro" },
  text: string,
): void {
  void checkModeration(text).then(async (res) => {
    if (!res.flagged) return;
    try {
      const db = await getDb();
      await db.from("moderation_flags").insert({
        user_id: flag.userId,
        room_id: flag.roomId ?? null,
        message_id: flag.messageId ?? null,
        source: flag.source,
        categories: res.categories,
      });
    } catch (err) {
      console.warn("[moderation] save failed:", err);
    }
  });
}