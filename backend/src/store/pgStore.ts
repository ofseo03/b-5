import pg from 'pg';
import { RuleError, type Answer, type Message, type NewMessage, type Persona, type Recommendation, type Room, type User } from '../domain/model.js';
import { QUESTIONS } from '../domain/questions.js';
import { MatchIndex } from '../domain/matchIndex.js';
import type { AnimalId, PersonaCard } from '../domain/types.js';
import type { OnboardingDraft, Store } from './store.js';

/**
 * PostgreSQL 저장소. 스키마는 database/migrations (데이터베이스 브랜치)를 따른다.
 * 서비스 규칙은 DB 트리거·함수가 강제하고, 여기서는 위반을 RuleError로 바꿔 준다.
 */
/** 전체 동기화 주기: 다른 서버에서 지운 사용자를 색인에서 뺀다 */
const FULL_SYNC_MS = 5 * 60_000;
/** 카드를 불러올 때 한 번에 색인할 수. 묶음 사이에 다른 요청이 처리될 수 있다 */
const LOAD_CHUNK = 500;

const CARD_COLUMNS = 'p.user_id, p.personality, p.tone, p.hobbies, p."values", p.ideal, p.updated_at';

interface CardRow {
  user_id: string;
  personality: string[];
  tone: string;
  hobbies: string[];
  values: string[];
  ideal: string;
  updated_at: Date;
}

export class PgStore implements Store {
  private pool: pg.Pool;
  /**
   * 추천 일치도 색인 (서버 메모리). 처음에 모든 카드를 불러오고, 그 뒤로는 personas.updated_at으로
   * 바뀐 카드만 따라잡는다. 다른 서버에서 지운 사용자는 FULL_SYNC_MS마다 전체 동기화로 뺀다.
   */
  private matchIndex = new MatchIndex();
  private indexSyncing: Promise<void> | null = null;
  /** 색인에 반영한 personas.updated_at 최댓값 */
  private indexWatermark: Date | null = null;
  private indexFullSyncAt = 0;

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

  async createUser(nickname: string, animal: AnimalId, passwordHash: string) {
    const { rows } = await this.q(
      'INSERT INTO users (nickname, animal, password_hash) VALUES ($1, $2, $3) RETURNING *',
      [nickname, animal, passwordHash],
    );
    return toUser(rows[0]);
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

  async deleteUser(id: string) {
    const { rowCount } = await this.q('DELETE FROM users WHERE id = $1 AND NOT is_mock', [id]);
    if (rowCount) this.matchIndex.remove(id);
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
      const saved = await client.query<{ updated_at: Date }>(
        `INSERT INTO personas (user_id, personality, tone, hobbies, "values", ideal)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id) DO UPDATE SET personality = EXCLUDED.personality, tone = EXCLUDED.tone,
           hobbies = EXCLUDED.hobbies, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal,
           updated_at = now()
         RETURNING updated_at`,
        [userId, persona.personality, persona.tone, persona.hobbies, persona.values, persona.ideal],
      );
      await client.query('COMMIT');
      this.matchIndex.upsert(userId, persona, +saved.rows[0].updated_at);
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
    };
  }

  async recommend(userId: string, limit: number, includeMock = true): Promise<Recommendation[]> {
    // 후보 조회는 DB에서 (스와이프/열린 방 제외), 점수는 MemoryStore와 같은 색인(글자 n-gram TF-IDF)으로 계산한다.
    const me = await this.getPersona(userId);
    if (!me) return [];
    await this.syncMatchIndex();
    const { rows } = await this.q(
      `SELECT u.id, u.nickname, u.animal, u.is_mock, u.created_at, p.intro, p.updated_at
       FROM users u
       JOIN personas p ON p.user_id = u.id
       WHERE u.id <> $1 AND u.deleted_at IS NULL
         AND ($2::boolean OR NOT u.is_mock)
         AND NOT EXISTS (SELECT 1 FROM swipes s WHERE s.swiper_id = $1 AND s.target_id = u.id)
         AND NOT EXISTS (
           SELECT 1 FROM chat_rooms r
           WHERE r.closed_at IS NULL
             AND least(r.initiator_id, r.partner_id) = least($1, u.id)
             AND greatest(r.initiator_id, r.partner_id) = greatest($1, u.id)
         )`,
      [userId, includeMock],
    );
    // 동기화 뒤에 다른 서버에서 저장된 후보 카드는 여기서 채운다
    const stale = rows.filter((r) => (this.matchIndex.versionOf(r.id) ?? -1) < +r.updated_at).map((r) => r.id as string);
    await this.loadCards(stale);
    const candidates = rows.map((r) => ({ key: r.id as string, createdAt: r.created_at as Date, row: r }));
    return this.matchIndex.rank(me, candidates, limit).map(({ row: r, score, common, different }) => ({
      user: { id: r.id, nickname: r.nickname, animal: r.animal, isMock: r.is_mock, createdAt: r.created_at },
      intro: r.intro,
      score,
      common,
      different,
    }));
  }

  /** 서버 시작 때 일치도 색인을 미리 채운다 (첫 추천 요청이 기다리지 않게) */
  warmUp(): Promise<void> {
    return this.syncMatchIndex();
  }

  /** 색인을 DB에 맞춘다. 동시에 여러 요청이 와도 한 번만 돈다 */
  private syncMatchIndex(): Promise<void> {
    this.indexSyncing ??= this.doSyncMatchIndex().finally(() => {
      this.indexSyncing = null;
    });
    return this.indexSyncing;
  }

