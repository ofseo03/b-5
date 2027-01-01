import { ageBand } from "@/bfive/lib/age";
import {
  MAX_PERSONA_TURNS,
  PERSONA_MESSAGE_MAX,
  simulatePartnerReply,
  splitBubbles,
} from "@/bfive/lib/personaChat";
import { REPORT_DETAIL_MAX, REPORT_REASONS } from "@/bfive/data/reportReasons";
import type { BlockedProfile, DailyQuota, RoomView } from "@/bfive/api/types";
import type { ChatMessage } from "@/bfive/types";
import { learnFromChat, replyAsAiPersona } from "./ai";
import { appendToPersona, isCardFull } from "./cardAppend";
import { realtimeTopic } from "./crypto";
import { planClosedRings, planMessageRings, planRoomRings, sendRings } from "./realtime";
import {
  BFiveError,
  DEFAULT_OPENER,
  MESSAGE_MAX,
  buildRoomView,
  canSeeMessageRow,
  canSeeRoomRow,
  fireModeration,
  getDailyQuota,
  getDb,
  getMockProfile,
  getPublicProfile,
  incrementDailySwipe,
  isBlockedBetween,
  isRetiredNotice,
  requireUser,
  toMessageDto,
  tokiThreadOfRow,
  type MessageRow,
  type UserRow,
  toPersonaCard,
  type RoomRow,
} from "./helpers";

/**
 * 데모: 가상 프로필이 실제 대화 요청을 읽고 수락(동의)하기까지 걸리는 시간.
 * main의 기본값(응답 지연 1200ms의 2배)과 같다. 서버리스라 타이머 대신, 이 시간이 지난 뒤
 * 방을 다시 읽을 때(getRoom·listRooms) 수락한다.
 */
export const MOCK_ACCEPT_DELAY_MS = 2400;

/**
 * 데모: 상대가 가상 프로필이고 요청한 지 MOCK_ACCEPT_DELAY_MS가 지났으면 수락해 실제 대화를 시작한다.
 * 방이 닫혔거나 이미 실제 대화면 아무것도 하지 않는다. 동시에 두 번 불려도 한 번만 시작한다.
 */
async function maybeMockConsent(room: RoomRow): Promise<RoomRow> {
  if (room.closed_at || room.mode !== "persona" || !room.real_requested_at) return room;
  if (Date.now() - new Date(room.real_requested_at).getTime() < MOCK_ACCEPT_DELAY_MS) return room;
  const db = await getDb();
  const { data: partner } = await db.from("users").select("is_mock").eq("id", room.partner_id).maybeSingle();
  if (!partner?.is_mock) return room;
  const now = new Date().toISOString();
  const { data: started } = await db
    .from("chat_rooms")
    .update({ mode: "real", real_started_at: now })
    .eq("id", room.id)
    .eq("mode", "persona")
    .is("closed_at", null)
    .select("*")
    .maybeSingle();
  if (!started) {
    const { data: fresh } = await db.from("chat_rooms").select("*").eq("id", room.id).single();
    return (fresh as RoomRow | null) ?? room;
  }
  const { data: transitionRow } = await db
    .from("messages")
    .insert({
      room_id: room.id,
      sender_type: "system",
      phase: "real",
      kind: "transition",
      body: TRANSITION_TEXT,
    })
    .select("*")
    .single();
  const profile = await getMockProfile(room.partner_id);
  const { data: helloRow } = await db
    .from("messages")
    .insert({
      room_id: room.id,
      sender_type: "user",
      sender_user_id: room.partner_id,
      phase: "real",
      // 토키와 한 번도 대화하지 않고 요청한 방이면 토키 이야기를 꺼내지 않는다
      body: simulatePartnerReply(profile, "", 0, room.persona_turns === 0),
    })
    .select("*")
    .single();
  const startedRoom = started as RoomRow;
  const rows = [transitionRow, helloRow].filter((m): m is NonNullable<typeof m> => Boolean(m)) as MessageRow[];
  await sendRings([...planRoomRings(startedRoom), ...planMessageRings(startedRoom, rows)]);
  return startedRoom;
}

const TRANSITION_TEXT = "🔔 지금부터 실제 상대와의 대화예요. 위의 AI 토키 대화는 이제 두 사람 모두 볼 수 있어요.";

