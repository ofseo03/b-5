import { ADULT_AGE, ageBand, isAdultAge, isAgeNumber } from "@/bfive/lib/age";
import { isPhotoFor } from "./photos";
import { QUESTIONS } from "@/bfive/data/questions";
import { buildIdf, keywordMatch } from "@/bfive/lib/matching";
import {
  MAX_REFINE_TURNS,
  ONBOARDING_LIMITS,
  appendWithin,
  type CardSection,
  type Refinement,
} from "@/bfive/lib/refine";
import { ASSERTIVE_LABEL, normalizeIntro } from "@/bfive/lib/intro";
import { planClosedRings, sendRings } from "./realtime";
import type { RoomRow } from "./helpers";
import { appendToPersona } from "./cardAppend";
import {
  oppositeGender,
  type AnimalId,
  type Answer,
  type Gender,
  type PersonaCard,
  type Question,
} from "@/bfive/types";
import type {
  Me,
  OnboardingQuestion,
  OnboardingResult,
  OnboardingState,
  RecommendationPage,
  RefineState,
  Session,
} from "@/bfive/api/types";
import {
  QUESTION_SECTION,
  askRefineQuestion,
  suggestIntros as aiSuggestIntros,
  writePersonaSection,
  type CardDraft,
  type Section,
} from "./ai";
import {
  LoginLimiter,
  hashPassword,
  signToken,
  validatePasswordPolicy,
  verifyPassword,
} from "./crypto";
import {
  BFiveError,
  INTRO_MAX,
  OPENER_MAX,
  TEXT_MAX,
  VALID_GENDERS,
  fireModeration,
  getDailyQuota,
  getDb,
  introFromCard,
  requireUser,
  toPersonaCard,
} from "./helpers";

export {
  acceptReal,
  blockUser,
  realtimeChannel,
  declineReal,
  deferProfile,
  getRoom,
  leaveRoom,
  listBlocks,
  listRooms,
  reportUser,
  sendMessage,
  swipe,
  swipeOpen,
  switchToReal,
  unblockUser,
} from "./rooms";

/**
 * 가상 프로필 시드(database/seeds/mock_profiles.json) 순서. 점수와 가입 시각이 같으면 이 순서로 보여 준다
 * (방자·향단이 각 성별의 맨 뒤).
 */
const SEED_ORDER = new Map<string, number>(
  ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002", "00000000-0000-4000-8000-000000000003", "00000000-0000-4000-8000-000000000004", "00000000-0000-4000-8000-000000000005", "00000000-0000-4000-8000-000000000006", "00000000-0000-4000-8000-000000000007", "00000000-0000-4000-8000-000000000008", "00000000-0000-4000-8000-000000000009", "00000000-0000-4000-8000-000000000010", "00000000-0000-4000-8000-000000000011", "00000000-0000-4000-8000-000000000012", "00000000-0000-4000-8000-000000000013", "00000000-0000-4000-8000-000000000014", "00000000-0000-4000-8000-000000000015", "00000000-0000-4000-8000-000000000016", "00000000-0000-4000-8000-000000000017", "00000000-0000-4000-8000-000000000018", "00000000-0000-4000-8000-000000000019", "00000000-0000-4000-8000-000000000020", "00000000-0000-4000-8000-000000000021", "00000000-0000-4000-8000-000000000022", "00000000-0000-4000-8000-000000000023", "00000000-0000-4000-8000-000000000024", "00000000-0000-4000-8000-000000000025", "00000000-0000-4000-8000-000000000026", "00000000-0000-4000-8000-000000000027", "00000000-0000-4000-8000-000000000028", "00000000-0000-4000-8000-000000000032", "00000000-0000-4000-8000-000000000029", "00000000-0000-4000-8000-000000000031", "00000000-0000-4000-8000-000000000030"].map((id, i) => [id, i]),
);

const LIST_SECTIONS = new Set<Section>(["hobbies", "personality", "values"]);
const loginLimiter = new LoginLimiter();

/** question: 답할 때 실제로 물어본 문장 (꼬리 질문 포함). 이 기록이 생기기 전의 초안에는 없다 */
type DraftAnswer = Answer & { question?: string };

