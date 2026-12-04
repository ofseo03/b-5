import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildIdf, keywordMatch } from '../src/domain/matching.js';
import type { PersonaCard } from '../src/domain/types.js';
import { PgStore } from '../src/store/pgStore.js';

/**
 * PgStore 추천 색인: 서버 두 대(PgStore 두 개)가 같은 DB를 쓸 때도 점수가 DB 전체 기준과 같은지.
 * TEST_DATABASE_URL이 있을 때만 (database/ 마이그레이션과 시드가 적용된 테스트 DB).
 */
const pgUrl = process.env.TEST_DATABASE_URL;

const ME: PersonaCard = {
  hobbies: ['스쿠버다이빙', '독서'],
  personality: ['답변에서 천천히 친해지는 차분한 경향이 보여요.'],
  tone: '차분하고 담백한 말투를 편하게 느끼는 것 같아요.',
  values: ['배려'],
  ideal: '바다에서 스쿠버다이빙하고 조용한 카페에서 책 이야기',
};
const DIVER: PersonaCard = { ...ME, hobbies: ['스쿠버다이빙'], ideal: '바다에서 스쿠버다이빙하는 하루' };

describe.skipIf(!pgUrl)('PgStore 추천 색인', () => {
  let db: pg.Client;
  let a: PgStore;
  let b: PgStore;

  /** DB에 있는 모든 카드로 계산한 기대 점수 */
  async function expectedScores(me: PersonaCard): Promise<Map<string, number>> {
    const { rows } = await db.query(
      `SELECT p.user_id, p.personality, p.tone, p.hobbies, p."values", p.ideal
       FROM personas p JOIN users u ON u.id = p.user_id WHERE u.deleted_at IS NULL`,
    );
    const cards = new Map<string, PersonaCard>(
      rows.map((r) => [r.user_id, { personality: r.personality, tone: r.tone, hobbies: r.hobbies, values: r.values, ideal: r.ideal }]),
    );
    const idf = buildIdf([...cards.values()]);
    return new Map([...cards].map(([id, c]) => [id, keywordMatch(me, c, idf).score]));
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: pgUrl });
    await db.connect();
    await db.query('DELETE FROM chat_rooms; DELETE FROM swipes; DELETE FROM users WHERE NOT is_mock;');
    a = new PgStore(pgUrl!);
    b = new PgStore(pgUrl!);
  });

  afterAll(async () => {
    await db.query('DELETE FROM chat_rooms; DELETE FROM swipes; DELETE FROM users WHERE NOT is_mock;');
    await db.end();
    await a.close();
    await b.close();
  });

  it('다른 서버에서 가입·수정·탈퇴한 카드도 다음 추천에 반영된다', async () => {
    const me = await a.createUser('색인테스트', 'otter', 'x');
    await a.savePersona(me.id, [], ME);
    await a.warmUp();

    // 서버 B에서 새로 가입한 사람
    const diver = await b.createUser('다이버', 'fox', 'x');
    await b.savePersona(diver.id, [], DIVER);
    let recs = await a.recommend(me.id, 100);
    expect(recs[0].user.id).toBe(diver.id);
    let want = await expectedScores(ME);
    for (const r of recs) expect(r.score, r.user.nickname).toBe(want.get(r.user.id));

    // 서버 B에서 카드를 바꾸면 A의 점수도 바뀐다
    await b.savePersona(diver.id, [], {
      hobbies: ['뜨개질'],
      personality: ['답변에서 먼저 말을 건네는 활발한 경향이 보여요.'],
      tone: '유쾌하고 장난스러운 말투를 편하게 느끼는 것 같아요.',
      values: ['솔직함'],
      ideal: '집에서 뜨개질하는 저녁',
    });
    recs = await a.recommend(me.id, 100);
    want = await expectedScores(ME);
    for (const r of recs) expect(r.score, r.user.nickname).toBe(want.get(r.user.id));
    expect(recs[0].user.id).not.toBe(diver.id);

    // 서버 B에서 탈퇴하면 후보에서 빠지고, 전체 동기화 때 색인(IDF)에서도 빠진다
    await b.deleteUser(diver.id);
    (a as unknown as { indexFullSyncAt: number }).indexFullSyncAt = 0;
    recs = await a.recommend(me.id, 100);
    expect(recs.some((r) => r.user.id === diver.id)).toBe(false);
    want = await expectedScores(ME);
    for (const r of recs) expect(r.score, r.user.nickname).toBe(want.get(r.user.id));
  });
});