/**
 * 토키 대화에서 배우기: 상대 토키와 나눈 대화에서 내가 쓴 메시지를 읽고, 새로 드러난 내 이야기를 내 카드에 덧붙인다.
 * 기존 카드 내용은 지우거나 바꾸지 않는다. 결과는 화면·응답에 담지 않는다. 실패해도 로그만 남긴다.
 */
async function learnFromChatFor(
  userId: string,
  history: { from: "user" | "persona"; text: string }[],
  message: string,
): Promise<void> {
  try {
    const db = await getDb();
    const { data } = await db.from("personas").select("*").eq("user_id", userId).maybeSingle();
    if (!data) return;
    const card = toPersonaCard(data);
    if (isCardFull(card)) return;
    const partnerLine = [...history].reverse().find((t) => t.from === "persona")?.text ?? null;
    const earlier = history.filter((t) => t.from === "user").map((t) => t.text);
    const additions = await learnFromChat({ card, partnerLine, message, earlier });
    await appendToPersona(userId, additions);
  } catch (err) {
    console.warn("[learn] card update failed:", err instanceof Error ? err.message : err);
  }
}

async function fetchVisibleMessages(room: RoomRow, viewerId: string): Promise<ChatMessage[]> {
  const db = await getDb();
  const { data } = await db
    .from("messages")
    .select("*")
    .eq("room_id", room.id)
    .order("id", { ascending: true });
  return ((data ?? []) as MessageRow[])
    .filter((m) => !isRetiredNotice(m) && canSeeMessageRow(room, m, viewerId))
    .map((m) => toMessageDto(m, viewerId));
}

async function requireRoomRow(userId: string, roomId: string): Promise<RoomRow> {
  const db = await getDb();
  const { data } = await db.from("chat_rooms").select("*").eq("id", roomId).maybeSingle();
  const room = data as RoomRow | null;
  if (!room || (room.initiator_id !== userId && room.partner_id !== userId)) {
    throw new BFiveError(404, "not_found", "대화방을 찾을 수 없어요.");
  }
  if (!canSeeRoomRow({ ...room, closed_at: null }, userId)) {
    throw new BFiveError(404, "not_found", "대화방을 찾을 수 없어요.");
  }
  if (room.closed_at) throw new BFiveError(410, "room_closed", "이 대화방은 닫혔어요.");
  return maybeMockConsent(room);
}

async function validateSwipeTarget(token: string | null | undefined, targetId: string, known?: UserRow) {
  const user = known ?? (await requireUser(token));
  const db = await getDb();
  // 서로 기다릴 필요가 없는 확인은 한 번에 보낸다 (대화방 진입 대기 시간을 줄인다)
  const [{ data: myPersona }, { data: target }, blocked, { data: partnerPersona }] = await Promise.all([
    db.from("personas").select("user_id").eq("user_id", user.id).maybeSingle(),
    db.from("users").select("id, age").eq("id", targetId).is("deleted_at", null).maybeSingle(),
    isBlockedBetween(user.id, targetId),
    db.from("personas").select("opener").eq("user_id", targetId).maybeSingle(),
  ]);
  if (!myPersona) throw new BFiveError(409, "persona_required", "먼저 토키를 만들어 주세요.");
  if (targetId === user.id) throw new BFiveError(404, "not_found", "프로필을 찾을 수 없어요.");
  if (!target) throw new BFiveError(404, "not_found", "프로필을 찾을 수 없어요.");
  // 연령 차이가 너무 큰 상대와는 매칭하지 않는다 (추천에도 나오지 않는다)
  if (ageBand(user.age, target.age) === null) {
    throw new BFiveError(404, "not_found", "프로필을 찾을 수 없어요.");
  }
  if (blocked) {
    throw new BFiveError(404, "not_found", "프로필을 찾을 수 없어요.");
  }
  if (!partnerPersona) throw new BFiveError(404, "not_found", "프로필을 찾을 수 없어요.");
  return { user, db, partnerPersona };
}