export interface OnboardingDraft {
  answers: DraftAnswer[];
  card: CardDraft;
  pendingFollowUp: { questionId: string; text: string } | null;
  followUpsUsed: number;
}

function emptyDraft(): OnboardingDraft {
  return {
    answers: [],
    card: { hobbies: [], personality: [], tone: "", values: [], ideal: "" },
    pendingFollowUp: null,
    followUpsUsed: 0,
  };
}

function questionDto(q: Question): OnboardingQuestion {
  return {
    id: q.id,
    title: q.title,
    ...(q.helper ? { helper: q.helper } : {}),
    ...(q.textPlaceholder ? { textPlaceholder: q.textPlaceholder } : {}),
    hasFollowUp: true,
  };
}

function applySection(card: CardDraft, section: Section, content: string[] | string): CardDraft {
  const next: CardDraft = { ...card };
  if (LIST_SECTIONS.has(section)) {
    const items = (Array.isArray(content) ? content : [content]).map((x) => String(x).trim()).filter(Boolean);
    const limit = ONBOARDING_LIMITS[section as keyof typeof ONBOARDING_LIMITS];
    const prev = Array.isArray(next[section]) ? (next[section] as string[]) : [];
    next[section] = appendWithin(prev, items, limit);
  } else {
    next[section] = (Array.isArray(content) ? content.join(" ") : String(content)).trim();
  }
  return next;
}

function checkAttempts(key: string): void {
  const wait = loginLimiter.retryAfterMs(key);
  if (wait > 0) {
    const minutes = Math.max(1, Math.ceil(wait / 60000));
    throw new BFiveError(429, "too_many_attempts", `비밀번호를 여러 번 틀렸어요. ${minutes}분 뒤에 다시 시도해 주세요.`);
  }
}

function toMe(u: {
  id: string;
  nickname: string;
  animal: string | null;
  gender: string | null;
  photo: string | null;
  age?: number | null;
  group?: string | null;
}): Me {
  return {
    id: u.id,
    nickname: u.nickname,
    animal: u.animal as AnimalId | null,
    photo: u.photo,
    gender: (u.gender as Gender | null) ?? null,
    age: u.age ?? null,
  };
}

export async function signUp(
  nickname: string,
  photo: string,
  password: string,
  gender: Gender,
  age: number,
): Promise<{ token: string; user: Me }> {
  const name = nickname.trim();
  if (name.length < 2 || name.length > 10) {
    throw new BFiveError(422, "invalid_nickname", "닉네임은 2~10자로 정해 주세요.");
  }
  if (!VALID_GENDERS.includes(gender)) {
    throw new BFiveError(422, "invalid_gender", "성별을 골라 주세요.");
  }
  if (!isAgeNumber(age)) {
    throw new BFiveError(422, "invalid_age", "나이를 숫자로 입력해 주세요.");
  }
  // 성인만 가입할 수 있다 (화면에서도 막지만 서버에서 다시 확인한다)
  if (!isAdultAge(age)) {
    throw new BFiveError(403, "underage", `만 ${ADULT_AGE}세 이상 성인만 이용할 수 있어요.`);
  }
  if (!isPhotoFor(photo, gender)) {
    throw new BFiveError(422, "invalid_photo", "프로필 사진을 골라 주세요.");
  }
  const pwErr = validatePasswordPolicy(password);
  if (pwErr) throw new BFiveError(422, "invalid_password", pwErr);

  const db = await getDb();
  const { data: existing } = await db
    .from("users")
    .select("id")
    .eq("nickname", name)
    .is("deleted_at", null)
    .maybeSingle();
  if (existing) {
    throw new BFiveError(409, "nickname_taken", "이미 사용 중인 닉네임이에요. 다른 별명으로 가입해 주세요.");
  }

  const passwordHash = await hashPassword(password);
  const { data: created, error } = await db
    .from("users")
    .insert({ nickname: name, photo, gender, age, password_hash: passwordHash, is_mock: false })
    .select("id, nickname, animal, gender, photo, age, group, session_version")
    .single();
  if (error || !created) {
    if (error?.code === "23505") {
      throw new BFiveError(409, "nickname_taken", "이미 사용 중인 닉네임이에요. 다른 별명으로 가입해 주세요.");
    }
    throw new BFiveError(500, "signup_failed", "가입을 완료하지 못했어요.");
  }
  return { token: await signToken(created.id, created.session_version), user: toMe(created) };
}

