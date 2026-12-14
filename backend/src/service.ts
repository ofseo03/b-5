import { EventEmitter } from 'node:events';
import { RuleError, type Answer, type Message, type NewModerationFlag, type Room, type TokiThread, type User } from './domain/model.js';
import { MAX_PERSONA_TURNS, PERSONA_MESSAGE_MAX, simulatePartnerReply, splitBubbles } from './domain/personaChat.js';
import { QUESTIONS } from './domain/questions.js';
import { ASSERTIVE_LABEL, INTRO_MAX, introFromCard, normalizeIntro } from './domain/intro.js';
import { MAX_REFINE_TURNS, ONBOARDING_LIMITS, appendWithin, isCardFull, type Refinement } from './domain/refine.js';
import { REPORT_DETAIL_MAX, isReportReason } from './domain/report.js';
import { isPhotoFor } from './domain/photos.js';
import { GENDERS, type Gender, type MockProfile, type Question } from './domain/types.js';
import { canSee, canSeeRoom } from './domain/visibility.js';
import { QUESTION_SECTION, type CardWriter, type RefineQuestion, type Section, type SectionResult } from './persona/cardWriter.js';
import type { PersonaEngine } from './persona/engine.js';
import { LoginLimiter } from './loginLimiter.js';
import type { Moderator } from './moderation.js';
import { hashPassword, validatePasswordPolicy, verifyPassword } from './password.js';
import {
  dueSurveyPhases,
  isSurveyEligible,
  normalizeAnswers,
  rangeStart,
  summarizeSurvey,
  type StudyGroup,
  type SurveyAnswerInput,
  type SurveyPhase,
  type SurveyRange,
  type SurveyRole,
  type SurveySummary,
} from './domain/survey.js';
import type { OnboardingDraft, Store } from './store/store.js';


/** 온보딩 초기 초안 */
const emptyDraft = (): OnboardingDraft => ({
  answers: [],
  card: { hobbies: [], personality: [], tone: '', values: [], ideal: '' },
  pendingFollowUp: null,
  followUpsUsed: 0,
});

/** 온보딩 답변 하나 제출 결과: 다음 질문 / 꼬리 질문 / 완료 (완성된 카드는 본인에게 돌려주지 않는다) */
export type OnboardingResult =
  | { step: 'question'; question: Question }
  | { step: 'followUp'; followUp: { questionId: string; text: string } }
  | { step: 'done' };

/**
 * 구체화 대화 진행 상태. 카드 내용은 담지 않는다 (결과 카드는 본인에게 보여 주지 않는다).
 * turns: 답한 횟수, question: 지금 답할 질문 (없으면 null)
 */
export interface RefineState {
  turns: number;
  maxTurns: number;
  question: { text: string } | null;
}

function refineState(list: Refinement[]): RefineState {
  const pending = list.find((r) => r.answer === null);
  return {
    turns: list.filter((r) => r.answer !== null).length,
    maxTurns: MAX_REFINE_TURNS,
    question: pending ? { text: pending.question } : null,
  };
}

/** 카드에서 배열로 저장하는 섹션 (PersonaCard 타입·DB 컬럼과 같음) */
const LIST_SECTIONS = new Set<Section>(['hobbies', 'personality', 'values']);

/**
 * 섹션 내용을 카드 초안에 반영한다.
 * 작성기가 어떤 모양으로 돌려주든 카드 타입에 맞춘다: 목록 섹션은 합치고(중복 제거), 문장 섹션은 바꾼다.
 * (성격은 Q2·Q5 두 답변에서 채워지므로 덮어쓰면 안 된다)
 */
export function applySection(card: OnboardingDraft['card'], section: Section, content: string[] | string): OnboardingDraft['card'] {
  const next = { ...card };
  if (LIST_SECTIONS.has(section)) {
    const items = (Array.isArray(content) ? content : [content]).map((x) => String(x).trim()).filter(Boolean);
    // 가입 질문의 한도(글자 수)까지만 담는다. 구체화 대화로 더 덧붙일 수 있다 (domain/refine.ts)
    const limit = ONBOARDING_LIMITS[section as keyof typeof ONBOARDING_LIMITS];
    (next[section] as string[]) = appendWithin(next[section] as string[], items, limit);
  } else {
    (next[section] as string) = (Array.isArray(content) ? content.join(' ') : String(content)).trim();
  }
  return next;
}
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export type ServiceEvent =
  | { type: 'message'; userId: string; roomId: string; message: Message }
  | { type: 'room'; userId: string; room: Room }
  /** 비밀번호가 바뀌어 세션 버전이 올랐다: 그보다 낮은 버전의 실시간 연결은 끊는다 */
  | { type: 'session'; userId: string; version: number };

const TEXT_MAX = 200;
const MESSAGE_MAX = 300;
/** 메시지 한 개의 저장 한도 (DB messages.body). 토키 답이 이보다 길면 잘라서 저장한다 */
const BODY_MAX = 1000;
/** 한 닉네임에 대한 로그인 실패를 접속한 곳과 상관없이 세는 한도: 접속한 곳별 한도의 이 배수 */
const LOGIN_ANY_CLIENT_FACTOR = 10;
/** 실제 대화 도배 방지: 한 사람이 이 시간 안에 보낼 수 있는 메시지 수 */
const MESSAGE_BURST_MAX = 20;
const MESSAGE_BURST_WINDOW_MS = 10 * 1000;
/** 토키 첫마디 길이 (DB personas.opener와 같음) */
export const OPENER_MAX = 80;
/** 첫마디를 아직 쓰지 않은 사람의 토키가 건네는 기본 인사 */
export const DEFAULT_OPENER = '안녕하세요! 만나서 반가워요 🙂';

export interface ServiceOptions {
  /** 가상 프로필 상대의 실제 대화 응답 지연 (데모). 0이면 요청 안에서 바로 답한다 */
  mockReplyDelayMs?: number;
  /**
   * 가상 프로필이 실제 대화 요청을 읽고 수락하기까지 걸리는 시간 (데모).
   * 수락 전에는 실제 대화가 시작되지 않는다. 기본은 응답 지연의 2배, 0이면 요청 안에서 바로 수락한다
   */
  mockAcceptDelayMs?: number;
  /** 하루에 넘길 수 있는 프로필 수 (Yes·No 모두). 0이면 제한 없음 */
  dailySwipeLimit?: number;
  /** 현재 시각 (테스트용) */
  now?: () => Date;
  /** 위험·욕설 표현 검사기. 없으면 검사하지 않는다 */
  moderator?: Moderator;
  /** 로그인 시도 제한: window 안에 이만큼 틀리면 잠시 막는다 (기본 5번 / 15분) */
  loginMaxAttempts?: number;
  loginWindowMs?: number;
  /** 실제 대화 도배 방지: 10초 안에 보낼 수 있는 메시지 수 (기본 20). 0이면 제한 없음 */
  messageBurstMax?: number;
}

/** 설문 상태: 이 매칭에서 지금 띄울 단계 */
export interface SurveyStatus {
  /** 이 매칭에서 내 역할: 요청한 사람(initiator) / 요청을 받은 사람(partner). 화면이 사전 설문 머리말을 고를 때 쓴다 */
  role: SurveyRole;
  /** 이 매칭에서 내가 한 행동으로 정해진 그룹 (A = 토키 대화 없이 바로 요청·수락, B = 토키와 대화, null = 아직 미정) */
  group: StudyGroup | null;
  /** 이 매칭이 설문 대상인지 (가상 프로필이 아니고, 내가 연 처음 3번의 매칭이거나 내가 받은 처음 3번의 요청) */
  eligible: boolean;
  /** 아직 저장하지 않았고 지금 띄울 수 있는 단계 */
  due: SurveyPhase[];
  /** 실제 대화에서 오간 메시지 수 (두 사람 합, 후속 설문 기준: 10개) */
  realMessageCount: number;
  /** 실제 대화에서 내가 보낸 메시지 수 (사후 설문 기준: 3개) */
  myRealMessageCount: number;
}

/**
 * 토키 대화방을 열 때 본인에게만 띄우는 안내.
 * 대화 내용은 요청 전까지 본인만 보지만, 내가 쓴 말에서 드러난 내 이야기는 내 토키가 배운다 (토키 대화에서 배우기).
 */