async function swipeNow(
  token: string | null | undefined,
  targetId: string,
  liked: boolean,
  known?: UserRow,
  /** 새로 연 방의 첫 메시지를 담아 돌려준다: 화면이 방을 다시 불러오지 않아도 된다 */
  opening?: { messages?: ChatMessage[] },
): Promise<RoomView | null> {
  const user = known ?? (await requireUser(token));
  const [{ db, partnerPersona }, { data: priorRow }, { data: existingRooms }, quota, profile] = await Promise.all([
    validateSwipeTarget(token, targetId, user),
    getDb().then((db) => db.from("swipes").select("liked").eq("swiper_id", user.id).eq("target_id", targetId).maybeSingle()),
    getDb().then((db) => db.from("chat_rooms").select("*").is("closed_at", null)
      .or(`and(initiator_id.eq.${user.id},partner_id.eq.${targetId}),and(initiator_id.eq.${targetId},partner_id.eq.${user.id})`).limit(1)),
    getDailyQuota(user.id),
    liked ? getPublicProfile(targetId).catch(() => null) : null,
  ]);
  const partnerView = async () => profile ?? (await getPublicProfile(targetId));
  const prior = priorRow?.liked ?? null;
  let room = (existingRooms?.[0] as RoomRow | undefined) ?? null;
  const unavailable = () => new BFiveError(409, "not_available", "지금은 이 프로필과 대화를 시작할 수 없어요. 다음 프로필을 볼게요.");
  if (room && !canSeeRoomRow(room, user.id)) throw unavailable();
  if (prior === true) {
    if (room) return buildRoomView(room, user.id, await partnerView());
    throw new BFiveError(409, "already_swiped", "이미 대화를 나눴던 프로필이에요.");
  }
  const daily = prior === null ? quota : null;
  if (daily && daily.remaining <= 0) {
    throw new BFiveError(429, "daily_limit", "오늘 볼 수 있는 프로필을 모두 봤어요. 내일 새 프로필을 보여 드릴게요.", daily);
  }
  const record = async () => {
    const [{ error }] = await Promise.all([
      db.from("swipes").upsert({ swiper_id: user.id, target_id: targetId, liked }, { onConflict: "swiper_id,target_id" }),
      daily ? incrementDailySwipe(user.id) : null,
    ]);
    if (error) throw new BFiveError(500, "swipe_failed", "프로필을 넘기지 못했어요.");
  };
  if (!liked) {
    if (prior === null) await record();
    return null;
  }
  if (room) {
    await record();
  } else {
    const { data: created, error } = await db.from("chat_rooms")
      .insert({ initiator_id: user.id, partner_id: targetId, mode: "persona" }).select("*").single();
    if (error || !created) {
      if (error?.code === "23505" || error?.message.includes("room already")) throw unavailable();
      if (error?.message.includes("blocked")) throw new BFiveError(404, "not_found", "프로필을 찾을 수 없어요.");
      throw new BFiveError(500, "room_failed", "대화방을 열지 못했어요.");
    }
    const opened = created as RoomRow;
    room = opened;
    const [, rows] = await Promise.all([
      record(),
      (async () => {
        const { data: initial } = await db.from("messages").insert([
          { room_id: opened.id, sender_type: "persona", persona_user_id: opened.partner_id, phase: "persona", body: partnerPersona.opener || DEFAULT_OPENER },
        ]).select("*");
        const list = (initial ?? []) as MessageRow[];
        await sendRings([...planRoomRings(opened), ...planMessageRings(opened, list)]);
        return list;
      })(),
    ]);
    if (opening && rows.length === 1) {
      opening.messages = rows
        .filter((m) => canSeeMessageRow(opened, m, user.id))
        .sort((a, b) => Number(a.id) - Number(b.id))
        .map((m) => toMessageDto(m, user.id));
    }
  }

  return buildRoomView(room, user.id, await partnerView());
}

export async function listRooms(token: string | null | undefined): Promise<RoomView[]> {
  const user = await requireUser(token);
  const db = await getDb();
  const { data } = await db
    .from("chat_rooms")
    .select("*")
    .is("closed_at", null)
    .or(`initiator_id.eq.${user.id},partner_id.eq.${user.id}`)
    .order("created_at", { ascending: false });

  const visible = await Promise.all(
    ((data ?? []) as RoomRow[]).filter((r) => canSeeRoomRow(r, user.id)).map((r) => maybeMockConsent(r)),
  );
  return Promise.all(
    visible.map(async (r) => {
      const otherId = r.initiator_id === user.id ? r.partner_id : r.initiator_id;
      const [partner, msgs] = await Promise.all([getPublicProfile(otherId), fetchVisibleMessages(r, user.id)]);
      return buildRoomView(r, user.id, partner, msgs[msgs.length - 1] ?? null);
    }),
  );
}

