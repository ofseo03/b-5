import {
  isSurveyEligible,
  dueSurveyPhases,
  normalizeAnswers,
  rangeStart,
  summarizeSurvey,
  type MatchMessageCount,
  type StudyGroup,
  type SurveyAnswer,
  type SurveyPhase,
  type SurveyRange,
  type SurveyRole,
  type SurveyResponse,
  type SurveyStatus,
  type SurveySummary,
} from "@/bfive/lib/survey";
import { LoginLimiter } from "./crypto";
import { BFiveError, canSeeRoomRow, getDb, requireUser, type RoomRow } from "./helpers";

/** 서버 ADMIN_PASSWORD 최소 길이 (이보다 짧으면 관리자 모드를 열지 않는다) */
const ADMIN_PASSWORD_MIN = 4;
/** 관리자 비밀번호 시도 제한: 한 사람 15분에 5번, 서버 전체 15분에 30번 */
const adminFailsPerUser = new LoginLimiter(5, 15 * 60 * 1000);
const adminFailsAll = new LoginLimiter(30, 15 * 60 * 1000);

function adminPassword(): string | null {
  const raw = process.env["ADMIN_PASSWORD"]?.trim();
  return raw && raw.length >= ADMIN_PASSWORD_MIN ? raw : null;
}

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** 해시끼리 같은 시간에 비교한다 (길이와 상관없이) */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

async function loadStatus(userId: string, isMock: boolean, roomId: string): Promise<SurveyStatus> {
  const db = await getDb();
  const { data: room } = await db.from("chat_rooms").select("*").eq("id", roomId).maybeSingle();
  if (!room || !canSeeRoomRow(room as RoomRow, userId)) {
    throw new BFiveError(404, "not_found", "대화방을 찾을 수 없어요.");
  }
  const role: SurveyRole = room.initiator_id === userId ? "initiator" : "partner";
  const [{ data: initiator }, { data: idx }, { data: phases }, { data: counts }, { count: myCount }] = await Promise.all([
    db.from("users").select("is_mock").eq("id", room.initiator_id).maybeSingle(),
    db.rpc(role === "initiator" ? "survey_match_index" : "survey_request_index", { p_match_id: roomId }),
    db.from("survey_responses").select("phase").eq("user_id", userId).eq("match_id", roomId),
    db.from("match_message_counts").select("real_message_count").eq("match_id", roomId).maybeSingle(),
    db.from("messages").select("id", { count: "exact", head: true }).eq("room_id", roomId).eq("phase", "real").eq("sender_type", "user").eq("sender_user_id", userId),
  ]);
  const matchIndex = typeof idx === "number" ? idx : null;
  const realMessageCount = Number(counts?.real_message_count ?? 0);
  const recorded = (phases ?? []).map((p) => p.phase as SurveyPhase);
  const group = (role === "initiator" ? room.study_group : room.partner_study_group) as StudyGroup | null;
  const eligible = isSurveyEligible({ isMock, initiatorIsMock: initiator?.is_mock !== false, matchIndex });
  const myRealMessageCount = myCount ?? 0;
  return {
    role,
    group,
    eligible,
    due: dueSurveyPhases({
      eligible,
      recorded,
      role,
      room: { mode: room.mode as "persona" | "real", group, requested: room.real_requested_at !== null },
      realMessageCount,
      myRealMessageCount,
    }),
    realMessageCount,
    myRealMessageCount,
  };
}

/** 이 매칭에서 지금 띄울 설문 단계 */
export async function surveyStatus(token: string | null | undefined, roomId: string): Promise<SurveyStatus> {
  const user = await requireUser(token);
  return loadStatus(user.id, user.is_mock, roomId);
}

/** 설문 응답(또는 건너뛰기) 저장. 지금 띄울 수 없는 단계면 409 */
export async function submitSurvey(
  token: string | null | undefined,
  roomId: string,
  input: SurveyAnswer,
): Promise<SurveyStatus> {
  const user = await requireUser(token);
  const status = await loadStatus(user.id, user.is_mock, roomId);
  if (!status.due.includes(input.phase)) {
    throw new BFiveError(409, "survey_not_due", "지금은 이 설문에 답할 수 없어요.");
  }
  const scores = normalizeAnswers(input);
  if (!scores) throw new BFiveError(422, "invalid_survey", "모든 문항에 1~5 중 하나를 골라 주세요.");
  const db = await getDb();
  const { error } = await db.from("survey_responses").insert({
    user_id: user.id,
    match_id: roomId,
    phase: input.phase,
    ...scores,
    skipped: Boolean(input.skipped),
  });
  if (error) {
    // 같은 단계를 동시에 두 번 보낸 경우 (예: 버튼 두 번 누름)
    if (error.code === "23505") throw new BFiveError(409, "survey_not_due", "이미 답한 설문이에요.");
    throw new BFiveError(409, "survey_not_due", "지금은 이 설문에 답할 수 없어요.");
  }
  return loadStatus(user.id, user.is_mock, roomId);
}