export async function login(
  nickname: string,
  password: string,
): Promise<{ token: string; session: Session }> {
  const name = (nickname ?? "").trim();
  const key = `login:${name}`;
  checkAttempts(key);
  const db = await getDb();
  const { data: user } = await db
    .from("users")
    .select("id, nickname, animal, gender, photo, age, group, password_hash, session_version")
    .eq("nickname", name)
    .is("deleted_at", null)
    .eq("is_mock", false)
    .maybeSingle();

  const ok = user?.password_hash ? await verifyPassword(password ?? "", user.password_hash) : false;
  if (!ok || !user) {
    loginLimiter.fail(key);
    throw new BFiveError(401, "invalid_credentials", "닉네임 또는 비밀번호가 올바르지 않아요.");
  }
  loginLimiter.succeed(key);

  const { data: persona } = await db.from("personas").select("user_id, opener").eq("user_id", user.id).maybeSingle();
  return {
    token: await signToken(user.id, user.session_version),
    session: { user: toMe(user), hasPersona: Boolean(persona), hasOpener: Boolean(persona?.opener) },
  };
}

export async function getMe(token: string | null | undefined): Promise<{ session: Session }> {
  const user = await requireUser(token, { allowNoAge: true });
  const db = await getDb();
  const { data: persona } = await db.from("personas").select("user_id, opener").eq("user_id", user.id).maybeSingle();
  return {
    session: { user: toMe(user), hasPersona: Boolean(persona), hasOpener: Boolean(persona?.opener) },
  };
}

/** 연령을 입력한 적 없는 이전 가입자가 로그인 뒤 연령을 넣는다 (한 번만). 성인이 아니면 저장하지 않는다 */
export async function setAge(token: string | null | undefined, age: number): Promise<{ user: Me }> {
  const user = await requireUser(token, { allowNoAge: true });
  if (user.age != null) throw new BFiveError(409, "age_already_set", "이미 나이를 입력했어요.");
  if (!isAgeNumber(age)) throw new BFiveError(422, "invalid_age", "나이를 숫자로 입력해 주세요.");
  if (!isAdultAge(age)) {
    throw new BFiveError(403, "underage", `만 ${ADULT_AGE}세 이상 성인만 이용할 수 있어요.`);
  }
  const db = await getDb();
  const { error } = await db.from("users").update({ age }).eq("id", user.id).is("age", null);
  if (error) throw new BFiveError(500, "age_failed", "나이를 저장하지 못했어요.");
  return { user: toMe({ ...user, age }) };
}

export async function changePassword(
  token: string | null | undefined,
  currentPassword: string,
  newPassword: string,
): Promise<{ token: string }> {
  const user = await requireUser(token);
  const key = `password:${user.id}`;
  checkAttempts(key);
  const db = await getDb();
  const { data: cred } = await db
    .from("users")
    .select("password_hash, session_version")
    .eq("id", user.id)
    .maybeSingle();
  const ok = cred?.password_hash ? await verifyPassword(currentPassword, cred.password_hash) : false;
  if (!ok || !cred) {
    loginLimiter.fail(key);
    throw new BFiveError(403, "wrong_password", "지금 비밀번호가 맞지 않아요.");
  }
  loginLimiter.succeed(key);
  const pwErr = validatePasswordPolicy(newPassword);
  if (pwErr) throw new BFiveError(422, "invalid_password", pwErr);
  if (newPassword === currentPassword) {
    throw new BFiveError(422, "same_password", "지금과 다른 비밀번호로 정해 주세요.");
  }
  const nextVersion = cred.session_version + 1;
  const passwordHash = await hashPassword(newPassword);
  await db
    .from("users")
    .update({ password_hash: passwordHash, session_version: nextVersion })
    .eq("id", user.id);
  return { token: await signToken(user.id, nextVersion) };
}