export async function getRoom(
  token: string | null | undefined,
  roomId: string,
): Promise<{ room: RoomView; messages: ChatMessage[] }> {
  const user = await requireUser(token);
  const room = await requireRoomRow(user.id, roomId);
  const otherId = room.initiator_id === user.id ? room.partner_id : room.initiator_id;
  const [partner, messages] = await Promise.all([getPublicProfile(otherId), fetchVisibleMessages(room, user.id)]);
  return { room: buildRoomView(room, user.id, partner), messages };
}

async function sendMessageNow(
  token: string | null | undefined,
  roomId: string,
  text: string,
  expected?: "persona" | "real",
): Promise<{ room: RoomView; messages: ChatMessage[] }> {
  const user = await requireUser(token);
  const room = await requireRoomRow(user.id, roomId);
  if (expected && expected !== room.mode) {
    throw new BFiveError(409, "phase_changed", room.mode === "real"
      ? "상대가 수락해서 이제 실제 대화예요. 보낼 글을 다시 확인해 주세요."
      : "아직 실제 대화가 시작되지 않았어요.");
  }
  const body = text.trim();
  if (!body || body.length > MESSAGE_MAX) {
    throw new BFiveError(422, "invalid_message", `메시지는 1~${MESSAGE_MAX}자로 보내 주세요.`);
  }
  const db = await getDb();
  const otherId = room.initiator_id === user.id ? room.partner_id : room.initiator_id;
  const createdRows: MessageRow[] = [];

  if (room.mode === "persona") {
    const thread = room.initiator_id === user.id ? "initiator" : "partner";
    const tokiOwnerId = thread === "initiator" ? room.partner_id : room.initiator_id;
    const turn = thread === "initiator" ? room.persona_turns : room.partner_persona_turns;
    // 상대 토키에게는 짧게: 한 번에 PERSONA_MESSAGE_MAX자까지 (실제 대화는 MESSAGE_MAX자)
    if (body.length > PERSONA_MESSAGE_MAX) {
      throw new BFiveError(422, "invalid_message", `AI 토키에게는 한 번에 ${PERSONA_MESSAGE_MAX}자까지 보낼 수 있어요.`);
    }
    if (turn >= MAX_PERSONA_TURNS) {
      throw new BFiveError(409, "persona_turn_limit", thread === "initiator" ? `모의 대화 ${MAX_PERSONA_TURNS}회를 모두 사용했어요. '대화하기'로 실제 상대와 이어가 보세요.` : `모의 대화 ${MAX_PERSONA_TURNS}회를 모두 사용했어요. 수락하면 실제 상대와 이어갈 수 있어요.`);
    }
    const [profile, { data: histRows }] = await Promise.all([
      getMockProfile(tokiOwnerId),
      db
        .from("messages")
        .select("phase, sender_type, sender_user_id, persona_user_id, body")
        .eq("room_id", room.id)
        .eq("phase", "persona")
        .in("sender_type", ["user", "persona"])
        .order("id", { ascending: true }),
    ]);
    const history = (histRows ?? []).filter((h) => tokiThreadOfRow(room, h) === thread).map((h) => ({
      from: h.sender_type === "user" ? ("user" as const) : ("persona" as const),
      text: h.body,
    }));

    const { data: mine, error: mErr } = await db
      .from("messages")
      .insert({ room_id: room.id, sender_type: "user", sender_user_id: user.id, phase: "persona", body })
      .select("*")
      .single();
    if (mErr || !mine) throw new BFiveError(500, "send_failed", "메시지를 보내지 못했어요.");
    createdRows.push(mine as MessageRow);
    fireModeration({ userId: user.id, roomId: room.id, messageId: mine.id, source: "message" }, body);

    // 내가 쓴 메시지에서 드러난 내 이야기를 내 토키 카드에 덧붙인다 (답장과 동시에 진행, 답장을 늦추지 않게)
    const learning = learnFromChatFor(user.id, history, body);

    const replyText = await replyAsAiPersona({ profile, history, userText: body, turn, requested: thread === "partner" });
    // 문서 원문이 있는 토키는 그 사람처럼 짧은 말을 여러 번 나눠 보낸다 (줄마다 말풍선 하나, 최대 3개)
    for (const part of profile.doc ? splitBubbles(replyText) : [replyText]) {
      const text = part.trim().slice(0, 1000);
      if (!text) continue;
      const { data: aiRow } = await db
        .from("messages")
        .insert({ room_id: room.id, sender_type: "persona", persona_user_id: tokiOwnerId, phase: "persona", body: text })
        .select("*")
        .single();
      if (aiRow) createdRows.push(aiRow as MessageRow);
    }

    if (turn + 1 >= MAX_PERSONA_TURNS) {
      const { data: noticeRow } = await db
        .from("messages")
        .insert({
          room_id: room.id,
          sender_type: "system",
          phase: "persona",
          kind: "notice",
          audience_id: user.id,
          body: thread === "initiator" ? `모의 대화 ${MAX_PERSONA_TURNS}회를 모두 사용했어요. '대화하기'로 실제 상대와 이어가거나, 방을 나가 다음 프로필을 볼 수 있어요.` : `모의 대화 ${MAX_PERSONA_TURNS}회를 모두 사용했어요. 수락하면 실제 상대와 이어가고, 거절하면 이 방은 닫혀요.`,
        })
        .select("*")
        .single();
      if (noticeRow) createdRows.push(noticeRow as MessageRow);
    }
    // 서버리스에서 응답 뒤 작업이 끊기지 않도록 응답 전에 마무리를 기다린다 (실패해도 채팅에는 영향 없음)
    await learning;
  } else {
    const { data: mine, error: mErr } = await db
      .from("messages")
      .insert({ room_id: room.id, sender_type: "user", sender_user_id: user.id, phase: "real", body })
      .select("*")
      .single();
    if (mErr || !mine) throw new BFiveError(500, "send_failed", "메시지를 보내지 못했어요.");
    createdRows.push(mine as MessageRow);
    fireModeration({ userId: user.id, roomId: room.id, messageId: mine.id, source: "message" }, body);

    // 실제 대화는 저장하자마자 알린다: 프로필 조회를 기다리지 않고 시작하고, 응답 전에 끝나기를 기다린다.
    // 실제 대화가 된 방은 토키 단계로 돌아가지 않으므로 방을 다시 읽지 않아도 공개 규칙(planMessageRings)이 같다
    const ringing = sendRings(planMessageRings(room, createdRows));
    let partner: Awaited<ReturnType<typeof getPublicProfile>>;
    try {
      partner = await getPublicProfile(otherId);
      if (partner.isMock) {
        const [profile, { count }] = await Promise.all([
          getMockProfile(otherId),
          db.from("messages").select("id", { count: "exact", head: true }).eq("room_id", room.id).eq("sender_user_id", otherId),
        ]);
        // 토키와 한 번도 대화하지 않고 요청한 방이면 토키 이야기를 꺼내지 않는다
        const direct = room.initiator_id === user.id && room.persona_turns === 0;
        const simText = simulatePartnerReply(profile, body, count ?? 0, direct);
        const { data: simRow } = await db
          .from("messages")
          .insert({ room_id: room.id, sender_type: "user", sender_user_id: otherId, phase: "real", body: simText })
          .select("*")
          .single();
        if (simRow) {
          createdRows.push(simRow as MessageRow);
          await sendRings(planMessageRings(room, [simRow as MessageRow]));
        }
      }
    } finally {
      await ringing;
    }
    return {
      room: buildRoomView(room, user.id, partner),
      messages: createdRows.map((m) => toMessageDto(m, user.id)),
    };
  }

  const [{ data: freshRoom }, partner] = await Promise.all([
    db.from("chat_rooms").select("*").eq("id", room.id).single(),
    getPublicProfile(otherId),
  ]);
  const nextRoom = (freshRoom ?? room) as RoomRow;
  // 요청 전에는 본인에게만, 요청한 뒤에는 상대(요청을 받은 사람)에게도 전달된다
  await sendRings(planMessageRings(nextRoom, createdRows));
  return {
    room: buildRoomView(nextRoom, user.id, partner),
    messages: createdRows.map((m) => toMessageDto(m, user.id)),
  };
}

