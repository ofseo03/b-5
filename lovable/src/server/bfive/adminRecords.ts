import type {
  AdminCursor,
  AdminModerationPage,
  AdminReportPage,
} from "@/bfive/api/types";
import { BFiveError, getDb } from "./helpers";
import { requireAdmin } from "./survey";

const PAGE_SIZE = 50;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Db = Awaited<ReturnType<typeof getDb>>;
type CursorRow = { id: string | number; created_at: string };

function readFailed(): BFiveError {
  return new BFiveError(500, "admin_read_failed", "기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.");
}

function normalizeCursor(cursor: AdminCursor | null, kind: "reports" | "moderation"): AdminCursor | null {
  if (!cursor) return null;
  const date = new Date(cursor.createdAt);
  const validId = kind === "reports" ? UUID_PATTERN.test(cursor.id) : /^[1-9]\d*$/.test(cursor.id);
  if (Number.isNaN(date.getTime()) || !validId) {
    throw new BFiveError(422, "invalid_cursor", "기록을 더 불러올 수 없어요. 새로고침해 주세요.");
  }
  // DB의 시간은 마이크로초까지 있다. toISOString()으로 밀리초까지 자르면 같은 밀리초에 생긴 기록을 건너뛰므로
  // 형식만 확인하고 받은 문자열을 그대로 쓴다 (값은 쿼리 매개변수로 들어간다)
  if (!ISO_TIMESTAMP.test(cursor.createdAt)) {
    throw new BFiveError(422, "invalid_cursor", "기록을 더 불러올 수 없어요. 새로고침해 주세요.");
  }
  return { createdAt: cursor.createdAt, id: cursor.id };
}

/** DB가 돌려주는 ISO 시간 형식 (예: 2027-01-01T05:50:12.123456+00:00) */
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

function cursorFilter(cursor: AdminCursor): string {
  return `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`;
}

function nextCursor(rows: CursorRow[]): AdminCursor | null {
  if (rows.length <= PAGE_SIZE) return null;
  const last = rows[PAGE_SIZE - 1];
  return last ? { createdAt: last.created_at, id: String(last.id) } : null;
}

async function nicknameMap(db: Db, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const { data, error } = await db.from("users").select("id, nickname").in("id", unique);
  if (error) throw readFailed();
  return new Map((data ?? []).map((user) => [user.id, user.nickname]));
}

/** 관리자 신고 내역: 최신 50건과 이전 기록을 이어서 읽는다. */
export async function adminReports(
  token: string | null | undefined,
  given: string,
  cursor: AdminCursor | null = null,
): Promise<AdminReportPage> {
  await requireAdmin(token, given);
  const after = normalizeCursor(cursor, "reports");
  const db = await getDb();
  let query = db
    .from("reports")
    .select("id, created_at, reason, detail, status, reporter_id, target_id, room_id")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(PAGE_SIZE + 1);
  if (after) query = query.or(cursorFilter(after));
  const [{ data, error }, { count, error: countError }] = await Promise.all([
    query,
    db.from("reports").select("id", { count: "exact", head: true }),
  ]);
  if (error || countError) throw readFailed();
  const rows = data ?? [];
  const pageRows = rows.slice(0, PAGE_SIZE);
  const names = await nicknameMap(
    db,
    pageRows.flatMap((row) => [row.reporter_id, row.target_id].filter((id): id is string => id !== null)),
  );
  return {
    items: pageRows.map((row) => ({
      id: row.id,
      createdAt: new Date(row.created_at).getTime(),
      reason: row.reason,
      detail: row.detail,
      status: row.status,
      reporterNickname: row.reporter_id ? names.get(row.reporter_id) ?? "알 수 없음" : "기록 없음",
      targetNickname: row.target_id ? names.get(row.target_id) ?? "알 수 없음" : "기록 없음",
      roomId: row.room_id,
    })),
    nextCursor: nextCursor(rows),
    total: count ?? 0,
  };
}

/** 관리자 자동 감지 기록: 감지된 메시지의 원문만 함께 읽는다. */
export async function adminModeration(
  token: string | null | undefined,
  given: string,
  cursor: AdminCursor | null = null,
): Promise<AdminModerationPage> {
  await requireAdmin(token, given);
  const after = normalizeCursor(cursor, "moderation");
  const db = await getDb();
  let query = db
    .from("moderation_flags")
    .select("id, created_at, user_id, room_id, message_id, source, categories")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(PAGE_SIZE + 1);
  if (after) query = query.or(cursorFilter(after));
  const [{ data, error }, { count, error: countError }] = await Promise.all([
    query,
    db.from("moderation_flags").select("id", { count: "exact", head: true }),
  ]);
  if (error || countError) throw readFailed();
  const rows = data ?? [];
  const pageRows = rows.slice(0, PAGE_SIZE);
  const messageIds = pageRows.map((row) => row.message_id).filter((id): id is number => id !== null);
  const [names, messages] = await Promise.all([
    nicknameMap(db, pageRows.map((row) => row.user_id)),
    messageIds.length === 0
      ? Promise.resolve(new Map<number, string>())
      : db.from("messages").select("id, body").in("id", messageIds).then((result) => {
          if (result.error) throw readFailed();
          return new Map((result.data ?? []).map((message) => [message.id, message.body]));
        }),
  ]);
  return {
    items: pageRows.map((row) => ({
      id: String(row.id),
      createdAt: new Date(row.created_at).getTime(),
      userNickname: names.get(row.user_id) ?? "알 수 없음",
      roomId: row.room_id,
      messageId: row.message_id === null ? null : String(row.message_id),
      source: row.source,
      categories: row.categories,
      messageBody: row.message_id === null ? null : messages.get(row.message_id) ?? null,
    })),
    nextCursor: nextCursor(rows),
    total: count ?? 0,
  };
}