/** 관리자 화면의 모든 읽기에 공통으로 적용하는 로그인 + ADMIN_PASSWORD 검사 */
export async function requireAdmin(token: string | null | undefined, given: string): Promise<void> {
  const user = await requireUser(token);
  const password = adminPassword();
  if (!password) throw new BFiveError(404, "not_found", "없는 경로예요.");
  const key = `user:${user.id}`;
  const wait = Math.max(adminFailsPerUser.retryAfterMs(key), adminFailsAll.retryAfterMs("all"));
  if (wait > 0) {
    const minutes = Math.max(1, Math.ceil(wait / 60000));
    throw new BFiveError(429, "too_many_attempts", `관리자 비밀번호를 여러 번 틀렸어요. ${minutes}분 뒤에 다시 시도해 주세요.`);
  }
  if (!(await sameSecret(given ?? "", password))) {
    adminFailsPerUser.fail(key);
    adminFailsAll.fail("all");
    // 로그인 토큰 문제(401)와 구분되도록 403 (401이면 화면이 로그아웃시킨다)
    throw new BFiveError(403, "wrong_admin_password", "관리자 비밀번호가 맞지 않아요.");
  }
  adminFailsPerUser.succeed(key);
}

/** 관리자 모드: 설문 결과 집계 (로그인 + ADMIN_PASSWORD). 비밀번호가 설정되지 않았으면 404 */
export async function surveySummary(
  token: string | null | undefined,
  range: SurveyRange,
  given: string,
  role: SurveyRole = "initiator",
): Promise<SurveySummary> {
  await requireAdmin(token, given);

  const now = Date.now();
  const since = rangeStart(range, now);
  const sinceIso = since === null ? null : new Date(since).toISOString();
  const db = await getDb();
  let rq = db.from("survey_responses").select("*, chat_rooms!survey_responses_match_id_fkey(initiator_id, partner_id, study_group, partner_study_group)").order("id", { ascending: true });
  let mq = db
    .from("match_message_counts")
    .select("match_id, group, partner_group, mode, real_message_count, persona_turns, partner_persona_turns, created_at, real_requested_at")
    .eq("initiator_is_mock", false);
  if (role === "partner") mq = mq.eq("partner_is_mock", false).not("real_requested_at", "is", null).or("partner_group.not.is.null,mode.eq.persona");
  if (sinceIso) {
    rq = rq.gte("created_at", sinceIso);
    mq = mq.gte(role === "initiator" ? "created_at" : "real_requested_at", sinceIso);
  }
  const [{ data: rows }, { data: matches }] = await Promise.all([rq, mq]);
  const responses: SurveyResponse[] = (rows ?? []).filter((r) => r.user_id === (role === "initiator" ? r.chat_rooms?.initiator_id : r.chat_rooms?.partner_id)).map((r) => ({
    userId: r.user_id,
    matchId: r.match_id,
    group: (role === "initiator" ? r.chat_rooms?.study_group : r.chat_rooms?.partner_study_group) as StudyGroup | null,
    phase: r.phase as SurveyPhase,
    q1: r.q1,
    q2: r.q2,
    q3: r.q3,
    q4: r.q4,
    skipped: r.skipped,
    createdAt: new Date(r.created_at).getTime(),
  }));
  const counts: MatchMessageCount[] = (matches ?? []).map((m) => ({
    matchId: m.match_id as string,
    group: (role === "initiator" ? m.group : m.partner_group) as StudyGroup | null,
    realStarted: m.mode === "real",
    realMessageCount: Number(m.real_message_count ?? 0),
    personaTurns: Number((role === "initiator" ? m.persona_turns : m.partner_persona_turns) ?? 0),
    createdAt: new Date((role === "initiator" ? m.created_at : m.real_requested_at) as string).getTime(),
  }));
  return summarizeSurvey(range, responses, counts, now);
}
