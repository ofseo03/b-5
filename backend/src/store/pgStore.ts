import pg from 'pg';
import { RuleError, type Answer, type Message, type NewMessage, type NewModerationFlag, type NewReport, type Persona, type Recommendation, type Room, type TokiThread, type User } from '../domain/model.js';
import { introFromCard } from '../domain/intro.js';
import { QUESTIONS } from '../domain/questions.js';
import { buildIdf, keywordMatch } from '../domain/matching.js';
import { appendAllToCard, type CardAdditions, type CardSection, type Refinement } from '../domain/refine.js';
import { oppositeGender, type Gender, type PersonaCard } from '../domain/types.js';
import type { MatchMessageCount, SurveyPhase, SurveyResponse, SurveyRole } from '../domain/survey.js';
import type { OnboardingDraft, Store } from './store.js';

/**
 * PostgreSQL 저장소. 스키마는 database/migrations (데이터베이스 브랜치)를 따른다.
 * 서비스 규칙은 DB 트리거·함수가 강제하고, 여기서는 위반을 RuleError로 바꿔 준다.
 */
export class PgStore implements Store {
  private pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString });
  }

  private async q<T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) {
    try {
      return await this.pool.query<T>(sql, params);
    } catch (err) {
      throw toRuleError(err);
    }
  }

  async createUser(nickname: string, photo: string, passwordHash: string, gender: Gender) {
    const { rows } = await this.q(
      'INSERT INTO users (nickname, photo, password_hash, gender) VALUES ($1, $2, $3, $4) RETURNING *',
      [nickname, photo, passwordHash, gender],
    );
    return toUser(rows[0]);
  }

  /** 닉네임(ID) + 비밀번호 해시 조회. users 테이블에 password_hash 컬럼이 필요하다 (스키마 마이그레이션 예정) */
  async setPasswordHash(userId: string, passwordHash: string) {
    const { rows } = await this.q<{ session_version: number }>(
      `UPDATE users SET password_hash = $2, session_version = session_version + 1
       WHERE id = $1 AND NOT is_mock RETURNING session_version`,
      [userId, passwordHash],
    );
    if (!rows[0]) throw new RuleError('invalid', 'user not found');
    return rows[0].session_version;
  }

  async getUserByNickname(nickname: string) {
    const { rows } = await this.q(
      'SELECT * FROM users WHERE btrim(nickname) = $1 AND deleted_at IS NULL AND password_hash IS NOT NULL',
      [nickname.trim()],
    );
    const r = rows[0];
    if (!r) return null;
    return { user: toUser(r), passwordHash: r.password_hash as string };
  }

  async getUser(id: string) {
    const { rows } = await this.q('SELECT * FROM users WHERE id = $1 AND deleted_at IS NULL', [id]);
    return rows[0] ? toUser(rows[0]) : null;
  }

  // 탈퇴 규칙은 DB 함수 delete_account가 한 트랜잭션으로 처리한다 (마이그레이션 021)
  async deleteUser(id: string) {
    const { rows } = await this.q('SELECT * FROM delete_account($1)', [id]);
    return rows.map(toRoom);
  }

  // 온보딩 진행 상태: onboarding_drafts (마이그레이션 003). 서버가 다시 시작돼도 이어서 답할 수 있다.
  async getOnboardingDraft(userId: string) {
    const { rows } = await this.q<{ draft: OnboardingDraft }>('SELECT draft FROM onboarding_drafts WHERE user_id = $1', [userId]);
    return rows[0]?.draft ?? null;
  }

  async saveOnboardingDraft(userId: string, draft: OnboardingDraft) {
    await this.q(
      `INSERT INTO onboarding_drafts (user_id, draft) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET draft = EXCLUDED.draft, updated_at = now()`,
      [userId, JSON.stringify(draft)],
    );
  }

  async deleteOnboardingDraft(userId: string) {
    await this.q('DELETE FROM onboarding_drafts WHERE user_id = $1', [userId]);
  }

  async savePersona(userId: string, answers: Answer[], persona: PersonaCard) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM persona_answers WHERE user_id = $1', [userId]);
      for (const a of answers) {
        const parent = QUESTIONS.some((q) => q.id === a.questionId) ? null : a.questionId.replace(/_more$/, '');
        await client.query(
          'INSERT INTO persona_answers (user_id, question_id, parent_id, answer_text) VALUES ($1, $2, $3, $4)',
          [userId, a.questionId, parent, a.text],
        );
      }
      await client.query(
        `INSERT INTO personas (user_id, personality, tone, hobbies, "values", ideal)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id) DO UPDATE SET personality = EXCLUDED.personality, tone = EXCLUDED.tone,
           hobbies = EXCLUDED.hobbies, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal,
           updated_at = now()`,
        [userId, persona.personality, persona.tone, persona.hobbies, persona.values, persona.ideal],
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw toRuleError(err);
    } finally {
      client.release();
    }
  }

  async listRefinements(userId: string): Promise<Refinement[]> {
    const { rows } = await this.q<{ turn: number; section: CardSection; question: string; answer_text: string | null }>(
      'SELECT turn, section, question, answer_text FROM persona_refinements WHERE user_id = $1 ORDER BY turn',
      [userId],
    );
    return rows.map((r) => ({ turn: r.turn, section: r.section, question: r.question, answer: r.answer_text }));
  }

  // 5회 제한과 "답하지 않은 질문은 하나"는 persona_refinements의 CHECK·고유 인덱스가 지킨다 (마이그레이션 008)
  async addRefineQuestion(userId: string, section: CardSection, question: string): Promise<Refinement> {
    const { rows } = await this.q<{ turn: number }>(
      `INSERT INTO persona_refinements (user_id, turn, section, question)
       SELECT $1, count(*) + 1, $2, $3 FROM persona_refinements WHERE user_id = $1
       RETURNING turn`,
      [userId, section, question],
    );
    return { turn: rows[0].turn, section, question, answer: null };
  }

  async answerRefinement(userId: string, turn: number, answer: string, section: CardSection, added: string[]) {
    await this.appendInTransaction(userId, { [section]: added }, async (client) => {
      const { rowCount } = await client.query(
        `UPDATE persona_refinements SET answer_text = $3, answered_at = now()
         WHERE user_id = $1 AND turn = $2 AND answer_text IS NULL`,
        [userId, turn, answer],
      );
      if (!rowCount) throw new RuleError('invalid', 'no pending refine question');
    });
  }

  async appendToPersona(userId: string, additions: CardAdditions) {
    await this.appendInTransaction(userId, additions);
  }

  /**
   * 카드 행을 잠그고(FOR UPDATE) 그 시점의 카드에 새 내용을 덧붙여 저장한다.
   * 구체화 대화와 토키 대화에서 배우기가 동시에 덧붙여도 서로의 내용을 덮어쓰지 않는다.
   */
  private async appendInTransaction(userId: string, additions: CardAdditions, before?: (client: pg.PoolClient) => Promise<void>) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await before?.(client);
      const { rows } = await client.query(
        'SELECT personality, tone, hobbies, "values", ideal FROM personas WHERE user_id = $1 FOR UPDATE',
        [userId],
      );
      if (rows[0]) {
        const card = appendAllToCard(rows[0] as PersonaCard, additions);
        await client.query(
          `UPDATE personas SET personality = $2, tone = $3, hobbies = $4, "values" = $5, ideal = $6, updated_at = now()
           WHERE user_id = $1`,
          [userId, card.personality, card.tone, card.hobbies, card.values, card.ideal],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw toRuleError(err);
    } finally {
      client.release();
    }
  }

  async getPersona(userId: string): Promise<Persona | null> {
    const { rows } = await this.q('SELECT * FROM personas WHERE user_id = $1', [userId]);
    const r = rows[0];
    if (!r) return null;
    return {
      personality: r.personality,
      tone: r.tone,
      hobbies: r.hobbies,
      values: r.values,
      ideal: r.ideal,
      intro: r.intro,
      opener: r.opener ?? null,
      flagCount: r.flag_count ?? 0,
      doc: r.persona_doc ?? null,
    };
  }

  async setOpener(userId: string, opener: string) {
    const { rowCount } = await this.q('UPDATE personas SET opener = $2, updated_at = now() WHERE user_id = $1', [userId, opener]);
    if (!rowCount) throw new RuleError('invalid', 'persona not found');
  }

  async setIntro(userId: string, intro: string, options: { onlyIfEmpty?: boolean } = {}) {
    // onlyIfEmpty: 아직 상태 메시지가 없을 때만 (AI 기본값이 직접 쓴 글을 덮어쓰지 않게, 조건은 한 문장 안에서 확인)
    const { rowCount } = await this.q(
      `UPDATE personas SET intro = $2, updated_at = now()
        WHERE user_id = $1 AND ($3::boolean IS NOT TRUE OR intro IS NULL)`,
      [userId, intro, options.onlyIfEmpty ?? false],
    );
    if (rowCount) return true;
    if (options.onlyIfEmpty && (await this.getPersona(userId))) return false;
    throw new RuleError('invalid', 'persona not found');
  }

  async recommend(userId: string, limit: number): Promise<Recommendation[]> {
    // 후보 조회는 DB에서 (스와이프/열린 방 제외), 점수는 MemoryStore와 같은 글자 n-gram TF-IDF로 계산한다.
    const me = await this.getPersona(userId);
    if (!me) return [];
    // 남성에게는 여성, 여성에게는 남성만 추천한다 (내 성별 정보가 없으면 거르지 않음)
    const wanted = oppositeGender((await this.getUser(userId))?.gender);
    const { rows } = await this.q(
      `SELECT u.id, u.nickname, u.animal, u.gender, u.photo, u.is_mock, u.session_version, u.created_at,
              p.personality, p.tone, p.hobbies, p."values", p.ideal, p.intro
       FROM users u
       JOIN personas p ON p.user_id = u.id
       WHERE u.id <> $1 AND u.deleted_at IS NULL
         AND NOT is_blocked($1, u.id)
         AND ($2::text IS NULL OR u.gender = $2)
         AND NOT EXISTS (SELECT 1 FROM swipes s WHERE s.swiper_id = $1 AND s.target_id = u.id)
         AND NOT EXISTS (
           SELECT 1 FROM chat_rooms r
           WHERE r.closed_at IS NULL
             AND least(r.initiator_id, r.partner_id) = least($1, u.id)
             AND greatest(r.initiator_id, r.partner_id) = greatest($1, u.id)
         )`,
      [userId, wanted],
    );
    // IDF는 지금 있는 모든 카드(가상 프로필 + 가입한 사람)로 계산한다. 새 사람이 들어오면 함께 바뀐다
    const all = await this.q(
      `SELECT p.personality, p.tone, p.hobbies, p."values", p.ideal
       FROM personas p JOIN users u ON u.id = p.user_id
       WHERE u.deleted_at IS NULL`,
    );
    const idf = buildIdf(all.rows.map((r) => ({ personality: r.personality, tone: r.tone, hobbies: r.hobbies, values: r.values, ideal: r.ideal })));
    return rows
      .map((r) => {
        const card = {
          personality: r.personality,
          tone: r.tone,
          hobbies: r.hobbies,
          values: r.values,
          ideal: r.ideal,
        };
        const m = keywordMatch(me, card, idf);
        return {
          user: toUser(r),
          intro: r.intro || introFromCard(card),
          ...m,
        };
      })
      .sort((a, b) => b.score - a.score || +a.user.createdAt - +b.user.createdAt)
      .slice(0, limit);
  }

  async swipe(swiperId: string, targetId: string, liked: boolean) {
    await this.q(
      `INSERT INTO swipes (swiper_id, target_id, liked) VALUES ($1, $2, $3)
       ON CONFLICT (swiper_id, target_id) DO UPDATE SET liked = EXCLUDED.liked, created_at = now()`,
      [swiperId, targetId, liked],
    );
  }

  async getSwipe(swiperId: string, targetId: string) {
    const { rows } = await this.q<{ liked: boolean }>('SELECT liked FROM swipes WHERE swiper_id = $1 AND target_id = $2', [swiperId, targetId]);
    return rows[0]?.liked ?? null;
  }

  async getDailySwipes(userId: string, day: string) {
    const { rows } = await this.q<{ count: number }>('SELECT count FROM daily_swipes WHERE user_id = $1 AND day = $2', [userId, day]);
    return rows[0]?.count ?? 0;
  }

  async addDailySwipe(userId: string, day: string) {
    const { rows } = await this.q<{ count: number }>(
      `INSERT INTO daily_swipes (user_id, day, count) VALUES ($1, $2, 1)
       ON CONFLICT (user_id, day) DO UPDATE SET count = daily_swipes.count + 1
       RETURNING count`,
      [userId, day],
    );
    return rows[0].count;
  }

  async resetPassed(userId: string) {
    await this.q('DELETE FROM swipes WHERE swiper_id = $1 AND NOT liked', [userId]);
  }

  async createRoom(initiatorId: string, partnerId: string) {
    const { rows } = await this.q('INSERT INTO chat_rooms (initiator_id, partner_id) VALUES ($1, $2) RETURNING *', [initiatorId, partnerId]);
    return toRoom(rows[0]);
  }

  async findOpenRoom(a: string, b: string) {
    const { rows } = await this.q(
      `SELECT * FROM chat_rooms WHERE closed_at IS NULL
       AND least(initiator_id, partner_id) = least($1::uuid, $2::uuid)
       AND greatest(initiator_id, partner_id) = greatest($1::uuid, $2::uuid)`,
      [a, b],
    );
    return rows[0] ? toRoom(rows[0]) : null;
  }

  async getRoom(id: string) {
    const { rows } = await this.q('SELECT * FROM chat_rooms WHERE id = $1', [id]);
    return rows[0] ? toRoom(rows[0]) : null;
  }

  async listRooms(userId: string) {
    const { rows } = await this.q(
      'SELECT * FROM chat_rooms WHERE closed_at IS NULL AND (initiator_id = $1 OR partner_id = $1) ORDER BY created_at',
      [userId],
    );
    return rows.map(toRoom);
  }

  async closeRoom(roomId: string, userId: string) {
    const { rowCount } = await this.q(
      `UPDATE chat_rooms SET closed_at = now(), closed_by = $2
       WHERE id = $1 AND closed_at IS NULL AND (initiator_id = $2 OR partner_id = $2)`,
      [roomId, userId],
    );
    if (!rowCount) throw new RuleError('not_member', 'not a room member');
  }

  async addMessage(m: NewMessage) {
    const { rows } = await this.q(
      // 토키 말에 주인을 적지 않으면 DB 트리거가 방의 partner로 채운다 (마이그레이션 022)
      `INSERT INTO messages (room_id, sender_type, sender_user_id, persona_user_id, phase, kind, audience_id, body)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [m.roomId, m.senderType, m.senderUserId ?? null, m.personaUserId ?? null, m.phase, m.kind ?? null, m.audienceId ?? null, m.body],
    );
    return toMessage(rows[0]);
  }

  async requestRealChat(roomId: string, userId: string) {
    const { rows } = await this.q('SELECT * FROM request_real_chat($1, $2)', [roomId, userId]);
    return toRoom(rows[0]);
  }

  async startRealChat(roomId: string, userId: string) {
    const { rows } = await this.q('SELECT * FROM start_real_chat($1, $2)', [roomId, userId]);
    return toRoom(rows[0]);
  }

  async visibleMessages(roomId: string, viewerId: string) {
    const { rows } = await this.q('SELECT * FROM visible_messages($1, $2)', [roomId, viewerId]);
    return rows.map(toMessage);
  }

  // 토키 대화는 둘이다 (domain/visibility.ts의 tokiThreadOf와 같은 구분):
  // partner의 대화 = partner가 한 말 + initiator의 토키가 한 말, 나머지 토키 단계 말은 initiator의 대화
  async personaHistory(roomId: string, thread: TokiThread) {
    const { rows } = await this.q(
      `SELECT m.* FROM messages m JOIN chat_rooms r ON r.id = m.room_id
        WHERE m.room_id = $1 AND m.phase = 'persona' AND m.sender_type <> 'system'
          AND ((m.sender_type = 'user' AND m.sender_user_id = r.partner_id)
               OR (m.sender_type = 'persona' AND m.persona_user_id = r.initiator_id)) = $2
        ORDER BY m.id`,
      [roomId, thread === 'partner'],
    );
    return rows.map(toMessage);
  }

  async block(blockerId: string, blockedId: string) {
    // 열린 방은 DB 트리거(blocks_close_rooms)가 닫는다
    await this.q('INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [blockerId, blockedId]);
  }

  async listBlocks(blockerId: string) {
    const { rows } = await this.q<{ blocked_id: string; created_at: Date }>(
      'SELECT blocked_id, created_at FROM blocks WHERE blocker_id = $1 ORDER BY created_at DESC',
      [blockerId],
    );
    return rows.map((r) => ({ userId: r.blocked_id, createdAt: r.created_at }));
  }

  async unblock(blockerId: string, blockedId: string) {
    // 차단을 실제로 풀었을 때만, 그 사람에게 남긴 스와이프도 지운다 (다시 추천에 나올 수 있게)
    await this.q(
      `WITH gone AS (DELETE FROM blocks WHERE blocker_id = $1 AND blocked_id = $2 RETURNING blocked_id)
       DELETE FROM swipes s USING gone WHERE s.swiper_id = $1 AND s.target_id = gone.blocked_id`,
      [blockerId, blockedId],
    );
  }

  async isBlocked(a: string, b: string) {
    const { rows } = await this.q<{ blocked: boolean }>('SELECT is_blocked($1, $2) AS blocked', [a, b]);
    return rows[0].blocked;
  }

  // 토키 표시(flag_count, flagged_at)는 DB 트리거가 올린다 (마이그레이션 012)
  async addModerationFlag(f: NewModerationFlag) {
    await this.q('INSERT INTO moderation_flags (user_id, room_id, message_id, source, categories) VALUES ($1, $2, $3, $4, $5)', [
      f.userId,
      f.roomId ?? null,
      f.messageId ?? null,
      f.source,
      f.categories,
    ]);
  }

  async addReport(r: NewReport) {
    await this.q('INSERT INTO reports (reporter_id, target_id, room_id, reason, detail) VALUES ($1, $2, $3, $4, $5)', [
      r.reporterId,
      r.targetId,
      r.roomId,
      r.reason,
      r.detail,
    ]);
  }

  // ---------------------------------------------------------------- 설문 (규칙은 DB 트리거 enforce_survey_rules)
  async matchIndex(roomId: string, role: SurveyRole) {
    if (role === 'partner') {
      // 아직 요청을 받지 않은 방은 순번이 없다 (NULL)
      const { rows } = await this.q<{ i: number | null }>('SELECT survey_request_index($1) AS i', [roomId]);
      return rows[0]?.i ?? null;
    }
    const { rows } = await this.q<{ i: number | null }>('SELECT survey_match_index($1) AS i', [roomId]);
    return rows[0]?.i ?? 0;
  }

  async realMessageCount(roomId: string, senderId?: string) {
    if (senderId !== undefined) {
      // 그 사람이 실제 대화에서 보낸 메시지만 (사후 설문 기준, DB 트리거와 같은 셈)
      const { rows } = await this.q<{ n: number }>(
        `SELECT count(*)::int AS n FROM messages WHERE room_id = $1 AND phase = 'real' AND sender_type = 'user' AND sender_user_id = $2`,
        [roomId, senderId],
      );
      return rows[0]?.n ?? 0;
    }
    const { rows } = await this.q<{ n: string }>('SELECT real_message_count AS n FROM match_message_counts WHERE match_id = $1', [roomId]);
    return Number(rows[0]?.n ?? 0);
  }

  async listSurveyPhases(userId: string, matchId: string) {
    const { rows } = await this.q<{ phase: SurveyPhase }>(
      'SELECT phase FROM survey_responses WHERE user_id = $1 AND match_id = $2 ORDER BY id',
      [userId, matchId],
    );
    return rows.map((r) => r.phase);
  }

  async addSurveyResponse(r: Omit<SurveyResponse, 'createdAt' | 'group'>) {
    // 그룹은 저장하지 않는다: 사전 설문은 그룹이 정해지기 전에 받을 수 있으므로 매칭에서 가져온다
    // (응답자가 연 사람이면 chat_rooms.study_group, 받은 사람이면 partner_study_group)
    await this.q(
      `INSERT INTO survey_responses (user_id, match_id, phase, q1, q2, q3, q4, skipped)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [r.userId, r.matchId, r.phase, r.q1, r.q2, r.q3, r.q4, r.skipped],
    );
  }

  async listSurveyResponses(since: Date | null, role: SurveyRole) {
    // 열 이름은 role 값(둘 중 하나)으로만 고른다
    const [who, group] = role === 'initiator' ? ['initiator_id', 'study_group'] : ['partner_id', 'partner_study_group'];
    const { rows } = await this.q(
      `SELECT s.*, c.${group} AS "group" FROM survey_responses s JOIN chat_rooms c ON c.id = s.match_id
       WHERE s.user_id = c.${who} AND ($1::timestamptz IS NULL OR s.created_at >= $1) ORDER BY s.id`,
      [since],
    );
    return rows.map(
      (r): SurveyResponse => ({
        userId: r.user_id,
        matchId: r.match_id,
        group: r.group ?? null,
        phase: r.phase,
        q1: r.q1,
        q2: r.q2,
        q3: r.q3,
        q4: r.q4,
        skipped: r.skipped,
        createdAt: r.created_at,
      }),
    );
  }

  async listMatchMessageCounts(since: Date | null, role: SurveyRole) {
    const { rows } = await this.q(
      role === 'initiator'
        ? `SELECT match_id, "group", mode, real_message_count, persona_turns, created_at FROM match_message_counts
           WHERE NOT initiator_is_mock AND ($1::timestamptz IS NULL OR created_at >= $1)`
        : // 받은 사람: 요청을 받은 매칭만. 가상 프로필이 받은 요청과, 그룹 없이 이미 실제 대화 중인 이전 방은 뺀다
          `SELECT match_id, partner_group AS "group", mode, real_message_count, partner_persona_turns AS persona_turns,
                  real_requested_at AS created_at
           FROM match_message_counts
           WHERE NOT initiator_is_mock AND NOT partner_is_mock AND real_requested_at IS NOT NULL
             AND (partner_group IS NOT NULL OR mode = 'persona')
             AND ($1::timestamptz IS NULL OR real_requested_at >= $1)`,
      [since],
    );
    return rows.map(
      (r): MatchMessageCount => ({
        matchId: r.match_id,
        group: r.group ?? null,
        realStarted: r.mode === 'real',
        realMessageCount: Number(r.real_message_count),
        personaTurns: Number(r.persona_turns),
        createdAt: r.created_at,
      }),
    );
  }

  async close() {
    await this.pool.end();
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function toUser(r: any): User {
  return {
    id: r.id,
    nickname: r.nickname,
    animal: r.animal,
    gender: r.gender ?? null,
    photo: r.photo ?? null,
    isMock: r.is_mock,
    sessionVersion: r.session_version ?? 0,
    createdAt: r.created_at,
  };
}

function toRoom(r: any): Room {
  return {
    id: r.id,
    initiatorId: r.initiator_id,
    partnerId: r.partner_id,
    mode: r.mode,
    personaTurns: r.persona_turns,
    partnerPersonaTurns: r.partner_persona_turns ?? 0,
    realRequestedAt: r.real_requested_at ?? null,
    // 매칭에서 한 행동으로 DB 트리거(set_study_group)가 정한다
    studyGroup: r.study_group ?? null,
    // 받은 사람의 그룹은 DB 트리거(set_partner_study_group)가 정한다
    partnerStudyGroup: r.partner_study_group ?? null,
    realStartedAt: r.real_started_at,
    closedAt: r.closed_at,
    createdAt: r.created_at,
  };
}

function toMessage(r: any): Message {
  return {
    id: String(r.id),
    roomId: r.room_id,
    senderType: r.sender_type,
    senderUserId: r.sender_user_id,
    personaUserId: r.persona_user_id ?? null,
    phase: r.phase,
    kind: r.kind,
    audienceId: r.audience_id,
    body: r.body,
    createdAt: r.created_at,
  };
}

const MESSAGE_CODES: [RegExp, RuleError['code']][] = [
  [/room is closed/, 'room_closed'],
  [/persona phase is over/, 'persona_phase_over'],
  [/persona chat is limited to \d+ turns/, 'persona_turn_limit'],
  [/only the initiator/, 'not_initiator'],
  [/has not started/, 'real_not_started'],
  // 토키 주인이 방의 두 사람이 아니다: MemoryStore와 같은 코드 (아래 '1:1 only'보다 먼저 본다)
  [/persona must belong/, 'invalid'],
  [/not a room member|1:1 only|room not found/, 'not_member'],
  [/chat_rooms_one_open_pair/, 'room_exists'],
  [/follow-up questions/, 'follow_up_limit'],
  [/persona_refinements_turn_check/, 'refine_limit'],
  [/blocked each other/, 'blocked'],
  [/only the initiator requests/, 'not_initiator'],
  [/only the partner accepts/, 'not_member'],
  [/was not requested/, 'real_not_requested'],
  [/survey_responses_user_id_match_id_phase_key/, 'survey_duplicate'],
];

function toRuleError(err: unknown): unknown {
  const e = err as { code?: string; message?: string };
  if (!e?.message) return err;
  for (const [re, code] of MESSAGE_CODES) if (re.test(e.message)) return new RuleError(code, e.message);
  if (e.code === '23514' || e.code === '23503' || e.code === '22P02' || e.code === '23505') return new RuleError('invalid', e.message);
  return err;
}
