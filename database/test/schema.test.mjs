import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../scripts/migrate.mjs';

// 로컬 테스트 DB를 지운 뒤 다시 만든다. 운영 DB를 가리키지 않도록 주의.
const url = process.env.TEST_DATABASE_URL;
const HONG = '00000000-0000-4000-8000-000000000001';
const YOUNGHEE = '00000000-0000-4000-8000-000000000003';
// 가상 프로필은 남성이 모두 김선달, 여성이 모두 홍계월의 카드를 쓴다
const SEEDS = JSON.parse(readFileSync(new URL('../seeds/mock_profiles.json', import.meta.url), 'utf8'));
const GYEWOL_CARD = SEEDS.find((p) => p.key === 'mock-gyewol').persona;
const SEONDAL_CARD = SEEDS.find((p) => p.key === 'mock-seondal').persona;
const FEMALE_IDS = new Set(SEEDS.filter((p) => p.gender === 'female').map((p) => p.id));

let db;

async function newUser(nickname = '산책하는 수달', animal = 'otter') {
  const { rows } = await db.query('INSERT INTO users (nickname, animal) VALUES ($1, $2) RETURNING id', [nickname, animal]);
  return rows[0].id;
}

async function newPersona(userId, hobbies, values, ideal = '전시 보고 카페에서 이야기 나누기') {
  await db.query(
    `INSERT INTO personas (user_id, personality, tone, hobbies, "values", ideal)
     VALUES ($1, ARRAY['처음엔 천천히 다가가는 편'], '다정하고 부드러운 말투', $2, $3, $4)`,
    [userId, hobbies, values, ideal],
  );
}

async function newRoom(initiator, partner) {
  const { rows } = await db.query(
    'INSERT INTO chat_rooms (initiator_id, partner_id) VALUES ($1, $2) RETURNING *',
    [initiator, partner],
  );
  return rows[0];
}

const say = (room, user, body, phase = 'persona') =>
  db.query(
    `INSERT INTO messages (room_id, sender_type, sender_user_id, phase, body) VALUES ($1, 'user', $2, $3, $4)`,
    [room, user, phase, body],
  );

const personaSays = (room, body) =>
  db.query(`INSERT INTO messages (room_id, sender_type, phase, body) VALUES ($1, 'persona', 'persona', $2)`, [room, body]);

/** owner의 토키가 말한다 (요청한 사람의 토키가 요청을 받은 사람에게 답할 때) */
const personaOfSays = (room, owner, body) =>
  db.query(
    `INSERT INTO messages (room_id, sender_type, persona_user_id, phase, body) VALUES ($1, 'persona', $2, 'persona', $3) RETURNING *`,
    [room, owner, body],
  );

const visible = async (room, viewer) =>
  (await db.query('SELECT * FROM visible_messages($1, $2)', [room, viewer])).rows;

beforeAll(async () => {
  if (!url) throw new Error('TEST_DATABASE_URL이 필요해요. 예: postgres://bfive:bfive@localhost:5432/bfive_test');
  await migrate(url, { reset: true, seed: true, log: () => {} });
  db = new pg.Client({ connectionString: url });
  await db.connect();
});

afterAll(async () => {
  await db?.end();
});

beforeEach(async () => {
  await db.query("DELETE FROM moderation_flags; DELETE FROM reports; DELETE FROM blocks; DELETE FROM chat_rooms; DELETE FROM swipes; DELETE FROM users WHERE NOT is_mock;");
});