async function transitionToReal(room: RoomRow): Promise<RoomRow> {
  const db = await getDb();
  const now = new Date().toISOString();
  const { data: updated, error } = await db
    .from("chat_rooms")
    .update({ mode: "real", real_requested_at: room.real_requested_at ?? now, real_started_at: now })
    .eq("id", room.id)
    .select("*")
    .single();
  if (error || !updated) throw new BFiveError(500, "switch_failed", "실제 대화로 전환하지 못했어요.");
  const { data: transitionRow } = await db
    .from("messages")
    .insert({
      room_id: room.id,
      sender_type: "system",
      phase: "real",
      kind: "transition",
      body: TRANSITION_TEXT,
    })
    .select("*")
    .single();
  const startedRoom = updated as RoomRow;
  await sendRings([
    ...planRoomRings(startedRoom),
    ...planMessageRings(startedRoom, transitionRow ? [transitionRow as MessageRow] : []),
  ]);
  return startedRoom;
}

async function switchToRealNow(
  token: string | null | undefined,
  roomId: string,
): Promise<{ room: RoomView; messages: ChatMessage[] }> {
  const user = await requireUser(token);
  const room = await requireRoomRow(user.id, roomId);
  const otherId = room.initiator_id === user.id ? room.partner_id : room.initiator_id;
  if (room.mode === "real") {
    const [partner, messages] = await Promise.all([getPublicProfile(otherId), fetchVisibleMessages(room, user.id)]);
    return { room: buildRoomView(room, user.id, partner), messages };
  }
  if (room.initiator_id !== user.id) {
    throw new BFiveError(403, "not_initiator", "실제 대화 요청은 상대에게 관심을 보낸 사람만 할 수 있어요.");
  }
  const db = await getDb();
  const now = new Date().toISOString();
  let current = room;
  if (!room.real_requested_at) {
    const { data: reqRow } = await db
      .from("chat_rooms")
      .update({ real_requested_at: now })
      .eq("id", room.id)
      .select("*")
      .single();
    if (reqRow) {
      current = reqRow as RoomRow;
      const { data: recipient } = await db.from("users").select("is_mock").eq("id", current.partner_id).maybeSingle();
      let initial: MessageRow[] = [];
      if (recipient && !recipient.is_mock) {
        const { data: mine } = await db.from("personas").select("opener").eq("user_id", user.id).maybeSingle();
        const { data: rows, error } = await db.from("messages").insert([
          { room_id: current.id, sender_type: "persona", persona_user_id: user.id, phase: "persona", body: mine?.opener || DEFAULT_OPENER },
        ]).select("*");
        if (error) throw new BFiveError(500, "request_failed", "대화 요청을 준비하지 못했어요.");
        initial = (rows ?? []) as MessageRow[];
      }
      // First fetch after a ring must include the recipient's private opener.
      await sendRings([...planRoomRings(current), ...planMessageRings(current, initial)]);
    }
  }

  // 가상 프로필도 바로 시작하지 않고, 요청을 읽고 수락(동의)한 뒤에 실제 대화로 넘어간다 (maybeMockConsent)

  const [partner, messages] = await Promise.all([getPublicProfile(otherId), fetchVisibleMessages(current, user.id)]);
  return { room: buildRoomView(current, user.id, partner), messages };
}