export async function deleteMe(token: string | null | undefined): Promise<void> {
  const user = await requireUser(token);
  const db = await getDb();
  const { data: closed, error } = await db.rpc("delete_account", { p_user_id: user.id });
  if (error) throw new BFiveError(500, "delete_failed", "탈퇴하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
  await sendRings(((closed ?? []) as RoomRow[]).flatMap((room) => planClosedRings(room, user.id)));
}

/**
 * 초안에서 본인에게 돌려줄 진행 상태. 지금까지의 질문·답변(history)은 답한 순서 그대로이고,
 * 작성 중인 토키 카드(draft.card)는 담지 않는다.
 * 물어본 문장이 저장되지 않은 이전 초안: 기본 질문은 QUESTIONS의 제목으로 채우고,
 * 문장을 알 수 없는 꼬리 질문은 지어내지 않고 답변만 돌려준다 (question: null)
 */
export function onboardingStateOf(draft: OnboardingDraft | null): OnboardingState {
  const answered = draft?.answers ?? [];
  const history = answered.map((a) => ({
    questionId: a.questionId,
    question: a.question?.trim() || QUESTIONS.find((q) => q.id === a.questionId)?.title || null,
    answer: a.text,
  }));
  const summary = draft ? { answered: answered.map((a) => a.questionId), followUpsUsed: draft.followUpsUsed } : null;
  if (draft?.pendingFollowUp) return { draft: summary, history, followUp: draft.pendingFollowUp };
  const next = QUESTIONS.find((q) => !answered.some((a) => a.questionId === q.id));
  return { draft: summary, history, ...(next ? { nextQuestion: questionDto(next) } : {}) };
}

export async function getOnboarding(token: string | null | undefined): Promise<OnboardingState> {
  const user = await requireUser(token);
  const db = await getDb();
  const { data: row } = await db
    .from("onboarding_drafts")
    .select("draft")
    .eq("user_id", user.id)
    .maybeSingle();
  return onboardingStateOf((row?.draft as unknown as OnboardingDraft | undefined) ?? null);
}

export async function answerOnboarding(
  token: string | null | undefined,
  answer: Answer,
): Promise<OnboardingResult> {
  const user = await requireUser(token);
  if (!answer.text.trim()) throw new BFiveError(422, "invalid_answer", "답변을 적어 주세요.");
  if (answer.text.length > TEXT_MAX) {
    throw new BFiveError(422, "invalid_answer", `답변은 ${TEXT_MAX}자 이내로 적어 주세요.`);
  }

  const db = await getDb();
  const { data: existingPersona } = await db.from("personas").select("user_id").eq("user_id", user.id).maybeSingle();
  if (existingPersona) throw new BFiveError(409, "persona_exists", "이미 토키를 만들었어요.");
  const { data: row } = await db
    .from("onboarding_drafts")
    .select("draft")
    .eq("user_id", user.id)
    .maybeSingle();
  const draft: OnboardingDraft = (row?.draft as unknown as OnboardingDraft | undefined) ?? emptyDraft();

  if (draft.answers.some((a) => a.questionId === answer.questionId)) {
    throw new BFiveError(422, "invalid_answer", "이미 답한 질문이에요.");
  }

  let question: { id: string; title: string };
  let section: Section | undefined;
  let previous: { title: string; answer: string } | undefined;
  if (draft.pendingFollowUp) {
    if (answer.questionId !== draft.pendingFollowUp.questionId) {
      throw new BFiveError(422, "invalid_answer", "지금은 꼬리 질문에 답해 주세요.");
    }
    question = { id: draft.pendingFollowUp.questionId, title: draft.pendingFollowUp.text };
    const baseId = answer.questionId.replace(/_more$/, "");
    section = QUESTION_SECTION[baseId];
    // 꼬리 질문을 부른 원래 답변은 아직 카드에 쓰이지 않았다. 같이 넘겨서 그 내용이 카드에서 빠지지 않게 한다
    const base = QUESTIONS.find((q) => q.id === baseId);
    const first = draft.answers.find((a) => a.questionId === baseId);
    if (base && first) previous = { title: base.title, answer: first.text };
  } else {
    const next = QUESTIONS.find((q) => !draft.answers.some((a) => a.questionId === q.id));
    if (!next) throw new BFiveError(409, "onboarding_done", "온보딩 질문에 모두 답했어요.");
    if (answer.questionId !== next.id) throw new BFiveError(422, "invalid_answer", "질문 순서대로 답해 주세요.");
    question = next;
    section = QUESTION_SECTION[next.id];
  }
  if (!section) throw new BFiveError(422, "invalid_answer", "알 수 없는 질문이에요.");

  // 그때 실제로 물어본 문장도 같이 남긴다: 나갔다 들어와도 이전 대화(꼬리 질문 포함)를 그대로 보여 준다
  draft.answers.push({ questionId: answer.questionId, text: answer.text.trim(), question: question.title });
  const isFollowUpAnswer = /_more$/.test(answer.questionId);
  // 꼬리 질문은 가입 질문마다 1개: 꼬리 질문의 답변에는 또 꼬리 질문을 하지 않는다 (전체 개수는 제한하지 않는다)
  const allowFollowUp = !isFollowUpAnswer;

  const mainId = answer.questionId.replace(/_more$/, "");
  const otherQuestions = allowFollowUp ? QUESTIONS.filter((q) => q.id !== mainId).map((q) => q.title) : undefined;
  const result = await writePersonaSection({
    question,
    answer,
    ...(previous ? { previous } : {}),
    section,
    draft: draft.card,
    allowFollowUp,
    ...(otherQuestions ? { otherQuestions } : {}),
  });
  if (result.kind === "followUp") {
    const followUp = { questionId: `${mainId}_more`, text: result.followUp.text.trim().slice(0, TEXT_MAX) };
    if (!followUp.text) throw new BFiveError(503, "card_writer_failed", "질문을 만들지 못했어요. 답변을 다시 보내 주세요.");
    draft.pendingFollowUp = followUp;
    draft.followUpsUsed += 1;
    await db
      .from("onboarding_drafts")
      .upsert({ user_id: user.id, draft: draft as unknown as never, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
    return { step: "followUp", followUp };
  }

  draft.pendingFollowUp = null;
  draft.card = applySection(draft.card, section, result.content);
  const remaining = QUESTIONS.find((q) => !draft.answers.some((a) => a.questionId === q.id));
  if (!remaining) {
    // 말투는 따로 묻지 않는다: 모든 질문을 마친 뒤 답변 원문 전체의 글투에서 뽑는다
    const tone = await writePersonaSection({
      question: { id: "tone", title: "" },
      answer: { questionId: "tone", text: "" },
      section: "tone",
      draft: draft.card,
      allowFollowUp: false,
      samples: draft.answers.map((a) => a.text),
    });
    if (tone.kind === "section") draft.card = applySection(draft.card, "tone", tone.content);
  }
  await db
    .from("onboarding_drafts")
    .upsert({ user_id: user.id, draft: draft as unknown as never, updated_at: new Date().toISOString() }, { onConflict: "user_id" });

  const next = QUESTIONS.find((q) => !draft.answers.some((a) => a.questionId === q.id));
  if (!next) {
    const hobbies = Array.isArray(draft.card.hobbies) && draft.card.hobbies.length > 0 ? draft.card.hobbies : ["취미 탐색 중이에요."];
    const personality =
      Array.isArray(draft.card.personality) && draft.card.personality.length > 0
        ? draft.card.personality
        : ["차분하게 대화하는 편이에요."];
    const values = Array.isArray(draft.card.values) ? draft.card.values : [];
    const tone = (typeof draft.card.tone === "string" && draft.card.tone.trim()) || "편안한 존댓말을 선호해요.";
    const ideal = typeof draft.card.ideal === "string" ? draft.card.ideal.trim() : "";

    // 상태 메시지(intro)는 여기서 넣지 않는다: 아래 defaultIntro가 AI 추천으로 채우고, 없으면 취미 문장을 보여 준다
    await db.from("personas").upsert(
      { user_id: user.id, hobbies, personality, tone, values, ideal },
      { onConflict: "user_id" },
    );
    await db.from("persona_answers").delete().eq("user_id", user.id);
    if (draft.answers.length > 0) {
      await db.from("persona_answers").insert(
        draft.answers.map((a) => ({ user_id: user.id, question_id: a.questionId, answer_text: a.text })),
      );
    }
    await db.from("onboarding_drafts").delete().eq("user_id", user.id);
    // 상태 메시지 기본값: AI가 카드로 추천한 첫 문장 (서버리스라 응답 전에 기다린다. 실패해도 가입은 그대로)
    await defaultIntro(user.id);
    return { step: "done" };
  }

  return { step: "question", nextQuestion: questionDto(next) };
}

async function listRefinements(userId: string): Promise<Refinement[]> {
  const db = await getDb();
  const { data } = await db
    .from("persona_refinements")
    .select("turn, section, question, answer_text")
    .eq("user_id", userId)
    .order("turn", { ascending: true });
  return (data ?? []).map((r) => ({
    turn: r.turn,
    section: r.section as CardSection,
    question: r.question,
    answer: r.answer_text,
  }));
}

function toRefineState(list: Refinement[]): RefineState {
  const pending = list.find((r) => r.answer === null);
  return {
    turns: list.filter((r) => r.answer !== null).length,
    maxTurns: MAX_REFINE_TURNS,
    question: pending ? { text: pending.question } : null,
  };
}

async function requirePersonaCard(userId: string): Promise<PersonaCard> {
  const db = await getDb();
  const { data } = await db.from("personas").select("*").eq("user_id", userId).maybeSingle();
  if (!data) throw new BFiveError(409, "persona_required", "먼저 토키를 만들어 주세요.");
  return toPersonaCard(data);
}

export async function getRefine(token: string | null | undefined): Promise<RefineState> {
  const user = await requireUser(token);
  await requirePersonaCard(user.id);
  return toRefineState(await listRefinements(user.id));
}

export async function nextRefineQuestion(token: string | null | undefined): Promise<RefineState> {
  const user = await requireUser(token);
  const card = await requirePersonaCard(user.id);
  const list = await listRefinements(user.id);
  if (list.some((r) => r.answer === null)) return toRefineState(list);
  if (list.length >= MAX_REFINE_TURNS) {
    throw new BFiveError(409, "refine_limit", `추가 대화는 ${MAX_REFINE_TURNS}번까지 할 수 있어요.`);
  }
  const q = await askRefineQuestion({ card, asked: list });
  const text = q.text.trim().slice(0, TEXT_MAX);
  if (!text) throw new BFiveError(503, "card_writer_failed", "추가 질문을 만들지 못했어요.");
  const db = await getDb();
  await db.from("persona_refinements").insert({
    user_id: user.id,
    turn: list.length + 1,
    section: q.section,
    question: text,
  });
  return toRefineState(await listRefinements(user.id));
}

export async function answerRefine(token: string | null | undefined, text: string): Promise<RefineState> {
  const user = await requireUser(token);
  const card = await requirePersonaCard(user.id);
  const list = await listRefinements(user.id);
  const pending = list.find((r) => r.answer === null);
  if (!pending) throw new BFiveError(409, "refine_no_question", "먼저 질문을 받아 주세요.");
  const trimmed = text.trim();
  if (!trimmed) throw new BFiveError(422, "invalid_answer", "답변을 적어 주세요.");
  if (trimmed.length > TEXT_MAX) throw new BFiveError(422, "invalid_answer", `답변은 ${TEXT_MAX}자 이내로 적어 주세요.`);

  const result = await writePersonaSection({
    question: { id: `refine_${pending.turn}`, title: pending.question },
    answer: { questionId: `refine_${pending.turn}`, text: trimmed },
    section: pending.section,
    draft: card,
    allowFollowUp: false,
    mode: "refine",
  });
  const added = (result.kind === "section" ? [result.content].flat() : []).map((x) => String(x).trim()).filter(Boolean);
  const db = await getDb();
  await db
    .from("persona_refinements")
    .update({ answer_text: trimmed, answered_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .eq("turn", pending.turn);
  // 저장하는 시점의 카드에 덧붙인다 (그사이 토키 대화에서 배운 내용을 덮어쓰지 않게)
  await appendToPersona(user.id, { [pending.section]: added });
  return toRefineState(await listRefinements(user.id));
}

export async function setOpener(token: string | null | undefined, text: string): Promise<void> {
  const user = await requireUser(token);
  await requirePersonaCard(user.id);
  const opener = text.trim();
  if (!opener || opener.length > OPENER_MAX) {
    throw new BFiveError(422, "invalid_opener", `첫마디는 1~${OPENER_MAX}자로 적어 주세요.`);
  }
  const db = await getDb();
  await db.from("personas").update({ opener }).eq("user_id", user.id);
  fireModeration({ userId: user.id, source: "opener" }, opener);
}

// ---------------------------------------------------------------- status message (intro)
/**
 * 상태 메시지(한 줄 소개): 다른 사람에게 보이는 프로필에서 사진·닉네임 아래에 한 줄로 보인다.
 * 저장된 글이 없으면 카드의 취미로 만든 문장을 보여 준다 (introFromCard).
 */
export async function getIntro(token: string | null | undefined): Promise<{ intro: string; saved: boolean }> {
  const user = await requireUser(token);
  const db = await getDb();
  const { data } = await db.from("personas").select("hobbies, intro").eq("user_id", user.id).maybeSingle();
  if (!data) throw new BFiveError(409, "persona_required", "먼저 토키를 만들어 주세요.");
  return { intro: data.intro || introFromCard({ hobbies: data.hobbies }), saved: Boolean(data.intro) };
}

/** AI 추천: 카드로 상태 메시지 후보를 만든다. 실패하면 503 (직접 쓰는 건 그대로 된다) */
export async function suggestIntros(token: string | null | undefined): Promise<string[]> {
  const user = await requireUser(token);
  const card = await requirePersonaCard(user.id);
  try {
    return await aiSuggestIntros({ card: card as unknown as CardDraft });
  } catch (err) {
    console.warn("[intro] suggest failed:", err instanceof Error ? err.message : err);
    throw new BFiveError(503, "intro_suggest_unavailable", "추천을 만들지 못했어요. 잠시 뒤 다시 시도하거나 직접 적어 주세요.");
  }
}

/** 직접 수정: 한 줄로 정리해 1~INTRO_MAX자인지 확인하고 저장한다 (DB personas_intro_length 체크와 같은 규칙) */
export async function setIntro(token: string | null | undefined, text: string): Promise<{ intro: string }> {
  const user = await requireUser(token);
  await requirePersonaCard(user.id);
  const intro = normalizeIntro(text);
  if (!intro || intro.length > INTRO_MAX) {
    throw new BFiveError(422, "invalid_intro", `상태 메시지는 1~${INTRO_MAX}자로 적어 주세요.`);
  }
  if (ASSERTIVE_LABEL.test(intro)) {
    throw new BFiveError(422, "invalid_intro", '"당신은 ○○형입니다" 같은 단정 표현은 쓸 수 없어요.');
  }
  const db = await getDb();
  const { error } = await db.from("personas").update({ intro, updated_at: new Date().toISOString() }).eq("user_id", user.id);
  if (error) throw new BFiveError(500, "save_failed", "저장하지 못했어요. 잠시 후 다시 시도해 주세요.");
  fireModeration({ userId: user.id, source: "intro" }, intro);
  return { intro };
}

/**
 * 토키를 처음 만들었을 때 상태 메시지 기본값을 AI 추천으로 채운다.
 * 이미 저장된 글이 있으면 덮어쓰지 않는다. 실패하면 로그만 남기고 취미 문장이 보인다.
 */
async function defaultIntro(userId: string): Promise<void> {
  try {
    const db = await getDb();
    const { data } = await db.from("personas").select("*").eq("user_id", userId).maybeSingle();
    if (!data || data.intro) return;
    const [first] = await aiSuggestIntros({ card: toPersonaCard(data) as unknown as CardDraft });
    if (first) await db.from("personas").update({ intro: first, updated_at: new Date().toISOString() }).eq("user_id", userId).is("intro", null);
  } catch (err) {
    console.warn("[intro] default failed:", err instanceof Error ? err.message : err);
  }
}

export async function recommendations(token: string | null | undefined): Promise<RecommendationPage> {
  const user = await requireUser(token);
  const myCard = await requirePersonaCard(user.id);
  const daily = await getDailyQuota(user.id);
  if (daily.remaining <= 0) return { items: [], daily };

  const db = await getDb();
  const [{ data: swipes }, { data: openRooms }, { data: blockRows }, { data: allUsers }, { data: allPersonas }] =
    await Promise.all([
      db.from("swipes").select("target_id").eq("swiper_id", user.id),
      db
        .from("chat_rooms")
        .select("initiator_id, partner_id")
        .is("closed_at", null)
        .or(`initiator_id.eq.${user.id},partner_id.eq.${user.id}`),
      db
        .from("blocks")
        .select("blocker_id, blocked_id")
        .or(`blocker_id.eq.${user.id},blocked_id.eq.${user.id}`),
      db.from("users").select("id, nickname, animal, gender, photo, age, is_mock, created_at").is("deleted_at", null).neq("id", user.id),
      db.from("personas").select("*"),
    ]);

  const excluded = new Set<string>();
  for (const s of swipes ?? []) excluded.add(s.target_id);
  for (const r of openRooms ?? []) {
    excluded.add(r.initiator_id === user.id ? r.partner_id : r.initiator_id);
  }
  for (const b of blockRows ?? []) {
    excluded.add(b.blocker_id === user.id ? b.blocked_id : b.blocker_id);
  }

  const personaByUser = new Map((allPersonas ?? []).map((p) => [p.user_id, p]));
  const targetGender = oppositeGender((user.gender as Gender | null) ?? null);

  // Build IDF across all cards in the service (matching PR #19/#23)
  const allCards = (allPersonas ?? []).map((p) => toPersonaCard(p));
  const idf = buildIdf(allCards.length > 0 ? allCards : [myCard]);

  const items = (allUsers ?? [])
    .filter((u) => {
      if (excluded.has(u.id)) return false;
      if (targetGender && u.gender !== targetGender) return false;
      // 연령 차이가 너무 크면 추천하지 않는다 (한쪽 연령을 모르면 거르지 않는다)
      if (ageBand(user.age, u.age) === null) return false;
      return personaByUser.has(u.id);
    })
    .map((u) => {
      const p = personaByUser.get(u.id)!;
      const card = toPersonaCard(p);
      const m = keywordMatch(myCard, card, idf);
      return {
        profile: {
          id: u.id,
          nickname: u.nickname,
          animal: u.animal as AnimalId | null,
          photo: u.photo,
          age: u.age ?? null,
          intro: p.intro || introFromCard(card),
          isMock: u.is_mock,
        },
        // 비슷한 연령대(차이 5 이하)를 먼저, 그다음 차이 10 이하, 연령을 모르는 프로필은 맨 뒤
        band: ageBand(user.age, u.age) ?? 2,
        score: m.score,
        createdAt: new Date(u.created_at).getTime(),
        seed: SEED_ORDER.get(u.id) ?? Number.MAX_SAFE_INTEGER,
      };
    })
    .sort((a, b) => a.band - b.band || b.score - a.score || a.createdAt - b.createdAt || a.seed - b.seed)
    .map(({ profile, score }) => ({ profile, score }))
    .slice(0, Math.min(20, daily.remaining));

  return { items, daily };
}

export async function resetPassed(token: string | null | undefined): Promise<void> {
  const user = await requireUser(token);
  const db = await getDb();
  await db.from("swipes").delete().eq("swiper_id", user.id).eq("liked", false);
}