describe('스키마 가드레일', () => {
  it('개인정보·위치 컬럼이 없다', async () => {
    const { rows } = await db.query(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = 'public'
         AND column_name ~* '(email|phone|tel|real_?name|birth|address|lat|lng|lon|geo|location|gps|distance|school|company)'`,
    );
    expect(rows).toEqual([]);
  });

  it('그룹 채팅을 만들 구조(멤버/참여자 테이블)가 없다', async () => {
    const { rows } = await db.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name ~* '(member|participant|group|invite)'`,
    );
    expect(rows).toEqual([]);
  });

  it('닉네임 길이와 동물 캐릭터를 검사한다', async () => {
    await expect(newUser('a')).rejects.toThrow();
    await expect(newUser('산책하는 수달', 'dragon')).rejects.toThrow();
    await expect(newUser('산책하는 수달', 'otter')).resolves.toBeTruthy();
  });

  it('단정적 성향 문구는 저장할 수 없다', async () => {
    const id = await newUser();
    await expect(
      db.query(
        `INSERT INTO personas (user_id, personality, tone) VALUES ($1, ARRAY['당신은 외향형입니다'], '말투')`,
        [id],
      ),
    ).rejects.toThrow(/personas_no_assertive_label/);
  });

  it('카드 문장: 성격·취미·가치관을 문장 목록으로 담는다 (개수는 막지 않고, 성격은 한 문장 이상)', async () => {
    const sentences = (n) => Array.from({ length: n }, (_, i) => `처음에는 조용하지만 친해지면 말이 많아져요 ${i + 1}.`);
    const insert = async (count) => {
      const id = await newUser(`문장 수달 ${count}`);
      return db.query(
        `INSERT INTO personas (user_id, personality, tone, hobbies, "values", ideal) VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, sentences(count), '편안한 말투를 좋아해요.', ['조용한 카페를 찾아다니는 걸 좋아해요.'], ['솔직하게 말해 주는 걸 중요하게 생각해요.'], '같이 걷다가 맛있는 걸 먹는 하루'],
      );
    };
    // 섹션 한도는 글자 수로 세고 서버가 지킨다. DB는 문장 개수를 막지 않는다
    await expect(insert(8)).resolves.toBeTruthy();
    await expect(insert(0)).rejects.toThrow(/personas_personality_check/);
  });

  it('성별은 male/female만 저장할 수 있고, 가상 프로필은 남녀 16명씩이다', async () => {
    await expect(db.query("INSERT INTO users (nickname, animal, gender) VALUES ('성별오류', 'cat', 'x')")).rejects.toThrow();
    await db.query("INSERT INTO users (nickname, animal, gender) VALUES ('성별수달', 'otter', 'female')");
    const { rows } = await db.query('SELECT gender, count(*)::int AS n FROM users WHERE is_mock GROUP BY gender ORDER BY gender');
    expect(rows).toEqual([{ gender: 'female', n: 16 }, { gender: 'male', n: 16 }]);
  });

  it('가상 프로필 32명은 모두 성별에 맞는 서로 다른 사진을 쓴다', async () => {
    const { rows } = await db.query('SELECT nickname, gender, photo FROM users WHERE is_mock');
    expect(rows).toHaveLength(32);
    expect(new Set(rows.map((r) => r.photo)).size).toBe(32);
    for (const r of rows) expect(r.photo).toMatch(r.gender === 'male' ? /^\/profiles\/M\d\d\.webp$/ : /^\/profiles\/F\d\d\.webp$/);
    expect(rows.find((r) => r.nickname === '홍길동').photo).toBe('/profiles/M01.webp');
  });

  it('새 가입자는 사진만 고르고 동물 캐릭터는 비워 둔다. 사진이 없는 이전 가입자는 동물 캐릭터를 쓴다', async () => {
    const { rows } = await db.query(
      "INSERT INTO users (nickname, gender, photo) VALUES ('사진고른수달', 'female', '/profiles/F12.webp') RETURNING animal, photo",
    );
    expect(rows[0]).toEqual({ animal: null, photo: '/profiles/F12.webp' });
    const { rows: old } = await db.query("INSERT INTO users (nickname, animal) VALUES ('사진없는수달', 'otter') RETURNING photo");
    expect(old[0].photo).toBeNull();
    // 사진도 동물도 없으면 보여 줄 아바타가 없다
    await expect(db.query("INSERT INTO users (nickname, gender) VALUES ('빈아바타', 'male')")).rejects.toThrow(/users_avatar_check/);
  });

  it('사진은 M01~M30·F01~F30만, 성별이 있으면 같은 성별 사진만 저장한다', async () => {
    const insert = (nickname, gender, photo) => db.query('INSERT INTO users (nickname, gender, photo) VALUES ($1, $2, $3)', [nickname, gender, photo]);
    await expect(insert('없는번호', 'male', '/profiles/M31.webp')).rejects.toThrow(/users_photo_check/);
    await expect(insert('바깥경로', 'male', 'https://example.com/M01.webp')).rejects.toThrow(/users_photo_check/);
    await expect(insert('성별다름', 'male', '/profiles/F01.webp')).rejects.toThrow(/users_photo_gender_check/);
    await expect(insert('성별다름2', 'female', '/profiles/M30.webp')).rejects.toThrow(/users_photo_gender_check/);
    await expect(insert('남성사진', 'male', '/profiles/M30.webp')).resolves.toBeTruthy();
    await expect(insert('성별없음', null, '/profiles/F01.webp')).resolves.toBeTruthy();
  });

  it('닉네임은 고유하다 (로그인 ID)', async () => {
    await newUser('고유닉네임');
    await expect(newUser('고유닉네임')).rejects.toThrow();
    await expect(newUser('고유닉네임2')).resolves.toBeTruthy();
  });

  it('비밀번호 해시를 저장하고, 목업 프로필은 null로 둔다', async () => {
    const id = await newUser('해시수달');
    await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [id, 'scrypt:salt:hash']);
    const { rows } = await db.query('SELECT password_hash FROM users WHERE id = $1', [id]);
    expect(rows[0].password_hash).toBe('scrypt:salt:hash');
    const mock = (await db.query('SELECT password_hash FROM users WHERE id = $1', [HONG])).rows[0];
    expect(mock.password_hash).toBeNull();
  });
});

describe('가입 질문', () => {
  it('꼬리 질문은 질문마다 1개 (전체 개수는 제한하지 않는다)', async () => {
    const id = await newUser();
    const ins = (q, parent) =>
      db.query('INSERT INTO persona_answers (user_id, question_id, parent_id) VALUES ($1, $2, $3)', [id, q, parent]);
    await ins('weekend', null);
    await ins('weekend_more', 'weekend');
    await ins('ideal_more', 'ideal');
    await ins('values_more', 'values');
    await expect(ins('weekend_more2', 'weekend')).rejects.toThrow(/limited to 1 per question/);
  });
});

describe('추천 · 키워드 일치도', () => {
  it('일치도 순으로 정렬하고, 공통점/차이점을 돌려준다', async () => {
    const me = await newUser();
    // 홍계월 카드(여성 가상 프로필이 모두 쓰는 카드)와 같은 취미·가치관
    await newPersona(me, GYEWOL_CARD.hobbies, GYEWOL_CARD.values);
    // 여성 16명이 모두 100점으로 같으므로, 홍길동까지 보이도록 넉넉히 가져온다
    const { rows } = await db.query('SELECT * FROM recommend_profiles($1, 100)', [me]);
    expect(FEMALE_IDS.has(rows[0].user_id)).toBe(true);
    expect(rows[0].score).toBe(100);
    expect(rows.find((r) => r.user_id === YOUNGHEE).score).toBe(100);
    for (let i = 1; i < rows.length; i++) expect(rows[i - 1].score).toBeGreaterThanOrEqual(rows[i].score);
    expect(rows.every((r) => r.score >= 0 && r.score <= 100)).toBe(true);
    const hong = rows.find((r) => r.user_id === HONG);
    expect(hong.score).toBeLessThan(100);
    expect(hong.different).toEqual(expect.arrayContaining(SEONDAL_CARD.hobbies));
  });

  it('넘긴 프로필과 이미 방이 열린 상대는 제외한다', async () => {
    const me = await newUser();
    await newPersona(me, ['카페 탐방'], ['배려']);
    await db.query('INSERT INTO swipes (swiper_id, target_id, liked) VALUES ($1, $2, false)', [me, YOUNGHEE]);
    await newRoom(me, HONG);
    const ids = (await db.query('SELECT user_id FROM recommend_profiles($1)', [me])).rows.map((r) => r.user_id);
    expect(ids).not.toContain(YOUNGHEE);
    expect(ids).not.toContain(HONG);
    expect(ids).not.toContain(me);
  });
});

describe('채팅방', () => {
  it('같은 두 사람 사이에는 열린 방이 하나만', async () => {
    const me = await newUser();
    await newRoom(me, HONG);
    await expect(newRoom(HONG, me)).rejects.toThrow(/chat_rooms_one_open_pair/);
  });

  it('토키 모의 대화는 요청 전에는 initiator만, 최대 8회', async () => {
    const me = await newUser();
    const room = await newRoom(me, HONG);
    await expect(say(room.id, HONG, '내가 왜 내 토키랑?')).rejects.toThrow(/only the initiator/);
    for (let i = 0; i < 8; i++) {
      await say(room.id, me, `안녕 ${i}`);
      await personaSays(room.id, `반가워요 ${i}`);
    }
    const { rows } = await db.query('SELECT persona_turns FROM chat_rooms WHERE id = $1', [room.id]);
    expect(rows[0].persona_turns).toBe(8);
    await expect(say(room.id, me, '아홉 번째')).rejects.toThrow(/8 turns/);
  });

  it('요청 전까지 상대는 아무것도 볼 수 없고, 요청받은 뒤에는 대화를 보고 수락할 수 있다', async () => {
    const me = await newUser();
    const room = await newRoom(me, HONG);
    await say(room.id, me, '주말엔 뭐 하세요?');
    await db.query(
      `INSERT INTO messages (room_id, sender_type, phase, kind, audience_id, body)
       VALUES ($1, 'system', 'persona', 'notice', $2, '지금은 상대의 AI 토키와 대화 중이에요.')`,
      [room.id, me],
    );
    await personaSays(room.id, '산책을 자주 해요.');

    expect(await visible(room.id, me)).toHaveLength(3);
    expect(await visible(room.id, HONG)).toHaveLength(0);
    await expect(say(room.id, me, '실제 대화', 'real')).rejects.toThrow(/has not started/);

    // 요청하면 partner가 지금까지의 대화를 볼 수 있다 (보고 수락·거절). 전환은 partner가 수락해야 된다
    const requested = (await db.query('SELECT * FROM request_real_chat($1, $2)', [room.id, me])).rows[0];
    expect(requested.mode).toBe('persona');
    expect(requested.real_requested_at).not.toBeNull();
    expect((await visible(room.id, HONG)).map((m) => m.body)).toEqual(['주말엔 뭐 하세요?', '산책을 자주 해요.']);
    const switched = (await db.query('SELECT * FROM start_real_chat($1, $2)', [room.id, HONG])).rows[0];
    expect(switched.id).toBe(room.id);
    expect(switched.mode).toBe('real');

    const partnerSees = await visible(room.id, HONG);
    expect(partnerSees.map((m) => m.body)).toEqual([
      '주말엔 뭐 하세요?',
      '산책을 자주 해요.',
      expect.stringContaining('실제 상대와의 대화'),
    ]);
    // 본인에게만 띄운 안내는 계속 비공개
    expect(partnerSees.some((m) => m.audience_id)).toBe(false);

    await say(room.id, HONG, '안녕하세요!', 'real');
    await say(room.id, me, '반가워요', 'real');
    await expect(say(room.id, me, '토키에게', 'persona')).rejects.toThrow(/persona phase is over/);
    await expect(db.query("UPDATE chat_rooms SET mode = 'persona', real_started_at = NULL WHERE id = $1", [room.id])).rejects.toThrow(
      /cannot go back/,
    );
  });

  it('요청을 받은 사람도 요청한 사람의 토키와 대화한다: 요청받은 뒤에만, 최대 8회, 횟수는 따로 센다', async () => {
    const me = await newUser();
    const other = await newUser('책 읽는 곰', 'bear');
    const room = await newRoom(me, other);
    await say(room.id, me, '주말엔 뭐 하세요?');
    // 토키 말에는 누구의 토키인지 남긴다. 적지 않으면 그 방 토키 주인(partner)의 토키
    await personaSays(room.id, '산책을 자주 해요.');
    const { rows: owners } = await db.query("SELECT persona_user_id FROM messages WHERE room_id = $1 AND sender_type = 'persona'", [room.id]);
    expect(owners).toEqual([{ persona_user_id: other }]);

    // 요청 전: 받는 사람은 말할 수 없고, 요청한 사람의 토키도 말하지 않는다
    await expect(say(room.id, other, '요청 전에 끼어들기')).rejects.toThrow(/only the initiator/);
    await expect(personaOfSays(room.id, me, '요청 전 첫마디')).rejects.toThrow(/only after a real chat request/);

    await db.query('SELECT request_real_chat($1, $2)', [room.id, me]);
    // 요청한 사람의 토키가 첫마디로 말을 건다 (횟수에 들어가지 않는다)
    await personaOfSays(room.id, me, '안녕하세요! 저는 산책을 좋아해요');
    for (let i = 0; i < 8; i++) {
      await say(room.id, other, `안녕 ${i}`);
      await personaOfSays(room.id, me, `반가워요 ${i}`);
    }
    const { rows } = await db.query(
      'SELECT persona_turns, partner_persona_turns, study_group, partner_study_group, mode FROM chat_rooms WHERE id = $1',
      [room.id],
    );
    // 요청한 사람의 횟수와 그룹은 그대로다. 받은 사람의 그룹은 따로 정해진다 (토키와 대화했으니 B)
    expect(rows[0]).toEqual({ persona_turns: 1, partner_persona_turns: 8, study_group: 'B', partner_study_group: 'B', mode: 'persona' });
    await expect(say(room.id, other, '아홉 번째')).rejects.toThrow(/8 turns/);
    // 요청한 사람은 자기 남은 횟수만큼 계속 이야기할 수 있다
    await say(room.id, me, '기다리는 동안 한마디');
    await expect(db.query('UPDATE chat_rooms SET partner_persona_turns = 9 WHERE id = $1', [room.id])).rejects.toThrow(/check/);

    // 방 밖 사람의 토키는 말할 수 없고, 토키가 아닌 메시지에는 토키 주인을 적을 수 없다
    const stranger = await newUser('지나가는 곰', 'bear');
    await expect(personaOfSays(room.id, stranger, '끼어들기')).rejects.toThrow(/1:1 only/);
    await expect(
      db.query(`INSERT INTO messages (room_id, sender_type, sender_user_id, persona_user_id, phase, body) VALUES ($1, 'user', $2, $2, 'persona', '안녕')`, [room.id, me]),
    ).rejects.toThrow(/messages_persona_owner/);
  });

  it('요청을 받은 사람의 토키 대화는 수락하기 전까지 본인만 보고, 수락하면 둘 다 본다', async () => {
    const me = await newUser();
    const other = await newUser('책 읽는 곰', 'bear');
    const room = await newRoom(me, other);
    await say(room.id, me, '주말엔 뭐 하세요?');
    await personaSays(room.id, '산책을 자주 해요.');
    await db.query('SELECT request_real_chat($1, $2)', [room.id, me]);
    await db.query(
      `INSERT INTO messages (room_id, sender_type, phase, kind, audience_id, body)
       VALUES ($1, 'system', 'persona', 'notice', $2, '정하기 전에 요청한 상대의 AI 토키와 이야기해 볼 수 있어요.')`,
      [room.id, other],
    );
    await personaOfSays(room.id, me, '안녕하세요! 저는 산책을 좋아해요');
    await say(room.id, other, '저도 산책 좋아해요');
    await personaOfSays(room.id, me, '어디를 자주 걸으세요?');
    await say(room.id, me, '기다리는 동안 한마디');

    // 받은 사람: 두 대화와 자기에게만 띄운 안내를 모두 본다
    expect((await visible(room.id, other)).map((m) => m.body)).toEqual([
      '주말엔 뭐 하세요?',
      '산책을 자주 해요.',
      '정하기 전에 요청한 상대의 AI 토키와 이야기해 볼 수 있어요.',
      '안녕하세요! 저는 산책을 좋아해요',
      '저도 산책 좋아해요',
      '어디를 자주 걸으세요?',
      '기다리는 동안 한마디',
    ]);
    // 요청한 사람: 자기 토키 대화만 본다. 받은 사람이 내 토키와 나눈 대화(내 토키의 말 포함)는 보이지 않는다
    expect((await visible(room.id, me)).map((m) => m.body)).toEqual(['주말엔 뭐 하세요?', '산책을 자주 해요.', '기다리는 동안 한마디']);

    await db.query('SELECT start_real_chat($1, $2)', [room.id, other]);
    const mine = (await visible(room.id, me)).map((m) => m.body);
    expect(mine).toContain('저도 산책 좋아해요');
    expect(mine).toContain('어디를 자주 걸으세요?');
    // 본인에게만 띄운 안내는 수락한 뒤에도 비공개
    expect(mine).not.toContain('정하기 전에 요청한 상대의 AI 토키와 이야기해 볼 수 있어요.');
    expect(await visible(room.id, other)).toHaveLength(8);
    // 실제 대화가 시작되면 토키 단계는 두 사람 모두 끝난다
    await expect(say(room.id, other, '토키에게', 'persona')).rejects.toThrow(/persona phase is over/);
  });

  it('방의 두 사람 외에는 말할 수도, 볼 수도 없다 (1:1)', async () => {
    const me = await newUser();
    const stranger = await newUser('지나가는 곰', 'bear');
    const room = await newRoom(me, HONG);
    await db.query('SELECT request_real_chat($1, $2)', [room.id, me]);
    await db.query('SELECT start_real_chat($1, $2)', [room.id, HONG]);
    await expect(say(room.id, stranger, '끼어들기', 'real')).rejects.toThrow(/1:1 only/);
    expect(await visible(room.id, stranger)).toHaveLength(0);
    await expect(db.query('SELECT start_real_chat($1, $2)', [room.id, stranger])).rejects.toThrow(/not a room member/);
  });

  it('실제 대화는 initiator가 요청하고 partner만 수락한다', async () => {
    const me = await newUser();
    const room = await newRoom(me, HONG);
    await expect(db.query('SELECT start_real_chat($1, $2)', [room.id, HONG])).rejects.toThrow(/was not requested/);
    await expect(db.query('SELECT request_real_chat($1, $2)', [room.id, HONG])).rejects.toThrow(/only the initiator/);
    await db.query('SELECT request_real_chat($1, $2)', [room.id, me]);
    await expect(db.query('SELECT start_real_chat($1, $2)', [room.id, me])).rejects.toThrow(/only the partner/);
    // 요청 없이 mode만 바꿀 수 없다
    const other = await newRoom(await newUser('책 읽는 곰', 'bear'), YOUNGHEE);
    await expect(
      db.query("UPDATE chat_rooms SET mode = 'real', real_started_at = now() WHERE id = $1", [other.id]),
    ).rejects.toThrow(/chat_rooms_real_needs_request/);
  });

  it('메시지는 수정할 수 없고, 닫힌 방에는 쓸 수 없다', async () => {
    const me = await newUser();
    const room = await newRoom(me, HONG);
    await say(room.id, me, '안녕하세요');
    await expect(db.query("UPDATE messages SET body = '수정' WHERE room_id = $1", [room.id])).rejects.toThrow(/append-only/);
    await db.query('UPDATE chat_rooms SET closed_at = now(), closed_by = $2 WHERE id = $1', [room.id, me]);
    await expect(say(room.id, me, '또 안녕')).rejects.toThrow(/closed/);
    // 방을 나가면 같은 상대와 새 방을 열 수 있다
    await expect(newRoom(me, HONG)).resolves.toBeTruthy();
  });
});

describe('세션 버전 · 온보딩 진행 상태', () => {
  it('세션 버전은 0에서 시작하고 음수가 될 수 없다', async () => {
    const me = await newUser();
    expect((await db.query('SELECT session_version FROM users WHERE id = $1', [me])).rows[0].session_version).toBe(0);
    await expect(db.query('UPDATE users SET session_version = -1 WHERE id = $1', [me])).rejects.toThrow();
  });

  it('온보딩 진행 상태를 JSON으로 저장하고, 사용자를 지우면 같이 지워진다', async () => {
    const me = await newUser();
    const draft = { answers: [{ questionId: 'weekend', text: '카페' }], card: { hobbies: ['카페'] }, pendingFollowUp: null, followUpsUsed: 0 };
    await db.query('INSERT INTO onboarding_drafts (user_id, draft) VALUES ($1, $2)', [me, JSON.stringify(draft)]);
    expect((await db.query('SELECT draft FROM onboarding_drafts WHERE user_id = $1', [me])).rows[0].draft).toEqual(draft);
    await db.query('DELETE FROM users WHERE id = $1', [me]);
    expect((await db.query('SELECT count(*)::int AS n FROM onboarding_drafts')).rows[0].n).toBe(0);
  });
});

describe('토키 구체화 대화', () => {
  const ask = (user, turn, question = '요즘 새로 해 보고 싶은 게 있나요?') =>
    db.query(`INSERT INTO persona_refinements (user_id, turn, section, question) VALUES ($1, $2, 'hobbies', $3)`, [user, turn, question]);
  const reply = (user, turn, text = '등산을 시작해 보고 싶어요') =>
    db.query('UPDATE persona_refinements SET answer_text = $3, answered_at = now() WHERE user_id = $1 AND turn = $2', [user, turn, text]);

  it('카드가 있어야 시작할 수 있다', async () => {
    const me = await newUser();
    await expect(ask(me, 1)).rejects.toThrow();
    await newPersona(me, ['카페 탐방'], ['배려']);
    await ask(me, 1);
  });

  it('최대 5회, 답하지 않은 질문은 하나만', async () => {
    const me = await newUser();
    await newPersona(me, ['카페 탐방'], ['배려']);
    await ask(me, 1);
    // 답하기 전에는 다음 질문을 둘 수 없다
    await expect(ask(me, 2)).rejects.toThrow(/persona_refinements_one_pending/);
    await reply(me, 1);
    for (let turn = 2; turn <= 5; turn++) {
      await ask(me, turn);
      await reply(me, turn);
    }
    await expect(ask(me, 6)).rejects.toThrow(/persona_refinements_turn_check/);
  });

  it('섹션은 카드의 다섯 가지만, 빈 답변은 저장할 수 없다', async () => {
    const me = await newUser();
    await newPersona(me, ['카페 탐방'], ['배려']);
    await expect(
      db.query(`INSERT INTO persona_refinements (user_id, turn, section, question) VALUES ($1, 1, 'job', '무슨 일을 하세요?')`, [me]),
    ).rejects.toThrow();
    await ask(me, 1);
    await expect(reply(me, 1, '   ')).rejects.toThrow();
  });

  it('사용자를 지우면 같이 지워진다', async () => {
    const me = await newUser();
    await newPersona(me, ['카페 탐방'], ['배려']);
    await ask(me, 1);
    await db.query('DELETE FROM users WHERE id = $1', [me]);
    expect((await db.query('SELECT count(*)::int AS n FROM persona_refinements')).rows[0].n).toBe(0);
  });
});

describe('페르소나 문서 원문 (가상 프로필)', () => {
  it('가상 프로필은 모두 페르소나 문서 원문이 있고 (남성은 김선달, 여성은 홍계월 것), 빈 문자열은 저장할 수 없다', async () => {
    const { rows } = await db.query(
      'SELECT u.nickname, u.gender, p.persona_doc FROM personas p JOIN users u ON u.id = p.user_id WHERE p.persona_doc IS NOT NULL ORDER BY u.nickname',
    );
    expect(rows.map((r) => r.nickname)).toEqual(SEEDS.map((p) => p.nickname).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    const docOf = (gender) => [...new Set(rows.filter((r) => r.gender === gender).map((r) => r.persona_doc))];
    // 같은 성별끼리는 문서가 하나로 같다
    expect(docOf('male')).toHaveLength(1);
    expect(docOf('female')).toHaveLength(1);
    expect(docOf('male')[0]).toContain('자주 사용하는 표현');
    expect(docOf('female')[0]).toContain('관찰형 + 능청형 + 자조형 유머');
    for (const r of rows) expect(r.persona_doc).toContain('대화의 기본 원칙');
    const me = await newUser();
    await newPersona(me, ['카페 탐방'], ['배려']);
    await expect(db.query("UPDATE personas SET persona_doc = '  ' WHERE user_id = $1", [me])).rejects.toThrow(/check/);
  });
});

describe('토키 첫마디', () => {
  it('80자까지 저장하고, 빈 문자열은 저장할 수 없다. 가상 프로필은 모두 첫마디가 있다', async () => {
    const me = await newUser();
    await newPersona(me, ['카페 탐방'], ['배려']);
    await db.query('UPDATE personas SET opener = $2 WHERE user_id = $1', [me, '안녕하세요! 요즘 어떤 영화 보세요?']);
    await expect(db.query('UPDATE personas SET opener = $2 WHERE user_id = $1', [me, '   '])).rejects.toThrow(/check/);
    await expect(db.query('UPDATE personas SET opener = $2 WHERE user_id = $1', [me, '가'.repeat(81)])).rejects.toThrow();
    const { rows } = await db.query(
      'SELECT count(*)::int AS n FROM personas p JOIN users u ON u.id = p.user_id WHERE u.is_mock AND p.opener IS NOT NULL',
    );
    expect(rows[0].n).toBe(32);
  });

  it('첫마디는 모의 대화 횟수에 들어가지 않는다', async () => {
    const me = await newUser();
    const room = await newRoom(me, HONG);
    await personaSays(room.id, '안녕하세요! 산책하기 좋은 코스 알고 있어요?');
    const { rows } = await db.query('SELECT persona_turns FROM chat_rooms WHERE id = $1', [room.id]);
    expect(rows[0].persona_turns).toBe(0);
  });
});

describe('상태 메시지 (한 줄 소개)', () => {
  it('공백 아닌 1~60자 한 줄만 저장하고, 비워 두면(NULL) 허용한다', async () => {
    const me = await newUser();
    await newPersona(me, ['카페 탐방'], ['배려']);
    const set = (intro) => db.query('UPDATE personas SET intro = $2 WHERE user_id = $1', [me, intro]);
    await set('주말엔 전시 보고 카페에서 쉬는 걸 좋아해요.');
    await set('가'.repeat(60));
    await set(null);
    await expect(set('   ')).rejects.toThrow(/personas_intro_length/);
    await expect(set('가'.repeat(61))).rejects.toThrow(/personas_intro_length/);
    await expect(set('첫 줄\n둘째 줄')).rejects.toThrow(/personas_intro_length/);
  });

  it('단정적 성향 문구는 상태 메시지로도 저장할 수 없다', async () => {
    const me = await newUser();
    await newPersona(me, ['카페 탐방'], ['배려']);
    await expect(
      db.query('UPDATE personas SET intro = $2 WHERE user_id = $1', [me, '당신은 외향형입니다']),
    ).rejects.toThrow(/personas_intro_no_assertive_label/);
  });

  it('상태 메시지도 조정 검사 플래그 대상이다 (source = intro)', async () => {
    const me = await newUser();
    await newPersona(me, ['카페 탐방'], ['배려']);
    await db.query("INSERT INTO moderation_flags (user_id, source, categories) VALUES ($1, 'intro', ARRAY['harassment'])", [me]);
    const { rows } = await db.query('SELECT flag_count FROM personas WHERE user_id = $1', [me]);
    expect(rows[0].flag_count).toBe(1);
    await expect(
      db.query("INSERT INTO moderation_flags (user_id, source, categories) VALUES ($1, 'nickname', ARRAY['harassment'])", [me]),
    ).rejects.toThrow(/moderation_flags_source_check/);
  });

  it('가상 프로필의 소개도 모두 이 규칙에 맞는다', async () => {
    const { rows } = await db.query(
      'SELECT count(*)::int AS n FROM personas p JOIN users u ON u.id = p.user_id WHERE u.is_mock AND char_length(p.intro) BETWEEN 1 AND 60',
    );
    expect(rows[0].n).toBe(32);
  });
});

describe('위험·욕설 표현 플래그', () => {
  it('플래그를 기록하면 토키에 표시가 남는다', async () => {
    const me = await newUser();
    await newPersona(me, ['카페 탐방'], ['배려']);
    const room = await newRoom(me, HONG);
    const { rows: msg } = await db.query(
      `INSERT INTO messages (room_id, sender_type, sender_user_id, phase, body) VALUES ($1, 'user', $2, 'persona', '가짜 욕설') RETURNING id`,
      [room.id, me],
    );
    const flag = (categories, source = 'message') =>
      db.query('INSERT INTO moderation_flags (user_id, room_id, message_id, source, categories) VALUES ($1, $2, $3, $4, $5)', [
        me,
        room.id,
        msg[0].id,
        source,
        categories,
      ]);
    await flag(['harassment']);
    await flag(['harassment', 'hate']);
    const { rows } = await db.query('SELECT flag_count, flagged_at FROM personas WHERE user_id = $1', [me]);
    expect(rows[0].flag_count).toBe(2);
    expect(rows[0].flagged_at).not.toBeNull();
    // 분류가 없거나 출처가 정해진 것이 아니면 저장할 수 없다
    await expect(flag([])).rejects.toThrow(/check/);
    await expect(flag(['hate'], 'profile')).rejects.toThrow(/check/);
  });

  it('방을 지워도 기록은 남고, 사용자를 지우면 같이 지워진다', async () => {
    const me = await newUser();
    await newPersona(me, ['카페 탐방'], ['배려']);
    const room = await newRoom(me, HONG);
    await db.query("INSERT INTO moderation_flags (user_id, room_id, source, categories) VALUES ($1, $2, 'message', ARRAY['violence'])", [me, room.id]);
    await db.query('DELETE FROM chat_rooms WHERE id = $1', [room.id]);
    expect((await db.query('SELECT room_id FROM moderation_flags WHERE user_id = $1', [me])).rows).toEqual([{ room_id: null }]);
    await db.query('DELETE FROM users WHERE id = $1', [me]);
    expect((await db.query('SELECT 1 FROM moderation_flags WHERE user_id = $1', [me])).rowCount).toBe(0);
  });
});

describe('하루 프로필 제한', () => {
  it('날짜별 횟수를 하나씩 올리고, 음수는 저장할 수 없다', async () => {
    const me = await newUser();
    const add = () =>
      db.query(
        `INSERT INTO daily_swipes (user_id, day, count) VALUES ($1, '2026-12-01', 1)
         ON CONFLICT (user_id, day) DO UPDATE SET count = daily_swipes.count + 1 RETURNING count`,
        [me],
      );
    expect((await add()).rows[0].count).toBe(1);
    expect((await add()).rows[0].count).toBe(2);
    await expect(db.query("INSERT INTO daily_swipes (user_id, day, count) VALUES ($1, '2026-12-02', -1)", [me])).rejects.toThrow();
  });
});

describe('신고 · 차단', () => {
  const block = (a, b) => db.query('INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2)', [a, b]);

  it('차단하면 열린 방이 닫히고, 새 방을 열 수 없다', async () => {
    const me = await newUser();
    const room = await newRoom(me, HONG);
    await block(me, HONG);
    const { rows } = await db.query('SELECT closed_at, closed_by FROM chat_rooms WHERE id = $1', [room.id]);
    expect(rows[0].closed_at).not.toBeNull();
    expect(rows[0].closed_by).toBe(me);
    await expect(newRoom(me, HONG)).rejects.toThrow(/blocked/);
    await expect(newRoom(HONG, me)).rejects.toThrow(/blocked/);
  });

  it('차단한 사이는 서로의 추천에 나오지 않는다', async () => {
    const me = await newUser();
    const other = await newUser('책 읽는 곰', 'bear');
    await newPersona(me, ['카페 탐방'], ['배려']);
    await newPersona(other, ['카페 탐방'], ['배려']);
    await block(other, me);
    const mine = (await db.query('SELECT user_id FROM recommend_profiles($1)', [me])).rows.map((r) => r.user_id);
    const theirs = (await db.query('SELECT user_id FROM recommend_profiles($1)', [other])).rows.map((r) => r.user_id);
    expect(mine).not.toContain(other);
    expect(theirs).not.toContain(me);
    expect(mine).toContain(YOUNGHEE);
  });

  it('자기 자신은 차단할 수 없다', async () => {
    const me = await newUser();
    await expect(block(me, me)).rejects.toThrow();
  });

  it('신고 사유는 정해진 것만, 계정을 지워도 신고 기록은 남는다', async () => {
    const me = await newUser();
    const other = await newUser('책 읽는 곰', 'bear');
    const ins = (reason) =>
      db.query('INSERT INTO reports (reporter_id, target_id, reason, detail) VALUES ($1, $2, $3, $4)', [me, other, reason, '불쾌한 말']);
    await expect(ins('weird')).rejects.toThrow();
    await ins('abuse');
    await db.query('DELETE FROM users WHERE id = $1', [other]);
    const { rows } = await db.query('SELECT reporter_id, target_id, status FROM reports');
    expect(rows).toEqual([{ reporter_id: me, target_id: null, status: 'open' }]);
  });
});

describe('불확실성 감소 설문 (A/B 실험)', () => {
  // 그룹은 매칭(chat_rooms.study_group)마다 행동으로 정해진다 (020), 성별과 무관하게 모두 같다:
  //  A = 토키와 대화 없이 실제 대화를 요청(AI 대화 없음), B = 토키에게 메시지를 보냄(AI 대화 있음), NULL = 아직 미정
  // 요청을 받은 사람의 그룹은 따로다 (chat_rooms.partner_study_group, 023): 토키와 대화하고 수락하면 B, 대화 없이 수락하면 A
  const answer = (user, match, phase, q = {}, skipped = false) =>
    db.query(
      `INSERT INTO survey_responses (user_id, match_id, phase, q1, q2, q3, q4, skipped)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [user, match, phase, q.q1 ?? null, q.q2 ?? null, q.q3 ?? null, q.q4 ?? null, skipped],
    );
  const groupOf = async (roomId) => (await db.query('SELECT study_group FROM chat_rooms WHERE id = $1', [roomId])).rows[0].study_group;
  /** 실제 대화를 시작하고 메시지를 n개 주고받는다 */
  async function realChat(room, me, partner, n) {
    await db.query('SELECT request_real_chat($1, $2)', [room.id, me]);
    await db.query('SELECT start_real_chat($1, $2)', [room.id, partner]);
    for (let i = 0; i < n; i++) await say(room.id, i % 2 ? partner : me, `실제 메시지 ${i + 1}`, 'real');
  }

  it('사용자 단위 그룹은 없다: 가입할 때 무작위로 나누지 않는다', async () => {
    const { rows } = await db.query(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name IN ('users', 'survey_responses') AND column_name = 'group'`,
    );
    expect(rows).toEqual([]);
  });

  it('토키 대화 없이 바로 요청하면 A, 토키에게 먼저 말을 걸면 B, 그 전에는 미정', async () => {
    const me = await newUser('설문수달');
    const direct = await newRoom(me, YOUNGHEE);
    const toki = await newRoom(me, HONG);
    expect(await groupOf(toki.id)).toBeNull();
    expect(await groupOf(direct.id)).toBeNull();
    // 토키의 첫마디(상대가 써 둔 말)만으로는 정해지지 않는다
    await personaSays(toki.id, '안녕하세요, 홍길동의 토키예요');
    expect(await groupOf(toki.id)).toBeNull();
    await say(toki.id, me, '안녕하세요');
    expect(await groupOf(toki.id)).toBe('B');
    await db.query('SELECT request_real_chat($1, $2)', [direct.id, me]);
    expect(await groupOf(direct.id)).toBe('A');
  });

  it('성별과 상관없이 같은 규칙이다', async () => {
    const he = await newUser('설문수달');
    const she = await newUser('설문토끼');
    await db.query("UPDATE users SET gender = 'male' WHERE id = $1", [he]);
    await db.query("UPDATE users SET gender = 'female' WHERE id = $1", [she]);
    const r1 = await newRoom(he, HONG);
    const r2 = await newRoom(she, YOUNGHEE);
    for (const [user, room] of [[he, r1], [she, r2]]) {
      await answer(user, room.id, 'pre', { q1: 3, q2: 3 });
      await db.query('SELECT request_real_chat($1, $2)', [room.id, user]);
      expect(await groupOf(room.id)).toBe('A');
    }
  });

  it('한 번 정해진 그룹은 바뀌지 않는다 (A로 요청한 뒤 토키와 이야기해도 A)', async () => {
    const me = await newUser('설문수달');
    const room = await newRoom(me, HONG);
    await db.query('SELECT request_real_chat($1, $2)', [room.id, me]);
    await say(room.id, me, '수락을 기다리는 동안 토키에게');
    expect(await groupOf(room.id)).toBe('A');
    await expect(db.query("UPDATE chat_rooms SET study_group = 'B' WHERE id = $1", [room.id])).rejects.toThrow(/fixed once decided/);
    const b = await newRoom(me, YOUNGHEE);
    await say(b.id, me, '안녕하세요');
    await db.query('SELECT request_real_chat($1, $2)', [b.id, me]);
    expect(await groupOf(b.id)).toBe('B');
  });

  it('단계별 문항만 저장하고, 나머지 문항은 NULL이어야 한다', async () => {
    const me = await newUser('설문수달');
    const room = await newRoom(me, HONG);
    // 사전 설문은 Q1·Q2만: Q3를 채우면 거절
    await expect(answer(me, room.id, 'pre', { q1: 4, q2: 2, q3: 3 })).rejects.toThrow();
    // 문항을 빠뜨려도 거절
    await expect(answer(me, room.id, 'pre', { q1: 4 })).rejects.toThrow();
    // 점수는 1~5
    await expect(answer(me, room.id, 'pre', { q1: 6, q2: 2 })).rejects.toThrow();
    await answer(me, room.id, 'pre', { q1: 4, q2: 2 });
    // Q1은 원점수 그대로 저장한다 (역코딩은 분석할 때)
    const { rows } = await db.query('SELECT q1, q2, q3, q4, skipped FROM survey_responses WHERE match_id = $1', [room.id]);
    expect(rows[0]).toEqual({ q1: 4, q2: 2, q3: null, q4: null, skipped: false });
  });

  it('건너뛰면 점수 없이 skipped만 남고, 같은 단계는 매칭당 한 번만', async () => {
    const me = await newUser('설문수달');
    const room = await newRoom(me, HONG);
    await expect(answer(me, room.id, 'pre', { q1: 3 }, true)).rejects.toThrow();
    await answer(me, room.id, 'pre', {}, true);
    await expect(answer(me, room.id, 'pre', { q1: 3, q2: 3 })).rejects.toThrow(/survey_responses_user_id_match_id_phase_key|duplicate/);
  });

  it('사전 설문은 실제 대화를 요청하기 전까지 (토키와 대화했든 안 했든)', async () => {
    const me = await newUser('설문수달');
    const toki = await newRoom(me, HONG);
    await say(toki.id, me, '안녕하세요');
    // 토키와 대화한 뒤, 요청 전이면 받는다 (B)
    await answer(me, toki.id, 'pre', { q1: 2, q2: 4 });
    const direct = await newRoom(me, YOUNGHEE);
    await db.query('SELECT request_real_chat($1, $2)', [direct.id, me]);
    await expect(answer(me, direct.id, 'pre', { q1: 2, q2: 4 })).rejects.toThrow(/before the real chat request/);
  });

  it('사후 설문은 응답자가 실제 대화에서 직접 메시지를 3개 보낸 뒤에만 (상대 메시지는 세지 않는다)', async () => {
    const me = await newUser('설문수달');
    const partner = await newUser('설문곰');
    const room = await newRoom(me, partner);
    await expect(answer(me, room.id, 'post', { q1: 3, q2: 3, q3: 3 })).rejects.toThrow(/3 real messages from the respondent/);
    await db.query('SELECT request_real_chat($1, $2)', [room.id, me]);
    await db.query('SELECT start_real_chat($1, $2)', [room.id, partner]);
    // 상대가 아무리 많이 보내도 내 메시지가 아니면 세지 않는다
    for (let i = 0; i < 5; i++) await say(room.id, partner, `상대 메시지 ${i + 1}`, 'real');
    await say(room.id, me, '내 메시지 1', 'real');
    await say(room.id, me, '내 메시지 2', 'real');
    await expect(answer(me, room.id, 'post', { q1: 3, q2: 3, q3: 3 })).rejects.toThrow(/3 real messages from the respondent/);
    await say(room.id, me, '내 메시지 3', 'real');
    await answer(me, room.id, 'post', { q1: 3, q2: 3, q3: 3 });
  });

  it('가상 프로필은 설문 대상이 아니다', async () => {
    const mock = (await db.query('SELECT id FROM users WHERE is_mock LIMIT 1')).rows[0].id;
    const me = await newUser('설문수달');
    const room = await newRoom(mock, me);
    await expect(answer(mock, room.id, 'pre', {}, true)).rejects.toThrow(/mock profiles/);
  });

  it('매칭의 두 사람만 답하고, 연 사람은 처음 3번의 매칭에서만 받는다 (닫힌 방도 센다)', async () => {
    const me = await newUser('설문수달');
    const partner = await newUser('설문토끼');
    const outsider = await newUser('설문곰');
    const first = await newRoom(partner, me);
    await expect(answer(outsider, first.id, 'pre', {}, true)).rejects.toThrow(/only the two people in the match/);
    // 요청을 받기 전에는 받은 사람이 답할 것이 없다
    await expect(answer(me, first.id, 'pre', {}, true)).rejects.toThrow(/only after a real chat request/);

    const mocks = (await db.query('SELECT id FROM users WHERE is_mock ORDER BY id LIMIT 4')).rows.map((r) => r.id);
    const rooms = [];
    for (const m of mocks) {
      const room = await newRoom(me, m);
      rooms.push(room);
      await db.query('UPDATE chat_rooms SET closed_at = now(), closed_by = $2 WHERE id = $1', [room.id, me]);
    }
    const idx = (await db.query('SELECT survey_match_index($1) AS i', [rooms[3].id])).rows[0].i;
    expect(idx).toBe(3);
    await answer(me, rooms[2].id, 'pre', {}, true);
    await expect(answer(me, rooms[3].id, 'pre', {}, true)).rejects.toThrow(/first 3 matches/);
  });

  describe('요청을 받은 사람의 설문', () => {
    const partnerGroupOf = async (roomId) =>
      (await db.query('SELECT partner_study_group FROM chat_rooms WHERE id = $1', [roomId])).rows[0].partner_study_group;
    const request = (room, initiator) => db.query('SELECT request_real_chat($1, $2)', [room.id, initiator]);
    const accept = (room, partner) => db.query('SELECT start_real_chat($1, $2)', [room.id, partner]);

    it('받은 사람의 그룹은 본인 행동으로: 토키와 대화하면 B, 대화 없이 수락하면 A, 그 전에는 미정', async () => {
      const me = await newUser('설문수달');
      const talker = await newUser('설문곰');
      const direct = await newUser('설문토끼');
      const withToki = await newRoom(me, talker);
      const noToki = await newRoom(me, direct);
      // 요청한 사람은 한쪽에서만 토키와 대화했다: 받은 사람의 그룹과는 상관없다
      await say(noToki.id, me, '안녕하세요');
      await request(withToki, me);
      await request(noToki, me);
      expect(await partnerGroupOf(withToki.id)).toBeNull();
      expect(await partnerGroupOf(noToki.id)).toBeNull();

      await personaOfSays(withToki.id, me, '안녕하세요, 제 토키예요');
      expect(await partnerGroupOf(withToki.id)).toBeNull();
      await say(withToki.id, talker, '토키에게 물어볼게요');
      expect(await partnerGroupOf(withToki.id)).toBe('B');
      await accept(withToki, talker);
      expect(await partnerGroupOf(withToki.id)).toBe('B');

      await accept(noToki, direct);
      expect(await partnerGroupOf(noToki.id)).toBe('A');
      // 요청한 사람의 그룹은 그대로 (A: 토키 없이 요청, B: 토키와 대화)
      expect(await groupOf(withToki.id)).toBe('A');
      expect(await groupOf(noToki.id)).toBe('B');
      await expect(db.query("UPDATE chat_rooms SET partner_study_group = 'B' WHERE id = $1", [noToki.id])).rejects.toThrow(/fixed once decided/);
    });

    it('사전 설문은 요청을 받은 뒤 수락하기 전에만', async () => {
      const me = await newUser('설문수달');
      const partner = await newUser('설문곰');
      const room = await newRoom(me, partner);
      await expect(answer(partner, room.id, 'pre', { q1: 4, q2: 2 })).rejects.toThrow(/only after a real chat request/);
      await request(room, me);
      await answer(partner, room.id, 'pre', { q1: 4, q2: 2 });
      // 요청한 사람은 요청한 뒤에는 사전 설문에 답할 수 없다 (역할마다 위치가 다르다)
      await expect(answer(me, room.id, 'pre', { q1: 4, q2: 2 })).rejects.toThrow(/before the real chat request/);

      const late = await newRoom(me, await newUser('설문토끼'));
      const latePartner = (await db.query('SELECT partner_id FROM chat_rooms WHERE id = $1', [late.id])).rows[0].partner_id;
      await request(late, me);
      await accept(late, latePartner);
      await expect(answer(latePartner, late.id, 'pre', { q1: 4, q2: 2 })).rejects.toThrow(/before accepting the request/);
    });

    it('사후는 내가 보낸 실제 메시지 3개 뒤, 후속은 내가 토키와 대화한 매칭(B)에서만', async () => {
      const me = await newUser('설문수달');
      const partner = await newUser('설문곰');
      const room = await newRoom(me, partner);
      await request(room, me);
      await say(room.id, partner, '토키에게 물어볼게요');
      await accept(room, partner);
      for (let i = 0; i < 8; i++) await say(room.id, me, `요청한 사람 메시지 ${i + 1}`, 'real');
      await say(room.id, partner, '내 메시지 1', 'real');
      await say(room.id, partner, '내 메시지 2', 'real');
      await expect(answer(partner, room.id, 'post', { q1: 3, q2: 3, q3: 3 })).rejects.toThrow(/3 real messages from the respondent/);
      await say(room.id, partner, '내 메시지 3', 'real');
      await answer(partner, room.id, 'post', { q1: 3, q2: 3, q3: 3 });
      // 두 사람 합 11개: 받은 사람은 B라서 후속 설문에 답한다. 요청한 사람은 A라서 답하지 않는다
      await answer(partner, room.id, 'followup', { q4: 4 });
      await expect(answer(me, room.id, 'followup', { q4: 4 })).rejects.toThrow(/talked with the toki/);

      // 토키와 대화하지 않고 수락한 사람(A)은 후속 설문이 없다
      const direct = await newUser('설문토끼');
      const a = await newRoom(me, direct);
      await say(a.id, me, '안녕하세요');
      await realChat(a, me, direct, 10);
      await expect(answer(direct, a.id, 'followup', { q4: 4 })).rejects.toThrow(/talked with the toki/);
      await answer(me, a.id, 'followup', { q4: 4 });
    });

    it('처음 3번의 받은 요청에서만 받는다: 내가 연 매칭과 따로 세고, 거절해 닫힌 요청도 센다', async () => {
      const me = await newUser('설문수달');
      const idx = async (room) => (await db.query('SELECT survey_request_index($1) AS i', [room.id])).rows[0].i;
      // 내가 연 매칭 3개 (받은 요청 순번과는 상관없다)
      for (const m of (await db.query('SELECT id FROM users WHERE is_mock ORDER BY id LIMIT 3')).rows) await newRoom(me, m.id);
      const rooms = [];
      for (let i = 0; i < 5; i++) rooms.push(await newRoom(await newUser(`요청하는 곰 ${i}`, 'bear'), me));
      // 아직 요청이 없는 방은 순번이 없다. 순번은 방을 연 순서가 아니라 요청을 받은 순서다
      expect(await idx(rooms[0])).toBeNull();
      for (const i of [4, 1, 2, 3]) await request(rooms[i], rooms[i].initiator_id);
      const order = [];
      for (const i of [4, 1, 2, 3]) order.push(await idx(rooms[i]));
      expect(order).toEqual([0, 1, 2, 3]);
      // 거절해서 닫힌 요청도 센다
      await db.query('UPDATE chat_rooms SET closed_at = now(), closed_by = $2 WHERE id = $1', [rooms[4].id, me]);
      await answer(me, rooms[2].id, 'pre', { q1: 3, q2: 3 });
      await expect(answer(me, rooms[3].id, 'pre', { q1: 3, q2: 3 })).rejects.toThrow(/first 3 received requests/);
    });

    it('가상 프로필이 연 매칭에서는 받지 않고, 그룹이 없는 실제 대화(이전에 수락된 방)도 받지 않는다', async () => {
      const mock = (await db.query('SELECT id FROM users WHERE is_mock LIMIT 1')).rows[0].id;
      const me = await newUser('설문수달');
      const fromMock = await newRoom(mock, me);
      await request(fromMock, mock);
      await expect(answer(me, fromMock.id, 'pre', { q1: 3, q2: 3 })).rejects.toThrow(/mock profiles/);

      // 이 기능 전에 수락된 방: 받은 사람의 그룹이 없다 (트리거를 끄고 그 상태를 만든다)
      const other = await newUser('설문곰');
      const old = await newRoom(other, me);
      await db.query('ALTER TABLE chat_rooms DISABLE TRIGGER chat_rooms_partner_study_group');
      try {
        await request(old, other);
        await accept(old, me);
      } finally {
        await db.query('ALTER TABLE chat_rooms ENABLE TRIGGER chat_rooms_partner_study_group');
      }
      for (let i = 0; i < 3; i++) await say(old.id, me, `내 메시지 ${i + 1}`, 'real');
      // 나중에 방이 바뀌어도(읽음·닫힘 등) 그룹이 뒤늦게 채워지지 않는다
      await db.query('UPDATE chat_rooms SET closed_at = now(), closed_by = $2 WHERE id = $1', [old.id, other]);
      expect(await partnerGroupOf(old.id)).toBeNull();
      await expect(answer(me, old.id, 'post', { q1: 3, q2: 3, q3: 3 })).rejects.toThrow(/3 real messages from the respondent/);
    });

    it('match_message_counts에서 받은 사람의 그룹·요청 시각·가상 프로필 여부를 본다', async () => {
      const me = await newUser('설문수달');
      const partner = await newUser('설문곰');
      const room = await newRoom(me, partner);
      await request(room, me);
      await say(room.id, partner, '토키에게 물어볼게요');
      const mockRoom = await newRoom(me, HONG);
      const { rows } = await db.query('SELECT * FROM match_message_counts WHERE match_id = ANY($1) ORDER BY created_at, match_id', [[room.id, mockRoom.id]]);
      const byId = new Map(rows.map((r) => [r.match_id, r]));
      expect(byId.get(room.id)).toMatchObject({ group: 'A', partner_group: 'B', partner_is_mock: false, partner_persona_turns: 1 });
      expect(byId.get(room.id).real_requested_at).not.toBeNull();
      expect(byId.get(mockRoom.id)).toMatchObject({ group: null, partner_group: null, partner_is_mock: true, real_requested_at: null });
    });
  });

  it('후속 설문은 B 매칭(토키와 대화)에서, 실제 대화 메시지 10개 이상부터', async () => {
    const me = await newUser('설문수달');
    const partner = await newUser('설문곰');
    const room = await newRoom(me, partner);
    await say(room.id, me, '안녕하세요');
    await realChat(room, me, partner, 9);
    await expect(answer(me, room.id, 'followup', { q4: 4 })).rejects.toThrow(/10 real messages/);
    await say(room.id, partner, '실제 메시지 10', 'real');
    await answer(me, room.id, 'followup', { q4: 4 });
    await expect(answer(me, room.id, 'followup', { q4: 5 })).rejects.toThrow();

    // A 매칭(토키 없이 요청)은 토키 소재를 묻는 후속 설문이 없다
    const other = await newUser('설문토끼');
    const a = await newRoom(me, other);
    await realChat(a, me, other, 10);
    await expect(answer(me, a.id, 'followup', { q4: 4 })).rejects.toThrow(/talked with the toki/);
  });

  it('match_id로 실제 대화 메시지 수와 매칭 그룹을 조회한다 (시스템 안내·토키 대화는 따로 센다)', async () => {
    const me = await newUser('설문수달');
    const partner = await newUser('설문곰');
    const room = await newRoom(me, partner);
    await say(room.id, me, '토키에게 하는 말');
    await personaSays(room.id, '토키의 대답');
    await realChat(room, me, partner, 2);
    const { rows } = await db.query('SELECT * FROM match_message_counts WHERE match_id = $1', [room.id]);
    expect(rows[0]).toMatchObject({
      group: 'B',
      initiator_is_mock: false,
      mode: 'real',
      real_message_count: '2',
      persona_message_count: '1',
      persona_turns: 1,
      partner_persona_turns: 0,
    });
  });

  it('요청을 받은 사람의 토키 대화는 그룹과 토키 대화 수에 들어가지 않는다 (따로 센다)', async () => {
    const me = await newUser('설문수달');
    const partner = await newUser('설문곰');
    const room = await newRoom(me, partner);
    // 토키와 대화하지 않고 바로 요청 → A. 받은 사람이 요청한 사람의 토키와 이야기해도 A로 남는다
    await db.query('SELECT request_real_chat($1, $2)', [room.id, me]);
    await say(room.id, partner, '요청한 사람의 토키에게 하는 말');
    await personaOfSays(room.id, me, '토키의 대답');
    await say(room.id, partner, '한마디 더');
    const { rows } = await db.query('SELECT * FROM match_message_counts WHERE match_id = $1', [room.id]);
    expect(rows[0]).toMatchObject({ group: 'A', mode: 'persona', persona_message_count: '0', persona_turns: 0, partner_persona_turns: 2 });
  });

  it('사용자나 대화방을 지우면 설문 응답도 같이 지워진다', async () => {
    const me = await newUser('설문수달');
    const room = await newRoom(me, HONG);
    await answer(me, room.id, 'pre', { q1: 1, q2: 5 });
    await db.query('DELETE FROM users WHERE id = $1', [me]);
    const { rows } = await db.query('SELECT count(*)::int AS n FROM survey_responses');
    expect(rows[0].n).toBe(0);
  });
});

describe('탈퇴 (delete_account)', () => {
  it("'삭제됨' 표시만 하고, 상대와 나눈 대화·설문 응답·신고 기록은 남긴다", async () => {
    const me = await newUser('떠나는 수달');
    await db.query(`UPDATE users SET password_hash = 'x' WHERE id = $1`, [me]);
    const other = await newUser('남는 곰', 'bear');
    await newPersona(me, ['카페에서 책을 읽어요.'], ['배려를 소중히 여겨요.']);
    await db.query(`INSERT INTO onboarding_drafts (user_id, draft) VALUES ($1, '{}')`, [me]);
    await db.query('INSERT INTO swipes (swiper_id, target_id, liked) VALUES ($1, $2, true), ($2, $1, true)', [me, other]);
    await db.query(`INSERT INTO daily_swipes (user_id, day, count) VALUES ($1, '2026-12-01', 1)`, [me]);
    await db.query('INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2)', [me, YOUNGHEE]);

    // 내가 연 방(실제 대화 중)과 닫힌 방, 상대가 연 방
    const room = await newRoom(me, other);
    await say(room.id, me, '안녕하세요');
    await db.query('SELECT request_real_chat($1, $2)', [room.id, me]);
    await db.query('SELECT start_real_chat($1, $2)', [room.id, other]);
    await say(room.id, other, '반가워요', 'real');
    await db.query(
      `INSERT INTO survey_responses (user_id, match_id, phase, q1, q2) VALUES ($1, $2, 'pre', 2, 4)`,
      [me, (await newRoom(me, HONG)).id],
    );
    await db.query(`INSERT INTO reports (reporter_id, target_id, room_id, reason) VALUES ($1, $2, $3, 'abuse')`, [other, me, room.id]);

    const closed = await db.query('SELECT * FROM delete_account($1)', [me]);
    // 열려 있던 방 두 개를 본인이 닫은 것으로 닫고 돌려준다
    expect(closed.rows.map((r) => r.closed_by)).toEqual([me, me]);
    expect(closed.rows.every((r) => r.closed_at !== null)).toBe(true);

    const user = (await db.query('SELECT deleted_at, password_hash, session_version FROM users WHERE id = $1', [me])).rows[0];
    expect(user.deleted_at).not.toBeNull();
    expect(user.password_hash).toBeNull();
    expect(user.session_version).toBe(1);

    const count = async (sql) => (await db.query(sql, [me])).rows[0].n;
    // 본인 것은 지운다
    expect(await count('SELECT count(*)::int AS n FROM personas WHERE user_id = $1')).toBe(0);
    expect(await count('SELECT count(*)::int AS n FROM onboarding_drafts WHERE user_id = $1')).toBe(0);
    expect(await count('SELECT count(*)::int AS n FROM swipes WHERE swiper_id = $1 OR target_id = $1')).toBe(0);
    expect(await count('SELECT count(*)::int AS n FROM daily_swipes WHERE user_id = $1')).toBe(0);
    expect(await count('SELECT count(*)::int AS n FROM blocks WHERE blocker_id = $1')).toBe(0);
    // 상대와 나눈 기록은 남는다
    expect(await count('SELECT count(*)::int AS n FROM chat_rooms WHERE initiator_id = $1')).toBe(2);
    expect((await db.query(`SELECT body FROM messages WHERE room_id = $1 AND sender_type = 'user' ORDER BY id`, [room.id])).rows.map((r) => r.body)).toEqual([
      '안녕하세요',
      '반가워요',
    ]);
    expect(await count('SELECT count(*)::int AS n FROM survey_responses WHERE user_id = $1')).toBe(1);
    expect((await db.query('SELECT target_id, room_id FROM reports')).rows).toEqual([{ target_id: me, room_id: room.id }]);

    // 닉네임은 다시 쓸 수 있고, 두 번 불러도 아무 일도 없다
    await newUser('떠나는 수달');
    expect((await db.query('SELECT * FROM delete_account($1)', [me])).rows).toEqual([]);
  });

  it('탈퇴한 사람이 연 매칭도 설문 순번에 그대로 남는다', async () => {
    const me = await newUser('세는 수달');
    const gone = await newUser('떠나는 곰', 'bear');
    const first = await newRoom(me, gone);
    const second = await newRoom(me, HONG);
    await db.query('SELECT * FROM delete_account($1)', [gone]);
    expect((await db.query('SELECT survey_match_index($1) AS i', [first.id])).rows[0].i).toBe(0);
    expect((await db.query('SELECT survey_match_index($1) AS i', [second.id])).rows[0].i).toBe(1);
  });

  it('가상 프로필은 지우지 않는다', async () => {
    expect((await db.query('SELECT * FROM delete_account($1)', [HONG])).rows).toEqual([]);
    expect((await db.query('SELECT deleted_at FROM users WHERE id = $1', [HONG])).rows[0].deleted_at).toBeNull();
  });
});

describe('만 나이 (024)', () => {
  it('성인 나이(19~99)만 저장되고, 비워 두면 NULL이다', async () => {
    const id = await newUser('나이 확인');
    expect((await db.query('SELECT age FROM users WHERE id = $1', [id])).rows[0].age).toBeNull();
    await db.query('UPDATE users SET age = 25 WHERE id = $1', [id]);
    expect((await db.query('SELECT age FROM users WHERE id = $1', [id])).rows[0].age).toBe(25);
    await expect(db.query('UPDATE users SET age = 18 WHERE id = $1', [id])).rejects.toThrow(/users_age_adult/);
    await expect(db.query('UPDATE users SET age = 100 WHERE id = $1', [id])).rejects.toThrow(/users_age_adult/);
  });
});