async function acceptRealNow(
  token: string | null | undefined,
  roomId: string,
): Promise<{ room: RoomView; messages: ChatMessage[] }> {
  const user = await requireUser(token);
  const room = await requireRoomRow(user.id, roomId);
  const otherId = room.initiator_id === user.id ? room.partner_id : room.initiator_id;
  if (room.mode === "real") {
    const [partner, messages] = await Promise.all([getPublicProfile(otherId), fetchVisibleMessages(room, user.id)]);
    return { room: buildRoomView(room, user.id, partner), messages };
  }
  if (room.partner_id !== user.id) throw new BFiveError(403, "not_partner", "요청을 받은 사람만 수락할 수 있어요.");
  if (!room.real_requested_at) throw new BFiveError(409, "real_not_requested", "아직 실제 대화 요청이 없어요.");
  const updated = await transitionToReal(room);
  const [partner, messages] = await Promise.all([getPublicProfile(otherId), fetchVisibleMessages(updated, user.id)]);
  return { room: buildRoomView(updated, user.id, partner), messages };
}

export async function declineReal(token: string | null | undefined, roomId: string): Promise<void> {
  const user = await requireUser(token);
  const room = await requireRoomRow(user.id, roomId);
  if (room.partner_id !== user.id) throw new BFiveError(403, "not_partner", "요청을 받은 사람만 거절할 수 있어요.");
  if (room.mode === "real") throw new BFiveError(409, "real_started", "이미 실제 대화가 시작됐어요. 방 나가기를 이용해 주세요.");
  if (!room.real_requested_at) throw new BFiveError(409, "real_not_requested", "아직 실제 대화 요청이 없어요.");
  const db = await getDb();
  await db.from("chat_rooms").update({ closed_at: new Date().toISOString(), closed_by: user.id }).eq("id", room.id);
  await sendRings(planClosedRings(room, user.id));
}