  private async doSyncMatchIndex() {
    const startedAt = Date.now();
    if (!this.indexWatermark || startedAt - this.indexFullSyncAt > FULL_SYNC_MS) {
      // 전체 동기화: id와 updated_at만 받아 바뀐 카드만 불러오고, 없어진 사용자는 뺀다
      const { rows } = await this.q<{ user_id: string; updated_at: Date }>(
        `SELECT p.user_id, p.updated_at FROM personas p JOIN users u ON u.id = p.user_id WHERE u.deleted_at IS NULL`,
      );
      const live = new Set(rows.map((r) => r.user_id));
      for (const key of [...this.matchIndex.keys()]) if (!live.has(key)) this.matchIndex.remove(key);
      await this.loadCards(rows.filter((r) => this.matchIndex.versionOf(r.user_id) !== +r.updated_at).map((r) => r.user_id));
      this.advanceWatermark(rows);
      this.indexFullSyncAt = startedAt;
      return;
    }
    // 증분 동기화: 마지막으로 본 시각 이후 바뀐 카드. 커밋이 늦은 트랜잭션을 놓치지 않게 1분 겹쳐 읽는다
    const { rows } = await this.q<CardRow>(
      `SELECT ${CARD_COLUMNS} FROM personas p JOIN users u ON u.id = p.user_id
       WHERE u.deleted_at IS NULL AND p.updated_at > $1::timestamptz - interval '1 minute'`,
      [this.indexWatermark],
    );
    for (const r of rows) this.upsertCardRow(r);
    this.advanceWatermark(rows);
  }

  /** 카드를 묶음으로 불러와 색인한다 */
  private async loadCards(ids: string[]) {
    for (let i = 0; i < ids.length; i += LOAD_CHUNK) {
      const { rows } = await this.q<CardRow>(`SELECT ${CARD_COLUMNS} FROM personas p WHERE p.user_id = ANY($1::uuid[])`, [
        ids.slice(i, i + LOAD_CHUNK),
      ]);
      for (const r of rows) this.upsertCardRow(r);
    }
  }

  /** 색인에 있는 것보다 새 카드일 때만 넣는다 (이미 본 행은 건너뛰고, 방금 저장한 카드를 옛 행으로 덮지 않는다) */
  private upsertCardRow(r: CardRow) {
    const version = +r.updated_at;
    if ((this.matchIndex.versionOf(r.user_id) ?? -1) >= version) return;
    this.matchIndex.upsert(
      r.user_id,
      { personality: r.personality, tone: r.tone, hobbies: r.hobbies, values: r.values, ideal: r.ideal },
      version,
    );
  }

  private advanceWatermark(rows: { updated_at: Date }[]) {
    for (const r of rows) if (!this.indexWatermark || r.updated_at > this.indexWatermark) this.indexWatermark = r.updated_at;
  }

  async swipe(swiperId: string, targetId: string, liked: boolean) {
    await this.q(
      `INSERT INTO swipes (swiper_id, target_id, liked) VALUES ($1, $2, $3)
       ON CONFLICT (swiper_id, target_id) DO UPDATE SET liked = EXCLUDED.liked, created_at = now()`,
      [swiperId, targetId, liked],
    );
  }

  async resetPassed(userId: string) {
    await this.q('DELETE FROM swipes WHERE swiper_id = $1 AND NOT liked', [userId]);
  }

  async createRoom(initiatorId: string, partnerId: string) {
    const { rows } = await this.q('INSERT INTO chat_rooms (initiator_id, partner_id) VALUES ($1, $2) RETURNING *', [
      initiatorId,
      partnerId,
    ]);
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
      `INSERT INTO messages (room_id, sender_type, sender_user_id, phase, kind, audience_id, body)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [m.roomId, m.senderType, m.senderUserId ?? null, m.phase, m.kind ?? null, m.audienceId ?? null, m.body],
    );
    return toMessage(rows[0]);
  }

  async startRealChat(roomId: string, userId: string) {
    const { rows } = await this.q('SELECT * FROM start_real_chat($1, $2)', [roomId, userId]);
    return toRoom(rows[0]);
  }

  async visibleMessages(roomId: string, viewerId: string) {
    const { rows } = await this.q('SELECT * FROM visible_messages($1, $2)', [roomId, viewerId]);
    return rows.map(toMessage);
  }

  async personaHistory(roomId: string) {
    const { rows } = await this.q(
      `SELECT * FROM messages WHERE room_id = $1 AND phase = 'persona' AND sender_type <> 'system' ORDER BY id`,
      [roomId],
    );
    return rows.map(toMessage);
  }

  async close() {
    await this.pool.end();
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function toUser(r: any): User {
  return { id: r.id, nickname: r.nickname, animal: r.animal, isMock: r.is_mock, createdAt: r.created_at };
}

function toRoom(r: any): Room {
  return {
    id: r.id,
    initiatorId: r.initiator_id,
    partnerId: r.partner_id,
    mode: r.mode,
    personaTurns: r.persona_turns,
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
  [/limited to 5 turns/, 'persona_turn_limit'],
  [/only the initiator/, 'not_initiator'],
  [/has not started/, 'real_not_started'],
  [/not a room member|1:1 only|room not found/, 'not_member'],
  [/chat_rooms_one_open_pair/, 'room_exists'],
  [/follow-up questions/, 'follow_up_limit'],
];

function toRuleError(err: unknown): unknown {
  const e = err as { code?: string; message?: string };
  if (!e?.message) return err;
  for (const [re, code] of MESSAGE_CODES) if (re.test(e.message)) return new RuleError(code, e.message);
  if (e.code === '23514' || e.code === '23503' || e.code === '22P02' || e.code === '23505') return new RuleError('invalid', e.message);
  return err;
}