const TOKI_NOTICE =
  "지금은 상대의 AI 토키와 대화 중이에요. AI 토키는 실제 상대와 다를 수 있어요. 이 대화는 '대화하기'로 실제 대화를 요청하기 전까지 상대에게 보이지 않아요. 내가 쓴 말에서 드러난 내 이야기는 내 토키가 배워요.";

/**
 * 실제 대화를 요청받은 사람에게만 띄우는 안내: 수락·거절을 정하기 전에 요청한 사람의 AI 토키와 대화해 볼 수 있다.
 * 그 대화는 수락하기 전까지 본인만 보고, 내가 쓴 말은 내 토키가 배운다 (프론트 api/local.ts와 같은 문구).
 */
const REQUEST_TOKI_NOTICE =
  '정하기 전에 요청한 상대의 AI 토키와 이야기해 볼 수 있어요. AI 토키는 실제 상대와 다를 수 있어요. 이 대화는 내가 수락하기 전까지 상대에게 보이지 않아요. 내가 쓴 말에서 드러난 내 이야기는 내 토키가 배워요.';

export interface DailyQuota {
  limit: number;
  used: number;
  remaining: number;
}

/** 한국 시간 기준 날짜 (YYYY-MM-DD). 하루 제한은 자정(KST)에 다시 채워진다 */
export function kstDay(date: Date): string {
  return new Date(date.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export class BFiveService {
  readonly events = new EventEmitter();
  /** 로그인 실패: 닉네임 + 접속한 곳(IP) 기준 */
  private loginLimiter: LoginLimiter;
  /** 로그인 실패: 닉네임 기준 (접속한 곳을 바꿔 가며 시도하는 경우. 한도가 훨씬 높다) */
  private loginAnyClientLimiter: LoginLimiter;
  /** 실제 대화에서 보낸 메시지 (도배 방지) */
  private messageLimiter: LoginLimiter;
  /** 아직 끝나지 않은 백그라운드 작업 (조정 검사, 토키 대화에서 배우기) */
  private backgroundJobs = new Set<Promise<void>>();
  /** 사용자별 '토키 대화에서 배우기' 작업 줄 (한 사람의 카드에는 한 번에 하나씩, 들어온 순서대로 덧붙인다) */
  private learnQueues = new Map<string, Promise<void>>();

  constructor(
    readonly store: Store,
    private engine: PersonaEngine,
    private cardWriter: CardWriter,
    private options: ServiceOptions = {},
  ) {
    const clock = () => options.now?.() ?? new Date();
    const max = options.loginMaxAttempts ?? 5;
    const windowMs = options.loginWindowMs ?? 15 * 60 * 1000;
    this.loginLimiter = new LoginLimiter(max, windowMs, clock);
    this.loginAnyClientLimiter = new LoginLimiter(max * LOGIN_ANY_CLIENT_FACTOR, windowMs, clock);
    this.messageLimiter = new LoginLimiter(options.messageBurstMax ?? MESSAGE_BURST_MAX, MESSAGE_BURST_WINDOW_MS, clock);
  }

  /** 너무 많이 틀렸으면 429 */
  private checkAttempts(key: string, anyClientKey?: string) {
    const wait = Math.max(
      this.loginLimiter.retryAfterMs(key),
      anyClientKey ? this.loginAnyClientLimiter.retryAfterMs(anyClientKey) : 0,
    );
    if (wait > 0) {
      const minutes = Math.max(1, Math.ceil(wait / 60000));
      throw new HttpError(429, 'too_many_attempts', `비밀번호를 여러 번 틀렸어요. ${minutes}분 뒤에 다시 시도해 주세요.`, {
        retryAfterSeconds: Math.ceil(wait / 1000),
      });
    }
  }

  // ---------------------------------------------------------------- users
  async createUser(nickname: string, photo: string, password: string, gender: string): Promise<User> {
    const name = nickname.trim();
    if (name.length < 2 || name.length > 10) throw new HttpError(422, 'invalid_nickname', '닉네임은 2~10자로 정해 주세요.');
    if (!GENDERS.includes(gender as Gender)) throw new HttpError(422, 'invalid_gender', '성별을 골라 주세요.');
    // 프로필 사진은 고른 성별의 사람 캐릭터 중에서만 (동물 캐릭터는 이제 고르지 않는다)
    if (!isPhotoFor(photo, gender as Gender)) throw new HttpError(422, 'invalid_photo', '프로필 사진을 골라 주세요.');
    const passwordError = validatePasswordPolicy(password);
    if (passwordError) throw new HttpError(422, 'invalid_password', passwordError);
    if (await this.store.getUserByNickname(name)) {
      throw new HttpError(409, 'nickname_taken', '이미 사용 중인 닉네임이에요. 다른 별명으로 가입해 주세요.');
    }
    const passwordHash = await hashPassword(password);
    try {
      // 설문 실험 그룹은 가입할 때 정하지 않는다: 매칭마다 토키와 대화했는지로 정해진다 (Room.studyGroup)
      return await this.store.createUser(name, photo, passwordHash, gender as Gender);
    } catch (err) {
      // 가상 프로필이 쓰는 이름이거나, 같은 이름으로 동시에 가입한 경우 (닉네임 고유 제약)
      if (err instanceof RuleError && /users_nickname_unique|nickname already taken/.test(err.message)) {
        throw new HttpError(409, 'nickname_taken', '이미 사용 중인 닉네임이에요. 다른 별명으로 가입해 주세요.');
      }
      throw err;
    }
  }

  /**
   * 닉네임(ID) + 비밀번호 로그인.
   * client: 접속한 곳(IP). 실패는 닉네임 + 접속한 곳으로 센다 (다른 곳에서의 실패가 내 로그인에
   * 영향을 주지 않게). 닉네임 기준으로도 세되 한도를 훨씬 높게 둔다.
   */
  async login(nickname: string, password: string, client = ''): Promise<User> {
    const name = (nickname ?? '').trim();
    // 없는 닉네임도 같은 방식으로 센다 (어떤 닉네임이 있는지 알 수 없게)
    const key = `login:${name}|${client}`;
    const anyClientKey = `login:${name}`;
    this.checkAttempts(key, anyClientKey);
    const credential = await this.store.getUserByNickname(name);
    const ok = credential ? await verifyPassword(password ?? '', credential.passwordHash) : false;
    if (!ok) {
      this.loginLimiter.fail(key);
      this.loginAnyClientLimiter.fail(anyClientKey);
      throw new HttpError(401, 'invalid_credentials', '닉네임 또는 비밀번호가 올바르지 않아요.');
    }
    this.loginLimiter.succeed(key);
    return credential!.user;
  }

  /**
   * 탈퇴. 계정과 토키는 지우고, 열려 있던 대화방은 닫는다. 상대와 나눈 대화·설문·신고 기록은 남긴다 (store.deleteUser).
   * 닫힌 방마다 상대에게 알리고(방 나가기와 같게 보인다), 이 계정으로 연결된 실시간 연결도 끊는다.
   */
  async deleteAccount(user: User): Promise<void> {
    const closed = await this.store.deleteUser(user.id);
    for (const room of closed) this.emitClosed({ ...room, closedAt: null }, user.id);
    this.emit({ type: 'session', userId: user.id, version: Number.MAX_SAFE_INTEGER });
  }

  /** 비밀번호 바꾸기: 지금 비밀번호를 확인하고, 새 비밀번호는 가입과 같은 정책을 따른다 */
  /**
   * 비밀번호 바꾸기. 세션 버전이 올라가 다른 기기는 로그아웃된다.
   * 새 세션 버전을 돌려준다 (지금 기기에는 새 토큰을 준다).
   */
  async changePassword(user: User, currentPassword: string, newPassword: string): Promise<number> {
    const key = `password:${user.id}`;
    this.checkAttempts(key);
    const credential = await this.store.getUserByNickname(user.nickname);
    const ok = credential?.user.id === user.id && (await verifyPassword(currentPassword, credential.passwordHash));
    if (!ok) {
      this.loginLimiter.fail(key);
      // 401은 로그아웃으로 처리되므로 403으로 알린다
      throw new HttpError(403, 'wrong_password', '지금 비밀번호가 맞지 않아요.');
    }
    this.loginLimiter.succeed(key);
    const policyError = validatePasswordPolicy(newPassword);
    if (policyError) throw new HttpError(422, 'invalid_password', policyError);
    if (newPassword === currentPassword) throw new HttpError(422, 'same_password', '지금과 다른 비밀번호로 정해 주세요.');
    const version = await this.store.setPasswordHash(user.id, await hashPassword(newPassword));
    this.emit({ type: 'session', userId: user.id, version });
    return version;
  }

  async requireUser(id: string): Promise<User> {
    const user = await this.store.getUser(id);
    if (!user) throw new HttpError(401, 'unauthorized', '다시 시작해 주세요.');
    return user;
  }
  // ---------------------------------------------------------------- persona
  /** 온보딩 답변 하나를 검증한다 (메인 질문·꼬리 질문 공통) */
  private validateAnswer(answer: Answer): void {
    if (answer.text.length > TEXT_MAX) throw new HttpError(422, 'invalid_answer', `답변은 ${TEXT_MAX}자 이내로 적어 주세요.`);
    if (!answer.text.trim()) throw new HttpError(422, 'invalid_answer', '답변을 적어 주세요.');
  }

  /** 온보딩 진행 상태 조회. 없으면 null (아직 시작 전) */
  async getOnboarding(user: User): Promise<OnboardingDraft | null> {
    return this.store.getOnboardingDraft(user.id);
  }

  /**
   * 반구조화 온보딩: 정해진 질문 → 사용자 답변 → 꼬리 질문 판단 → 섹션 작성 → 다음 질문.
   * 답변 하나씩 순서대로 받는다.
   */
  async answerOnboarding(user: User, answer: Answer): Promise<OnboardingResult> {
    // 이미 토키가 있으면 가입 질문을 다시 받지 않는다 (처음부터 다시 답해 완성된 카드를 덮어쓰지 않게)
    if (await this.store.getPersona(user.id)) throw new HttpError(409, 'persona_exists', '이미 토키를 만들었어요.');
    const draft = (await this.store.getOnboardingDraft(user.id)) ?? emptyDraft();
    if (draft.answers.some((a) => a.questionId === answer.questionId)) {
      throw new HttpError(422, 'invalid_answer', '이미 답한 질문이에요.');
    }

    let question: { id: string; title: string };
    let section: Section;
    let previous: { title: string; answer: string } | undefined;
    this.validateAnswer(answer);
    if (draft.pendingFollowUp) {
      // 꼬리 질문에 대한 답변 차례
      if (answer.questionId !== draft.pendingFollowUp.questionId) {
        throw new HttpError(422, 'invalid_answer', '지금은 꼬리 질문에 답해 주세요.');
      }
      question = { id: draft.pendingFollowUp.questionId, title: draft.pendingFollowUp.text };
      const baseId = answer.questionId.replace(/_more$/, '');
      section = QUESTION_SECTION[baseId];
      // 꼬리 질문을 부른 원래 답변은 아직 카드에 쓰이지 않았다. 같이 넘겨서 그 내용이 카드에서 빠지지 않게 한다
      const base = QUESTIONS.find((q) => q.id === baseId);
      const first = draft.answers.find((a) => a.questionId === baseId);
      if (base && first) previous = { title: base.title, answer: first.text };
    } else {
      const next = QUESTIONS.find((q) => !draft.answers.some((a) => a.questionId === q.id));
      if (!next) throw new HttpError(409, 'onboarding_done', '온보딩 질문에 모두 답했어요.');
      if (answer.questionId !== next.id) throw new HttpError(422, 'invalid_answer', '질문 순서대로 답해 주세요.');
      question = next;
      section = QUESTION_SECTION[next.id];
    }
    if (!section) throw new HttpError(422, 'invalid_answer', '알 수 없는 질문이에요.');
    draft.answers.push(answer);

    // 꼬리 질문은 가입 질문마다 1개: 꼬리 질문의 답변에는 또 꼬리 질문을 하지 않는다 (전체 개수는 제한하지 않는다)
    const isFollowUpAnswer = /_more$/.test(answer.questionId);
    const allowFollowUp = !isFollowUpAnswer;

    // 꼬리 질문이 다른 가입 질문과 겹치지 않게 다른 질문들을 함께 넘긴다
    const mainId = answer.questionId.replace(/_more$/, '');
    const otherQuestions = allowFollowUp ? QUESTIONS.filter((q) => q.id !== mainId).map((q) => q.title) : undefined;

    let result: SectionResult;
    try {
      result = await this.cardWriter.writeSection({ question, answer, previous, section, draft: draft.card, allowFollowUp, otherQuestions });
    } catch (err) {
      // 카드 작성 실패 원인을 그대로 클라이언트에 노출한다
      throw new HttpError(503, 'card_writer_failed', err instanceof Error ? err.message : '토키 카드 작성에 실패했어요.');
    }

    if (result.kind === 'followUp') {
      // 꼬리 질문 id는 서버가 정한다 (작성기가 준 id를 그대로 쓰면, 형식이 어긋났을 때 그 질문에 영영 답할 수 없다)
      const followUp = { questionId: `${mainId}_more`, text: result.followUp.text.trim().slice(0, TEXT_MAX) };
      if (!followUp.text) throw new HttpError(503, 'card_writer_failed', '질문을 만들지 못했어요. 답변을 다시 보내 주세요.');
      draft.pendingFollowUp = followUp;
      draft.followUpsUsed += 1;
      await this.store.saveOnboardingDraft(user.id, draft);
      return { step: 'followUp', followUp };
    }

    draft.pendingFollowUp = null;
    draft.card = applySection(draft.card, section, result.content);

    const next = QUESTIONS.find((q) => !draft.answers.some((a) => a.questionId === q.id));
    if (!next) {
      // 말투는 따로 묻지 않는다: 모든 질문을 마친 뒤 답변 원문 전체의 글투에서 뽑는다.
      // 실패하면 이번 답변을 저장하지 않으므로 마지막 답변을 다시 보내면 된다
      let tone: SectionResult;
      try {
        tone = await this.cardWriter.writeSection({
          question: { id: 'tone', title: '' },
          answer: { questionId: 'tone', text: '' },
          section: 'tone',
          draft: draft.card,
          allowFollowUp: false,
          samples: draft.answers.map((a) => a.text),
        });
      } catch (err) {
        throw new HttpError(503, 'card_writer_failed', err instanceof Error ? err.message : '토키 카드 작성에 실패했어요.');
      }
      if (tone.kind === 'section') draft.card = applySection(draft.card, 'tone', tone.content);
      // 모든 질문 완료: 카드 확정 저장
      await this.store.savePersona(user.id, draft.answers, draft.card);
      await this.store.deleteOnboardingDraft(user.id);
      // 상태 메시지 기본값: AI가 카드로 추천한 첫 문장을 넣어 둔다 (응답을 기다리지 않는다)
      this.defaultIntro(user.id);
      return { step: 'done' };
    }
    await this.store.saveOnboardingDraft(user.id, draft);
    return { step: 'question', question: next };
  }

  // ---------------------------------------------------------------- persona refine
  private async requireCard(user: User) {
    const persona = await this.store.getPersona(user.id);
    if (!persona) throw new HttpError(409, 'persona_required', '먼저 토키를 만들어 주세요.');
    // 카드만 돌려준다. 한 줄 소개·첫마디·플래그는 카드 작성기(LLM)에 넘기지도, 카드와 함께 다시 저장하지도 않는다
    const { intro: _intro, opener: _opener, flagCount: _flagCount, doc: _doc, ...card } = persona;
    return card;
  }

  /** 구체화 대화 진행 상태 */
  async getRefine(user: User): Promise<RefineState> {
    await this.requireCard(user);
    return refineState(await this.store.listRefinements(user.id));
  }

  /**
   * 구체화 대화의 다음 질문. 답하지 않은 질문이 있으면 그 질문을 그대로 돌려준다.
   * 질문은 카드 작성기(LLM)가 지금 카드를 보고 정한다. 5회를 모두 썼으면 409.
   */
  async nextRefineQuestion(user: User): Promise<RefineState> {
    const card = await this.requireCard(user);
    const list = await this.store.listRefinements(user.id);
    if (list.some((r) => r.answer === null)) return refineState(list);
    if (list.length >= MAX_REFINE_TURNS) {
      throw new HttpError(409, 'refine_limit', `추가 대화는 ${MAX_REFINE_TURNS}번까지 할 수 있어요.`);
    }
    let question: RefineQuestion;
    try {
      question = await this.cardWriter.askRefine({ card, asked: list });
    } catch (err) {
      throw new HttpError(503, 'card_writer_failed', err instanceof Error ? err.message : '추가 질문을 만들지 못했어요.');
    }
    const text = question.text.trim().slice(0, TEXT_MAX);
    if (!text) {
      throw new HttpError(503, 'card_writer_failed', '추가 질문을 만들지 못했어요. 잠시 후 다시 시도해 주세요.');
    }
    await this.store.addRefineQuestion(user.id, question.section, text);
    return refineState(await this.store.listRefinements(user.id));
  }

  /**
   * 구체화 대화 답변. 답변에서 새로 드러난 내용만 카드에 덧붙인다 (기존 내용은 그대로).
   * 응답에는 진행 상태만 담는다.
   */
  async answerRefine(user: User, text: string): Promise<RefineState> {
    const card = await this.requireCard(user);
    const list = await this.store.listRefinements(user.id);
    const pending = list.find((r) => r.answer === null);
    if (!pending) throw new HttpError(409, 'refine_no_question', '먼저 질문을 받아 주세요.');
    const answer: Answer = { questionId: `refine_${pending.turn}`, text };
    this.validateAnswer(answer);

    let result: SectionResult;
    try {
      result = await this.cardWriter.writeSection({
        question: { id: answer.questionId, title: pending.question },
        answer,
        section: pending.section,
        draft: card,
        allowFollowUp: false,
        mode: 'refine',
        // 말투는 글투에서 뽑는다: 추가 대화에서 쓴 답변 원문을 모두 넘긴다
        samples: pending.section === 'tone' ? [...list.flatMap((r) => (r.answer ? [r.answer] : [])), answer.text] : undefined,
      });
    } catch (err) {
      throw new HttpError(503, 'card_writer_failed', err instanceof Error ? err.message : '토키 카드 작성에 실패했어요.');
    }
    const added = (result.kind === 'section' ? [result.content].flat() : []).map((x) => String(x).trim()).filter(Boolean);
    // 저장하는 시점의 카드에 덧붙인다 (그사이 토키 대화에서 배운 내용을 덮어쓰지 않게)
    await this.store.answerRefinement(user.id, pending.turn, text.trim(), pending.section, added);
    return refineState(await this.store.listRefinements(user.id));
  }

  // ---------------------------------------------------------------- persona opener
  /**
   * 토키 첫마디: 상대가 내 프로필에 Yes를 누르면 내 AI 토키가 이 말로 대화를 시작한다.
   * 주인이 직접 쓰며, 언제든 다시 쓸 수 있다 (이미 열린 방의 첫마디는 바뀌지 않는다).
   */
  async setOpener(user: User, text: string): Promise<void> {
    await this.requireCard(user);
    const opener = text.trim();
    if (!opener || opener.length > OPENER_MAX) {
      throw new HttpError(422, 'invalid_opener', `첫마디는 1~${OPENER_MAX}자로 적어 주세요.`);
    }
    await this.store.setOpener(user.id, opener);
    this.moderate({ userId: user.id, source: 'opener' }, opener);
  }

  // ---------------------------------------------------------------- status message (intro)
  /**
   * 상태 메시지(한 줄 소개): 다른 사람에게 보이는 프로필에서 사진·닉네임 아래에 한 줄로 보인다.
   * 저장된 글이 없으면(AI 기본값이 아직 없거나 실패) 카드의 취미로 만든 문장을 보여 준다 (introFromCard).
   */
  async getIntro(user: User): Promise<{ intro: string; saved: boolean }> {
    const persona = await this.store.getPersona(user.id);
    if (!persona) throw new HttpError(409, 'persona_required', '먼저 토키를 만들어 주세요.');
    const { intro, opener: _opener, flagCount: _flagCount, doc: _doc, ...card } = persona;
    return { intro: intro || introFromCard(card), saved: Boolean(intro) };
  }

  /** AI 추천: 카드로 상태 메시지 후보를 만든다. 키가 없거나 실패하면 503 (직접 쓰는 건 그대로 된다) */
  async suggestIntros(user: User): Promise<string[]> {
    const card = await this.requireCard(user);
    if (!this.cardWriter.ready) throw new HttpError(503, 'intro_suggest_unavailable', '지금은 AI 추천을 쓸 수 없어요. 직접 적어 주세요.');
    try {
      return await this.cardWriter.suggestIntros({ card });
    } catch (err) {
      console.warn('[intro] suggest failed:', err instanceof Error ? err.message : err);
      throw new HttpError(503, 'intro_suggest_unavailable', '추천을 만들지 못했어요. 잠시 뒤 다시 시도하거나 직접 적어 주세요.');
    }
  }

  /** 직접 수정: 한 줄로 정리해 1~INTRO_MAX자인지 확인하고 저장한다 (DB personas_intro_length 체크와 같은 규칙) */
  async setIntro(user: User, text: string): Promise<{ intro: string }> {
    await this.requireCard(user);
    const intro = normalizeIntro(text);
    if (!intro || intro.length > INTRO_MAX) {
      throw new HttpError(422, 'invalid_intro', `상태 메시지는 1~${INTRO_MAX}자로 적어 주세요.`);
    }
    // CLAUDE.md 카피 규칙: 단정 표현 금지 (DB 체크와 같은 규칙)
    if (ASSERTIVE_LABEL.test(intro)) {
      throw new HttpError(422, 'invalid_intro', '"당신은 ○○형입니다" 같은 단정 표현은 쓸 수 없어요.');
    }
    await this.store.setIntro(user.id, intro);
    this.moderate({ userId: user.id, source: 'intro' }, intro);
    return { intro };
  }

  /**
   * 토키를 처음 만들었을 때 상태 메시지 기본값을 AI 추천으로 채운다 (백그라운드).
   * 그사이 사용자가 직접 저장했으면 덮어쓰지 않는다 (onlyIfEmpty). 실패하면 로그만 남기고 취미 문장이 보인다.
   */
  private defaultIntro(userId: string) {
    if (!this.cardWriter.ready) return;
    const job = (async () => {
      const persona = await this.store.getPersona(userId);
      if (!persona || persona.intro) return;
      const { intro: _intro, opener: _opener, flagCount: _flagCount, doc: _doc, ...card } = persona;
      const [first] = await this.cardWriter.suggestIntros({ card });
      if (first) await this.store.setIntro(userId, first, { onlyIfEmpty: true });
    })().catch((err) => console.warn('[intro] default failed:', err instanceof Error ? err.message : err));
    this.track(job);
  }

  // ---------------------------------------------------------------- moderation
  /**
   * 사용자가 쓴 글을 조정 API로 검사한다. 응답을 기다리지 않으며 글을 막지도 않는다.
   * 위험·욕설 표현으로 판정되면 DB에 플래그를 남기고, 그 사람의 토키에 표시된다.
   */
  private moderate(flag: Omit<NewModerationFlag, 'categories'>, text: string) {
    const moderator = this.options.moderator;
    if (!moderator) return;
    const job: Promise<void> = moderator
      .check(text)
      .then(async (result) => {
        if (result.flagged) await this.store.addModerationFlag({ ...flag, categories: result.categories });
      })
      .catch((err) => console.warn('[moderation] check failed:', err instanceof Error ? err.message : err));
    this.track(job);
  }

  /** 백그라운드 작업을 기록해 둔다 (끝나면 지운다) */
  private track(job: Promise<void>) {
    this.backgroundJobs.add(job);
    void job.finally(() => this.backgroundJobs.delete(job));
  }

  /** 진행 중인 백그라운드 작업(조정 검사, 토키 대화에서 배우기)이 끝날 때까지 기다린다 (서버 종료·테스트용) */
  async backgroundIdle(): Promise<void> {
    while (this.backgroundJobs.size) await Promise.all([...this.backgroundJobs]);
  }

  // ---------------------------------------------------------------- learn from chat
  /**
   * 토키 대화에서 배우기: 상대 토키와 나눈 대화에서 내가 쓴 메시지를 읽고, 새로 드러난 내 이야기를 내 토키 카드에 덧붙인다
   * (Yes를 누른 사람이 상대 토키와 나눈 대화도, 요청을 받은 사람이 요청한 사람의 토키와 나눈 대화도 같다).
   * 응답을 기다리지 않는 백그라운드 작업이라 채팅에는 영향이 없다 (실패해도 로그만 남긴다).
   * 기존 카드 내용은 지우거나 바꾸지 않고, 구체화 대화와 같은 섹션 한도(REFINE_LIMITS) 안에서만 덧붙인다.
   * 결과는 화면·API 응답에 담지 않는다 (카드는 본인에게 보여 주지 않는다).
   */
  private learnFromChat(userId: string, history: { from: 'user' | 'persona'; text: string }[], message: string) {
    if (!this.cardWriter.ready) return;
    const partnerLine = [...history].reverse().find((t) => t.from === 'persona')?.text ?? null;
    const earlier = history.filter((t) => t.from === 'user').map((t) => t.text);
    const run = async () => {
      const persona = await this.store.getPersona(userId);
      if (!persona) return;
      const { intro: _intro, opener: _opener, flagCount: _flagCount, ...card } = persona;
      if (isCardFull(card)) return;
      const raw = await this.cardWriter.learnFromChat({ card, partnerLine, message, earlier });
      if (Object.keys(raw).length) await this.store.appendToPersona(userId, raw);
    };
    const job = (this.learnQueues.get(userId) ?? Promise.resolve())
      .then(run)
      .catch((err) => console.warn('[learn] card update failed:', err instanceof Error ? err.message : err));
    this.learnQueues.set(userId, job);
    void job.then(() => {
      if (this.learnQueues.get(userId) === job) this.learnQueues.delete(userId);
    });
    this.track(job);
  }

  // ---------------------------------------------------------------- explore
  /** 오늘 넘긴 수와 남은 수. 제한이 없으면 null */
  async dailyQuota(user: User): Promise<DailyQuota | null> {
    const limit = this.options.dailySwipeLimit ?? 0;
    if (limit <= 0) return null;
    const used = await this.store.getDailySwipes(user.id, kstDay(this.options.now?.() ?? new Date()));
    return { limit, used, remaining: Math.max(0, limit - used) };
  }

  /** 추천 목록. 하루 제한이 있으면 오늘 남은 수만큼만 돌려준다 */
  async recommendations(user: User, limit = 20) {
    if (!(await this.store.getPersona(user.id))) throw new HttpError(409, 'persona_required', '먼저 토키를 만들어 주세요.');
    const daily = await this.dailyQuota(user);
    const items = await this.store.recommend(user.id, daily ? Math.min(limit, daily.remaining) : limit);
    return { items: daily?.remaining === 0 ? [] : items, daily };
  }

  /**
   * Yes / No. 한 사람의 스와이프는 한 번에 하나씩 처리한다
   * (하루 한도 확인과 횟수 올리기 사이에 다른 요청이 끼어들어 한도를 넘기지 않게).
   */
  swipe(user: User, targetId: string, liked: boolean): Promise<Room | null> {
    return this.serial(`swipe:${user.id}`, () => this.swipeNow(user, targetId, liked));
  }

  private async swipeNow(user: User, targetId: string, liked: boolean): Promise<Room | null> {
    // 토키 없이 방을 열면 상대가 요청을 받았을 때 보여 줄 프로필이 없다
    if (!(await this.store.getPersona(user.id))) throw new HttpError(409, 'persona_required', '먼저 토키를 만들어 주세요.');
    const notFound = () => new HttpError(404, 'not_found', '프로필을 찾을 수 없어요.');
    const target = await this.store.getUser(targetId);
    if (!target || target.id === user.id) throw notFound();
    // 차단한 사이라는 사실은 알리지 않는다
    if (await this.store.isBlocked(user.id, target.id)) throw notFound();
    // 토키가 없는 사람은 추천에 나오지 않고, 넘길 수도 없다 (방을 열어도 토키와 대화할 수 없다)
    const partnerPersona = await this.store.getPersona(target.id);
    if (!partnerPersona) throw notFound();

    const prior = await this.store.getSwipe(user.id, target.id);
    const existing = await this.store.findOpenRoom(user.id, target.id);
    const unavailable = () => new HttpError(409, 'not_available', '지금은 이 프로필과 대화를 시작할 수 없어요. 다음 프로필을 볼게요.');
    // 상대가 먼저 나를 Yes 하고 토키와 대화 중인 방이 있다: 나는 아직 그 방을 볼 수 없다.
    // 기록도 횟수도 남기지 않는다 (그 방이 닫히면 추천에 다시 나온다)
    if (existing && !canSeeRoom(existing, user.id)) throw unavailable();
    if (prior === true) {
      // 이미 Yes 한 사람: 열린 방이 있으면 그 방으로, 없으면(거절당했거나 나간 방) 새 방을 열지 않는다
      if (existing) return existing;
      throw new HttpError(409, 'already_swiped', '이미 대화를 나눴던 프로필이에요.');
    }
    // 하루 한도는 처음 넘기는 프로필에만 쓴다 (이미 넘긴 프로필을 다시 보내도 또 세지 않는다)
    const daily = prior === null ? await this.dailyQuota(user) : null;
    if (daily && daily.remaining <= 0) {
      throw new HttpError(429, 'daily_limit', '오늘 볼 수 있는 프로필을 모두 봤어요. 내일 새 프로필을 보여 드릴게요.', daily);
    }
    const record = async () => {
      await this.store.swipe(user.id, target.id, liked);
      if (daily) await this.store.addDailySwipe(user.id, kstDay(this.options.now?.() ?? new Date()));
    };
    if (!liked) {
      if (prior === null) await record();
      return null;
    }
    // 내가 볼 수 있는 열린 방이 이미 있다 (상대가 보낸 요청 등): 그 방으로 간다
    if (existing) {
      await record();
      return existing;
    }
    // 모두 같은 방(토키 단계)으로 시작한다. 토키와 대화할지, 바로 '대화하기'를 누를지는 본인이 정하고
    // 그 행동으로 설문 실험 그룹이 정해진다 (A = 대화 없이 요청, B = 토키와 대화. Room.studyGroup)
    // 방을 먼저 만들고, 만들어진 뒤에 기록과 횟수를 남긴다 (방을 못 만들면 횟수만 줄고 프로필이 사라지는 일이 없게)
    let room: Room;
    try {
      room = await this.store.createRoom(user.id, target.id);
    } catch (err) {
      // 같은 순간에 상대도 나를 Yes 해서 방이 먼저 생겼거나(room_exists), 그사이 차단됐다(blocked)
      if (err instanceof RuleError && err.code === 'room_exists') throw unavailable();
      if (err instanceof RuleError && err.code === 'blocked') throw notFound();
      throw err;
    }
    await record();
    await this.store.addMessage({
      roomId: room.id,
      senderType: 'system',
      phase: 'persona',
      kind: 'notice',
      audienceId: user.id,
      body: TOKI_NOTICE,
    });
    // 상대가 써 둔 첫마디로 AI 토키가 먼저 말을 건다 (모의 대화 횟수에는 들어가지 않는다)
    await this.store.addMessage({ roomId: room.id, senderType: 'persona', phase: 'persona', body: partnerPersona.opener || DEFAULT_OPENER });
    return (await this.store.getRoom(room.id))!;
  }

  // ---------------------------------------------------------------- rooms
  async requireRoom(user: User, roomId: string): Promise<Room> {
    const room = await this.store.getRoom(roomId);
    if (!room || (room.initiatorId !== user.id && room.partnerId !== user.id)) {
      throw new HttpError(404, 'not_found', '대화방을 찾을 수 없어요.');
    }
    // 실제 대화를 요청받기 전에는 partner에게 방의 존재도 알리지 않는다 (닫힌 방이어도)
    if (!canSeeRoom({ ...room, closedAt: null }, user.id)) throw new HttpError(404, 'not_found', '대화방을 찾을 수 없어요.');
    if (room.closedAt) throw new HttpError(410, 'room_closed', '이 대화방은 닫혔어요.');
    return room;
  }

  async messages(user: User, roomId: string) {
    const room = await this.requireRoom(user, roomId);
    return { room, messages: await this.store.visibleMessages(room.id, user.id) };
  }

  /**
   * 한 방의 메시지 보내기와 실제 대화 시작은 한 번에 하나씩, 들어온 순서대로 처리한다.
   * AI 페르소나의 답장을 기다리는 중에 '대화하기'가 들어오면 그 답장을 저장한 뒤에 넘어간다
   * (먼저 넘어가 버리면 페르소나 대화가 끝난 방이라 답장을 저장할 수 없어 사라진다).
   */
  private inRoom<T>(roomId: string, task: () => Promise<T>): Promise<T> {
    return this.serial(`room:${roomId}`, task);
  }

  /** 같은 키의 작업을 들어온 순서대로 하나씩 처리한다 (서버 한 대 기준) */
  private serialTasks = new Map<string, Promise<void>>();
  private serial<T>(key: string, task: () => Promise<T>): Promise<T> {
    const run = (this.serialTasks.get(key) ?? Promise.resolve()).then(task);
    const tail = run.then(
      () => {},
      () => {},
    );
    this.serialTasks.set(key, tail);
    void tail.then(() => {
      if (this.serialTasks.get(key) === tail) this.serialTasks.delete(key);
    });
    return run;
  }

  /**
   * expected: 보내는 사람 화면이 알고 있던 단계. 그사이 상대가 수락해 실제 대화로 바뀌었으면 보내지 않고 알려 준다
   * (토키에게 쓴 글이 실제 상대에게 가지 않게). 없으면 확인하지 않는다.
   */
  sendMessage(user: User, roomId: string, text: string, expected?: Room['mode']): Promise<Message[]> {
    return this.inRoom(roomId, () => this.sendMessageNow(user, roomId, text, expected));
  }

  private async sendMessageNow(user: User, roomId: string, text: string, expected?: Room['mode']): Promise<Message[]> {
    const room = await this.requireRoom(user, roomId);
    if (expected && expected !== room.mode) {
      throw new HttpError(
        409,
        'phase_changed',
        room.mode === 'real'
          ? '상대가 수락해서 이제 실제 대화예요. 보낼 글을 다시 확인해 주세요.'
          : '아직 실제 대화가 시작되지 않았어요.',
      );
    }
    const body = text.trim();
    if (!body || body.length > MESSAGE_MAX) throw new HttpError(422, 'invalid_message', `메시지는 1~${MESSAGE_MAX}자로 보내 주세요.`);
    const created: Message[] = [];

    if (room.mode === 'persona') {
      // 토키 대화는 둘이다. initiator는 partner의 토키와(Yes를 누른 뒤), partner는 initiator의 토키와 대화한다.
      // partner는 실제 대화를 요청받은 방만 볼 수 있으므로(requireRoom), 여기까지 왔다면 요청을 받은 뒤다:
      // 수락·거절을 정하기 전에 요청한 사람의 토키와 이야기해 본다. 횟수는 각자 따로 센다
      const thread: TokiThread = room.initiatorId === user.id ? 'initiator' : 'partner';
      const tokiOwnerId = thread === 'initiator' ? room.partnerId : room.initiatorId;
      const turn = thread === 'initiator' ? room.personaTurns : room.partnerPersonaTurns;
      // 상대 토키에게는 짧게: 한 번에 PERSONA_MESSAGE_MAX자까지 (실제 대화는 MESSAGE_MAX자)
      if (body.length > PERSONA_MESSAGE_MAX) {
        throw new HttpError(422, 'invalid_message', `AI 토키에게는 한 번에 ${PERSONA_MESSAGE_MAX}자까지 보낼 수 있어요.`);
      }
      if (turn >= MAX_PERSONA_TURNS) {
        throw new HttpError(
          409,
          'persona_turn_limit',
          thread === 'initiator'
            ? `모의 대화 ${MAX_PERSONA_TURNS}회를 모두 사용했어요. '대화하기'로 실제 상대와 이어가 보세요.`
            : `모의 대화 ${MAX_PERSONA_TURNS}회를 모두 사용했어요. 수락하면 실제 상대와 이어갈 수 있어요.`,
        );
      }
      const profile = await this.profileOf(tokiOwnerId);
      const history = (await this.store.personaHistory(room.id, thread)).map((m) => ({
        from: m.senderType === 'user' ? ('user' as const) : ('persona' as const),
        text: m.body,
      }));

      const mine = await this.store.addMessage({ roomId: room.id, senderType: 'user', senderUserId: user.id, phase: 'persona', body });
      created.push(mine);
      this.moderate({ userId: user.id, roomId: room.id, messageId: mine.id, source: 'message' }, body);
      // 내가 쓴 메시지에서 드러난 내 이야기를 내 토키 카드에 덧붙인다 (백그라운드, 답장을 기다리지 않는다)
      this.learnFromChat(user.id, history, body);

      // requested: 이 토키의 주인이 먼저 실제 대화를 요청했고, 상대가 받을지 정하기 전에 토키와 이야기하는 대화
      const reply = await this.engine.reply({ profile, history, userText: body, turn, requested: thread === 'partner' });
      // 문서 원문이 있는 토키는 그 사람처럼 짧은 말을 여러 번 나눠 보낸다 (줄마다 말풍선 하나)
      for (const part of profile.doc ? splitBubbles(reply) : [reply]) {
        const text = part.trim().slice(0, BODY_MAX);
        if (text) {
          created.push(await this.store.addMessage({ roomId: room.id, senderType: 'persona', personaUserId: tokiOwnerId, phase: 'persona', body: text }));
        }
      }

      if (turn + 1 >= MAX_PERSONA_TURNS) {
        created.push(
          await this.store.addMessage({
            roomId: room.id,
            senderType: 'system',
            phase: 'persona',
            kind: 'notice',
            audienceId: user.id,
            body:
              thread === 'initiator'
                ? `모의 대화 ${MAX_PERSONA_TURNS}회를 모두 사용했어요. '대화하기'로 실제 상대와 이어가거나, 방을 나가 다음 프로필을 볼 수 있어요.`
                : `모의 대화 ${MAX_PERSONA_TURNS}회를 모두 사용했어요. 수락하면 실제 상대와 이어가고, 거절하면 이 방은 닫혀요.`,
          }),
        );
      }
      // initiator의 토키 대화: 요청 전에는 본인에게만, 요청한 뒤에는 상대(요청을 받은 사람)에게도 전달된다.
      // partner의 토키 대화: 수락하기 전까지 본인에게만 전달된다 (canSee)
      await this.broadcast(room, created);
      return created;
    }

    // 도배 방지: 짧은 시간에 너무 많이 보내면 잠시 막는다
    const burstKey = `message:${user.id}`;
    if ((this.options.messageBurstMax ?? MESSAGE_BURST_MAX) > 0) {
      if (this.messageLimiter.retryAfterMs(burstKey) > 0) {
        throw new HttpError(429, 'too_fast', '메시지를 너무 빠르게 보내고 있어요. 잠시 뒤에 다시 보내 주세요.');
      }
      this.messageLimiter.fail(burstKey);
    }
    const mine = await this.store.addMessage({ roomId: room.id, senderType: 'user', senderUserId: user.id, phase: 'real', body });
    created.push(mine);
    this.moderate({ userId: user.id, roomId: room.id, messageId: mine.id, source: 'message' }, body);
    await this.broadcast(room, created);
    await this.maybeSimulatePartner(room, user, body);
    return created;
  }

  /**
   * '대화하기': initiator가 실제 대화를 요청한다. partner는 그동안의 토키 대화를 보고 수락·거절을 정한다.
   * partner도 정하기 전에 initiator의 AI 토키와 대화해 볼 수 있다 (sendMessage, 최대 MAX_PERSONA_TURNS회).
   * 같은 방에서 partner가 수락(동의)해야만 실제 대화가 시작된다. 요청만으로는 시작되지 않는다.
   * 가상 프로필(데모)도 같은 절차를 거친다: 요청을 받고 잠시 뒤 수락한다 (scheduleMockConsent).
   */
  requestRealChat(user: User, roomId: string): Promise<{ room: Room; messages: Message[] }> {
    return this.inRoom(roomId, () => this.requestRealChatNow(user, roomId));
  }

  private async requestRealChatNow(user: User, roomId: string): Promise<{ room: Room; messages: Message[] }> {
    const before = await this.requireRoom(user, roomId);
    if (before.mode === 'real') return { room: before, messages: await this.store.visibleMessages(before.id, user.id) };
    if (before.initiatorId !== user.id) {
      throw new HttpError(403, 'not_initiator', '실제 대화 요청은 상대에게 관심을 보낸 사람만 할 수 있어요.');
    }
    const requested = await this.store.requestRealChat(before.id, user.id);
    const partner = await this.store.getUser(requested.partnerId);
    if (!before.realRequestedAt) {
      // 요청을 받은 사람도 정하기 전에 요청한 사람의 AI 토키와 대화해 볼 수 있다: 본인에게만 안내를 띄우고,
      // 요청한 사람이 써 둔 첫마디로 그 토키가 먼저 말을 건다 (모의 대화 횟수에는 들어가지 않는다).
      // 수락하기 전까지 요청한 사람에게는 보이지 않는다. 가상 프로필은 토키와 대화하지 않으므로 넣지 않는다
      if (partner && !partner.isMock) {
        const mine = await this.store.getPersona(user.id);
        await this.store.addMessage({
          roomId: requested.id,
          senderType: 'system',
          phase: 'persona',
          kind: 'notice',
          audienceId: requested.partnerId,
          body: REQUEST_TOKI_NOTICE,
        });
        await this.store.addMessage({
          roomId: requested.id,
          senderType: 'persona',
          personaUserId: user.id,
          phase: 'persona',
          body: mine?.opener || DEFAULT_OPENER,
        });
      }
      // 상대 목록에 요청이 나타나도록 알린다 (이때부터 상대도 토키 대화를 볼 수 있다)
      for (const id of [requested.initiatorId, requested.partnerId]) this.emit({ type: 'room', userId: id, room: requested });
    }
    // 가상 프로필도 바로 시작하지 않고, 요청을 읽고 수락(동의)한 뒤에 실제 대화로 넘어간다
    if (partner?.isMock) await this.scheduleMockConsent(requested.id, user, partner.id);
    const room = (await this.store.getRoom(requested.id))!;
    return { room, messages: await this.store.visibleMessages(room.id, user.id) };
  }

  /** partner가 요청을 수락: 같은 방에서 실제 대화가 시작된다 */
  acceptRealChat(user: User, roomId: string): Promise<{ room: Room; messages: Message[] }> {
    return this.inRoom(roomId, () => this.acceptRealChatNow(user, roomId));
  }

  private async acceptRealChatNow(user: User, roomId: string): Promise<{ room: Room; messages: Message[] }> {
    const before = await this.requireRoom(user, roomId);
    if (before.mode === 'real') return { room: before, messages: await this.store.visibleMessages(before.id, user.id) };
    if (before.partnerId !== user.id) throw new HttpError(403, 'not_partner', '요청을 받은 사람만 수락할 수 있어요.');
    if (!before.realRequestedAt) throw new HttpError(409, 'real_not_requested', '아직 실제 대화 요청이 없어요.');
    const room = await this.beginRealChat(before, user.id);
    return { room, messages: await this.store.visibleMessages(room.id, user.id) };
  }

  /** partner가 요청을 거절: 방이 닫힌다. initiator에게는 방을 나간 것과 같게 보인다 */
  async declineRealChat(user: User, roomId: string): Promise<void> {
    const room = await this.requireRoom(user, roomId);
    if (room.partnerId !== user.id) throw new HttpError(403, 'not_partner', '요청을 받은 사람만 거절할 수 있어요.');
    if (room.mode === 'real') throw new HttpError(409, 'real_started', '이미 실제 대화가 시작됐어요. 방 나가기를 이용해 주세요.');
    if (!room.realRequestedAt) throw new HttpError(409, 'real_not_requested', '아직 실제 대화 요청이 없어요.');
    await this.store.closeRoom(room.id, user.id);
    this.emitClosed(room, user.id);
  }

  private async beginRealChat(before: Room, partnerId: string): Promise<Room> {
    const room = await this.store.startRealChat(before.id, partnerId);
    for (const id of [room.initiatorId, room.partnerId]) this.emit({ type: 'room', userId: id, room });
    const all = await this.store.visibleMessages(room.id, room.partnerId);
    await this.broadcast(room, all.filter((m) => m.kind === 'transition'));
    return room;
  }

  async leave(user: User, roomId: string) {
    const room = await this.store.getRoom(roomId);
    if (!room || (room.initiatorId !== user.id && room.partnerId !== user.id) || room.closedAt) {
      throw new HttpError(404, 'not_found', '대화방을 찾을 수 없어요.');
    }
    await this.store.closeRoom(room.id, user.id);
    this.emitClosed(room, user.id);
  }

  /** 방이 닫혔다고 상대에게 알린다. 상대가 아직 볼 수 없던 방(요청 전 토키 대화)은 알리지 않는다 */
  private emitClosed(room: Room, closedBy: string) {
    const otherId = room.initiatorId === closedBy ? room.partnerId : room.initiatorId;
    if (!canSeeRoom(room, otherId)) return;
    this.emit({ type: 'room', userId: otherId, room: { ...room, closedAt: new Date() } });
  }

  // ---------------------------------------------------------------- 신고 · 차단
  /** 차단: 열린 방을 닫고, 이후 서로 추천에 나오지 않으며 새 방을 열 수 없다. 차단했다는 사실은 상대에게 알리지 않는다 */
  async block(user: User, targetId: string): Promise<void> {
    const target = await this.store.getUser(targetId);
    if (!target || target.id === user.id) throw new HttpError(404, 'not_found', '상대를 찾을 수 없어요.');
    await this.blockAndClose(user.id, target.id);
  }

  /** 차단하면 열려 있던 방이 닫힌다. 상대 화면에는 방을 나간 것과 같게 보인다 */
  private async blockAndClose(userId: string, targetId: string) {
    const open = await this.store.findOpenRoom(userId, targetId);
    await this.store.block(userId, targetId);
    if (open) this.emitClosed(open, userId);
  }

  /** 내가 차단한 사람들 (닉네임·동물·소개만) */
  async listBlocks(user: User) {
    const blocks = await this.store.listBlocks(user.id);
    const items = await Promise.all(
      blocks.map(async (b) => {
        const u = await this.store.getUser(b.userId);
        if (!u) return null;
        const persona = await this.store.getPersona(u.id);
        return {
          profile: { id: u.id, nickname: u.nickname, animal: u.animal, photo: u.photo ?? null, intro: persona ? persona.intro || introFromCard(persona) : '', isMock: u.isMock },
          blockedAt: b.createdAt.getTime(),
        };
      }),
    );
    return items.filter((x) => x !== null);
  }

  /** 차단 풀기: 다시 추천에 나올 수 있다 (상대도 나를 차단했다면 그대로). 닫힌 대화방은 다시 열리지 않는다 */
  async unblock(user: User, targetId: string): Promise<void> {
    await this.store.unblock(user.id, targetId);
  }

  /** 신고: 기록을 남기고 차단도 함께 한다 */
  async report(
    user: User,
    input: { targetId: string; roomId?: string | null; reason: string; detail?: string },
  ): Promise<void> {
    if (!isReportReason(input.reason)) throw new HttpError(422, 'invalid_reason', '신고 사유를 골라 주세요.');
    const detail = (input.detail ?? '').trim();
    if (detail.length > REPORT_DETAIL_MAX) {
      throw new HttpError(422, 'invalid_detail', `내용은 ${REPORT_DETAIL_MAX}자 이내로 적어 주세요.`);
    }
    const target = await this.store.getUser(input.targetId);
    if (!target || target.id === user.id) throw new HttpError(404, 'not_found', '상대를 찾을 수 없어요.');
    let roomId: string | null = null;
    if (input.roomId) {
      // 이미 나간(닫힌) 방이어도 두 사람의 방이면 근거로 남긴다
      const room = await this.store.getRoom(input.roomId);
      const members = room ? [room.initiatorId, room.partnerId] : [];
      if (!members.includes(user.id) || !members.includes(target.id)) {
        throw new HttpError(404, 'not_found', '대화방을 찾을 수 없어요.');
      }
      roomId = room!.id;
    }
    await this.store.addReport({ reporterId: user.id, targetId: target.id, roomId, reason: input.reason, detail });
    await this.blockAndClose(user.id, target.id);
  }

  // ---------------------------------------------------------------- 설문 (불확실성 감소 이론, A/B 실험)
  /** 이 매칭에서 지금 띄울 설문 단계 */
  async surveyStatus(user: User, roomId: string): Promise<SurveyStatus> {
    const room = await this.requireRoom(user, roomId);
    // 두 사람 모두 답한다: 연 사람은 내가 연 처음 3번의 매칭, 받은 사람은 내가 받은 처음 3번의 요청에서
    const role: SurveyRole = room.initiatorId === user.id ? 'initiator' : 'partner';
    const group = role === 'initiator' ? room.studyGroup : room.partnerStudyGroup;
    const [initiator, matchIndex, recorded, realMessageCount, myRealMessageCount] = await Promise.all([
      role === 'initiator' ? user : this.store.getUser(room.initiatorId),
      this.store.matchIndex(room.id, role),
      this.store.listSurveyPhases(user.id, room.id),
      this.store.realMessageCount(room.id),
      this.store.realMessageCount(room.id, user.id),
    ]);
    // 가상 프로필이 연 매칭은 실험에서 뺀다 (연 사람을 찾을 수 없어도 대상이 아니다)
    const eligible = isSurveyEligible({ isMock: user.isMock, initiatorIsMock: initiator?.isMock !== false, matchIndex });
    return {
      role,
      group,
      eligible,
      due: dueSurveyPhases({
        eligible,
        recorded,
        role,
        room: { mode: room.mode, group, requested: room.realRequestedAt !== null },
        realMessageCount,
        myRealMessageCount,
      }),
      realMessageCount,
      myRealMessageCount,
    };
  }

  /** 설문 응답(또는 건너뛰기) 저장. 지금 띄울 수 없는 단계면 409 */
  async submitSurvey(user: User, roomId: string, input: SurveyAnswerInput): Promise<SurveyStatus> {
    const status = await this.surveyStatus(user, roomId);
    if (!status.due.includes(input.phase)) {
      throw new HttpError(409, 'survey_not_due', '지금은 이 설문에 답할 수 없어요.');
    }
    const normalized = normalizeAnswers(input);
    if ('error' in normalized) throw new HttpError(422, 'invalid_survey', normalized.error);
    try {
      await this.store.addSurveyResponse({
        userId: user.id,
        matchId: roomId,
        phase: input.phase,
        ...normalized.scores,
        skipped: input.skipped,
      });
    } catch (err) {
      // 같은 단계를 동시에 두 번 보낸 경우 (예: 버튼 두 번 누름)
      if (err instanceof RuleError && err.code === 'survey_duplicate') throw new HttpError(409, 'survey_not_due', '이미 답한 설문이에요.');
      throw err;
    }
    return this.surveyStatus(user, roomId);
  }

  /** 관리자 화면용 설문 집계 (기간: 최근 7일 / 30일 / 전체). 요청한 사람과 요청을 받은 사람의 응답을 따로 집계한다 */
  async surveySummary(range: SurveyRange, role: SurveyRole = 'initiator'): Promise<SurveySummary> {
    const since = rangeStart(range, this.options.now?.() ?? new Date());
    const [rows, matches] = await Promise.all([this.store.listSurveyResponses(since, role), this.store.listMatchMessageCounts(since, role)]);
    return summarizeSurvey(range, since, rows, matches);
  }

  async listRooms(user: User) {
    const rooms = await this.store.listRooms(user.id);
    return rooms.filter((r) => canSeeRoom(r, user.id));
  }

  // ---------------------------------------------------------------- helpers
  async profileOf(userId: string): Promise<MockProfile> {
    const [user, persona] = await Promise.all([this.store.getUser(userId), this.store.getPersona(userId)]);
    if (!user || !persona) throw new HttpError(404, 'not_found', '상대 프로필을 찾을 수 없어요.');
    // 첫마디·플래그는 카드가 아니다 (프로필에 싣지 않는다). 문서 원문은 카드와 따로 넘긴다
    const { intro, opener: _opener, flagCount: _flagCount, doc, ...card } = persona;
    // 가입한 사람은 소개를 적지 않으므로 카드의 취미로 한 줄 소개를 만든다
    return { id: user.id, nickname: user.nickname, animal: user.animal, gender: user.gender ?? null, photo: user.photo ?? null, intro: intro || introFromCard(card), persona: card, doc: doc ?? null };
  }

  /** 대화방·목록에 싣는 상대 프로필. isMock: 테스트용 가상 프로필 (대화방에서도 가상 프로필임을 표시한다) */
  async publicProfile(userId: string) {
    const [p, user] = await Promise.all([this.profileOf(userId), this.store.getUser(userId)]);
    return { id: p.id, nickname: p.nickname, animal: p.animal, photo: p.photo ?? null, intro: p.intro, isMock: Boolean(user?.isMock) };
  }

  private emit(e: ServiceEvent) {
    this.events.emit('event', e);
  }

  private async broadcast(room: Room, messages: Message[]) {
    const fresh = (await this.store.getRoom(room.id)) ?? room;
    for (const viewer of [fresh.initiatorId, fresh.partnerId]) {
      for (const m of messages) if (canSee(fresh, m, viewer)) this.emit({ type: 'message', userId: viewer, roomId: room.id, message: m });
    }
  }

  /**
   * 데모: 가상 프로필이 실제 대화 요청에 동의(수락)한다.
   * 지연 시간 뒤에 방이 아직 열려 있고, 요청 상태(토키 대화 중 + 요청됨)일 때만 수락한다.
   * 그사이 방을 나갔거나 차단했으면 아무것도 하지 않는다.
   */
  private async scheduleMockConsent(roomId: string, initiator: User, partnerId: string) {
    const accept = async () => {
      try {
        const room = await this.store.getRoom(roomId);
        if (!room || room.closedAt || room.mode === 'real' || !room.realRequestedAt) return;
        const started = await this.beginRealChat(room, partnerId);
        await this.maybeSimulatePartner(started, initiator, '');
      } catch (err) {
        if (!(err instanceof RuleError)) console.warn('[demo] mock consent failed', err);
      }
    };
    const delay = this.options.mockAcceptDelayMs ?? (this.options.mockReplyDelayMs ?? 1200) * 2;
    if (delay <= 0) await accept();
    else setTimeout(() => void this.inRoom(roomId, accept), delay).unref?.();
  }

  /** 데모: 상대가 가상 프로필이면 실제 상대 응답을 시뮬레이션한다 */
  private async maybeSimulatePartner(room: Room, sender: User, text: string) {
    const otherId = room.initiatorId === sender.id ? room.partnerId : room.initiatorId;
    const other = await this.store.getUser(otherId);
    if (!other?.isMock) return;
    const profile = await this.profileOf(other.id);
    const send = async () => {
      try {
        // 몇 번째 말인지는 보내는 순간에 센다. 미리 세어 두면, 첫 인사가 나가기 전에 온 메시지에도 첫 인사를 또 한다
        const count = (await this.store.visibleMessages(room.id, other.id)).filter((m) => m.senderUserId === other.id).length;
        const m = await this.store.addMessage({
          roomId: room.id,
          senderType: 'user',
          senderUserId: other.id,
          phase: 'real',
          // 토키와 한 번도 대화하지 않고 바로 요청한 방(A)이면 토키 이야기를 꺼내지 않는다
          body: simulatePartnerReply(profile, text, count, room.initiatorId === sender.id && room.personaTurns === 0),
        });
        await this.broadcast(room, [m]);
      } catch (err) {
        if (!(err instanceof RuleError)) console.warn('[demo] partner reply failed', err);
      }
    };
    const delay = this.options.mockReplyDelayMs ?? 1200;
    if (delay <= 0) await send();
    else setTimeout(send, delay).unref?.();
  }
}