export async function leaveRoom(token: string | null | undefined, roomId: string): Promise<void> {
  const user = await requireUser(token);
  const db = await getDb();
  const { data: room } = await db.from("chat_rooms").select("*").eq("id", roomId).maybeSingle();
  if (!room || (room.initiator_id !== user.id && room.partner_id !== user.id) || room.closed_at) {
    throw new BFiveError(404, "not_found", "대화방을 찾을 수 없어요.");
  }
  await db.from("chat_rooms").update({ closed_at: new Date().toISOString(), closed_by: user.id }).eq("id", room.id);
  await sendRings(planClosedRings(room as RoomRow, user.id));
}

/** 두 사람 사이에 열려 있는 방 (차단으로 닫히기 전에 찾아 두고, 닫힌 뒤 남은 사람에게 알린다) */
async function findOpenRoom(a: string, b: string): Promise<RoomRow | null> {
  const db = await getDb();
  const { data } = await db
    .from("chat_rooms")
    .select("*")
    .is("closed_at", null)
    .or(`and(initiator_id.eq.${a},partner_id.eq.${b}),and(initiator_id.eq.${b},partner_id.eq.${a})`)
    .limit(1);
  return (data?.[0] as RoomRow | undefined) ?? null;
}

/** 이 사용자의 실시간 채널 이름 (로그인한 본인에게만 알려 준다) */
export async function realtimeChannel(token: string | null | undefined): Promise<{ topic: string }> {
  const user = await requireUser(token);
  return { topic: await realtimeTopic(user.id, user.session_version) };
}

export async function blockUser(token: string | null | undefined, targetId: string): Promise<void> {
  const user = await requireUser(token);
  if (targetId === user.id) throw new BFiveError(404, "not_found", "상대를 찾을 수 없어요.");
  const db = await getDb();
  const { data: target } = await db.from("users").select("id").eq("id", targetId).is("deleted_at", null).maybeSingle();
  if (!target) throw new BFiveError(404, "not_found", "상대를 찾을 수 없어요.");
  const open = await findOpenRoom(user.id, targetId);
  await db.from("blocks").upsert({ blocker_id: user.id, blocked_id: targetId }, { onConflict: "blocker_id,blocked_id" });
  if (open) await sendRings(planClosedRings(open, user.id));
}

export async function unblockUser(token: string | null | undefined, targetId: string): Promise<void> {
  const user = await requireUser(token);
  const db = await getDb();
  const { data: removed, error } = await db.from("blocks").delete().eq("blocker_id", user.id).eq("blocked_id", targetId).select("blocked_id");
  if (error) throw new BFiveError(500, "unblock_failed", "차단을 풀지 못했어요.");
  if (removed?.length) await db.from("swipes").delete().eq("swiper_id", user.id).eq("target_id", targetId);
}

export async function listBlocks(token: string | null | undefined): Promise<BlockedProfile[]> {
  const user = await requireUser(token);
  const db = await getDb();
  const { data } = await db
    .from("blocks")
    .select("blocked_id, created_at")
    .eq("blocker_id", user.id)
    .order("created_at", { ascending: false });
  const items = await Promise.all(
    (data ?? []).map(async (b) => {
      try {
        const profile = await getPublicProfile(b.blocked_id);
        return { profile, blockedAt: new Date(b.created_at).getTime() };
      } catch {
        return null;
      }
    }),
  );
  return items.filter((x): x is BlockedProfile => x !== null);
}

export async function reportUser(
  token: string | null | undefined,
  input: { targetId: string; roomId?: string | null; reason: string; detail?: string },
): Promise<void> {
  const user = await requireUser(token);
  if (!REPORT_REASONS.some((r) => r.id === input.reason)) {
    throw new BFiveError(422, "invalid_reason", "신고 사유를 골라 주세요.");
  }
  const detail = (input.detail ?? "").trim();
  if (detail.length > REPORT_DETAIL_MAX) {
    throw new BFiveError(422, "invalid_detail", `내용은 ${REPORT_DETAIL_MAX}자 이내로 적어 주세요.`);
  }
  if (input.targetId === user.id) throw new BFiveError(404, "not_found", "상대를 찾을 수 없어요.");
  const db = await getDb();
  const { data: target } = await db.from("users").select("id").eq("id", input.targetId).is("deleted_at", null).maybeSingle();
  if (!target) throw new BFiveError(404, "not_found", "상대를 찾을 수 없어요.");

  let roomId: string | null = null;
  if (input.roomId) {
    const { data: room } = await db.from("chat_rooms").select("id, initiator_id, partner_id").eq("id", input.roomId).maybeSingle();
    const members = room ? [room.initiator_id, room.partner_id] : [];
    if (!members.includes(user.id) || !members.includes(input.targetId)) {
      throw new BFiveError(404, "not_found", "대화방을 찾을 수 없어요.");
    }
    roomId = room!.id;
  }
  await db.from("reports").insert({
    reporter_id: user.id,
    target_id: input.targetId,
    room_id: roomId,
    reason: input.reason,
    detail,
  });
  const open = await findOpenRoom(user.id, input.targetId);
  await db.from("blocks").upsert({ blocker_id: user.id, blocked_id: input.targetId }, { onConflict: "blocker_id,blocked_id" });
  if (open) await sendRings(planClosedRings(open, user.id));
}
/** Main's in-flight ordering: empty as soon as requests finish, not persistent state. */
const activeTasks = new Map<string, Promise<void>>();
async function serial<T>(key: string, task: () => Promise<T>): Promise<T> {
  const run = (activeTasks.get(key) ?? Promise.resolve()).then(task);
  const tail = run.then(() => {}, () => {});
  activeTasks.set(key, tail);
  try { return await run; } finally { if (activeTasks.get(key) === tail) activeTasks.delete(key); }
}
export async function swipe(token: string | null | undefined, targetId: string, liked: boolean): Promise<RoomView | null> {
  const user = await requireUser(token);
  return serial(`swipe:${user.id}`, () => swipeNow(token, targetId, liked, user));
}
/** swipe와 같지만, 방을 새로 열었을 때 첫 메시지도 함께 돌려준다 (화면이 바로 대화방을 그릴 수 있게) */
export async function swipeOpen(
  token: string | null | undefined,
  targetId: string,
  liked: boolean,
): Promise<{ room: RoomView | null; messages: ChatMessage[] | null }> {
  const user = await requireUser(token);
  return serial(`swipe:${user.id}`, async () => {
    const opening: { messages?: ChatMessage[] } = {};
    const room = await swipeNow(token, targetId, liked, user, opening);
    return { room, messages: opening.messages ?? null };
  });
}
/** 고민 선택은 Yes/No 기록이나 대화방 없이 오늘의 열람 횟수만 사용한다. */
export async function deferProfile(token: string | null | undefined, targetId: string): Promise<DailyQuota> {
  const caller = await requireUser(token);
  return serial(`swipe:${caller.id}`, async () => {
    const [{ user }, daily] = await Promise.all([validateSwipeTarget(token, targetId, caller), getDailyQuota(caller.id)]);
    if (daily.remaining <= 0) {
      throw new BFiveError(429, "daily_limit", "오늘 볼 수 있는 프로필을 모두 봤어요. 내일 새 프로필을 보여 드릴게요.", daily);
    }
    await incrementDailySwipe(user.id);
    return { ...daily, used: daily.used + 1, remaining: Math.max(0, daily.remaining - 1) };
  });
}
export async function sendMessage(token: string | null | undefined, roomId: string, text: string, expected?: "persona" | "real") {
  return serial(`room:${roomId}`, () => sendMessageNow(token, roomId, text, expected));
}
export async function switchToReal(token: string | null | undefined, roomId: string) {
  return serial(`room:${roomId}`, () => switchToRealNow(token, roomId));
}
export async function acceptReal(token: string | null | undefined, roomId: string) {
  return serial(`room:${roomId}`, () => acceptRealNow(token, roomId));
}
