/**
 * 자체 PostgreSQL 쿼리 빌더(src/server/bfive/db/query.ts) 통합 테스트.
 * 서버 코드가 쓰는 호출 모양(select·필터·or 문자열·끼워 읽기·쓰기·rpc)이 우리 DB에서 PostgREST와 같은 결과를 내는지 본다.
 *
 * 실행: database/ 마이그레이션·시드를 적용한 테스트 전용 DB를 TEST_DATABASE_URL로 준다. 없으면 건너뛴다.
 *   TEST_DATABASE_URL=postgres://bfive:bfive@localhost:5432/bfive_test bun run test
 * 테스트가 만든 행은 닉네임 접두사 "쿼리테스트"로 구분해 끝나면 지운다. 가짜 데이터만 쓴다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env["TEST_DATABASE_URL"];
const PREFIX = "쿼리테스트";

describe.skipIf(!url)("자체 PostgreSQL 쿼리 빌더", () => {
  // 테스트 중에만 DATABASE_URL을 테스트 DB로 돌린다
  let db: import("@/server/bfive/db/query").PgClient;
  let closeSql: () => Promise<void>;
  let me = "";
  let other = "";

  beforeAll(async () => {
    process.env["DATABASE_URL"] = url;
    const q = await import("@/server/bfive/db/query");
    const pg = await import("@/server/bfive/db/pg");
    db = new q.PgClient();
    closeSql = pg.closeSql;
    const sql = pg.getSql();
    await sql`DELETE FROM users WHERE nickname LIKE ${PREFIX + "%"}`;
  });

  afterAll(async () => {
    if (!db) return;
    const { getSql } = await import("@/server/bfive/db/pg");
    const sql = getSql();
    // 테스트 사용자가 연 방·메시지부터 지운다 (방은 사용자 삭제 시 CASCADE)
    await sql`DELETE FROM users WHERE nickname LIKE ${PREFIX + "%"}`;
    await closeSql();
  });

  it("insert + select().single(): 기본값이 채워진 행을 객체로 돌려준다", async () => {
    const { data, error } = await db
      .from("users")
      .insert({ nickname: `${PREFIX}1`, photo: "/profiles/M01.webp", gender: "male", age: 25, password_hash: "x", is_mock: false })
      .select("id, nickname, gender, age, session_version, created_at")
      .single();
    expect(error).toBeNull();
    const row = data as { id: string; nickname: string; age: number; session_version: number; created_at: string };
    expect(row.nickname).toBe(`${PREFIX}1`);
    expect(row.age).toBe(25);
    expect(row.session_version).toBe(0);
    // 시간은 PostgREST처럼 ISO 문자열
    expect(row.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    me = row.id;
    const second = await db
      .from("users")
      .insert({ nickname: `${PREFIX}2`, photo: "/profiles/F01.webp", gender: "female", age: 27, password_hash: "x" })
      .select("id")
      .single();
    other = (second.data as { id: string }).id;
  });

  it("유니크 위반은 던지지 않고 error.code 23505로 돌려준다", async () => {
    const { data, error } = await db.from("users").insert({ nickname: `${PREFIX}1`, photo: "/profiles/M02.webp", gender: "male" });
    expect(data).toBeNull();
    expect(error?.code).toBe("23505");
  });

  it("eq·is·in·neq 필터, boolean 값, maybeSingle", async () => {
    const found = await db.from("users").select("id, nickname").eq("id", me).eq("is_mock", false).is("deleted_at", null).maybeSingle();
    expect((found.data as { nickname: string }).nickname).toBe(`${PREFIX}1`);
    const none = await db.from("users").select("id").eq("nickname", `${PREFIX}없음`).maybeSingle();
    expect(none).toMatchObject({ data: null, error: null });
    const list = await db.from("users").select("id").in("id", [me, other]).neq("id", other);
    expect(list.data).toEqual([{ id: me }]);
    const empty = await db.from("users").select("id").in("id", []);
    expect(empty.data).toEqual([]);
  });

  it("single()은 0행이면 PGRST116 오류", async () => {
    const { data, error } = await db.from("users").select("id").eq("nickname", `${PREFIX}없음`).single();
    expect(data).toBeNull();
    expect(error?.code).toBe("PGRST116");
  });

  it("count exact + head: 개수만", async () => {
    const { data, count, error } = await db.from("users").select("id", { count: "exact", head: true }).in("id", [me, other]);
    expect(error).toBeNull();
    expect(data).toBeNull();
    expect(count).toBe(2);
  });

  it("upsert(onConflict) → 같은 키면 갱신, update·delete + 필터", async () => {
    await db.from("swipes").upsert({ swiper_id: me, target_id: other, liked: false }, { onConflict: "swiper_id,target_id" });
    await db.from("swipes").upsert({ swiper_id: me, target_id: other, liked: true }, { onConflict: "swiper_id,target_id" });
    const s = await db.from("swipes").select("liked").eq("swiper_id", me).eq("target_id", other).single();
    expect(s.data).toEqual({ liked: true });

    const u = await db.from("users").update({ age: 30 }).eq("id", me).is("age", 25 as unknown as null).select("age");
    // is()는 null·true·false만 받는다 → 잘못된 값은 오류
    expect(u.error?.code).toBe("PGRST100");
    const u2 = await db.from("users").update({ age: 30 }).eq("id", me).select("age").single();
    expect(u2.data).toEqual({ age: 30 });

    const d = await db.from("swipes").delete().eq("swiper_id", me);
    expect(d.error).toBeNull();
    const after = await db.from("swipes").select("liked", { count: "exact", head: true }).eq("swiper_id", me);
    expect(after.count).toBe(0);
  });

  it("or() 문자열: and 묶음과 is.null, not 필터", async () => {
    const room = await db.from("chat_rooms").insert({ initiator_id: me, partner_id: other, mode: "persona" }).select("*").single();
    expect(room.error).toBeNull();
    const id = (room.data as { id: string }).id;
    const byPair = await db
      .from("chat_rooms")
      .select("id")
      .or(`and(initiator_id.eq.${other},partner_id.eq.${me}),and(initiator_id.eq.${me},partner_id.eq.${other})`)
      .is("closed_at", null);
    expect(byPair.data).toEqual([{ id }]);
    const mine = await db.from("chat_rooms").select("id").or(`initiator_id.eq.${me},partner_id.eq.${me}`);
    expect(mine.data).toEqual([{ id }]);
    const requested = await db.from("chat_rooms").select("id").eq("id", id).not("real_requested_at", "is", null);
    expect(requested.data).toEqual([]);
    const ordered = await db.from("chat_rooms").select("id, created_at").eq("id", id).order("created_at", { ascending: false }).limit(1);
    expect((ordered.data as unknown[]).length).toBe(1);
  });

  it("관리자 커서처럼 시간 문자열(점·콜론 포함)이 든 or() 조건", async () => {
    const rows = await db.from("users").select("id, created_at").eq("id", me).single();
    const createdAt = (rows.data as { created_at: string }).created_at;
    const next = await db
      .from("users")
      .select("id")
      .in("id", [me, other])
      .or(`created_at.lt.${createdAt},and(created_at.eq.${createdAt},id.lte.${me})`);
    expect((next.data as { id: string }[]).map((r) => r.id)).toContain(me);
  });

  it("끼워 읽기: survey_responses → chat_rooms (외래 키 이름 지정)", async () => {
    const res = await db
      .from("survey_responses")
      .select("*, chat_rooms!survey_responses_match_id_fkey(initiator_id, partner_id, study_group, partner_study_group)")
      .limit(1);
    expect(res.error).toBeNull();
    expect(Array.isArray(res.data)).toBe(true);
  });

  it("rpc: 숫자를 돌려주는 함수와 행 목록을 돌려주는 함수", async () => {
    const room = await db.from("chat_rooms").select("id").eq("initiator_id", me).single();
    const idx = await db.rpc("survey_match_index", { p_match_id: (room.data as { id: string }).id });
    expect(idx.error).toBeNull();
    expect(typeof idx.data).toBe("number");
    const closed = await db.rpc("delete_account", { p_user_id: me });
    expect(closed.error).toBeNull();
    expect((closed.data as { closed_by: string }[])[0]?.closed_by).toBe(me);
  });

  it("없는 컬럼·테이블은 오류로 돌려준다 (SQL에 그대로 붙이지 않는다)", async () => {
    const col = await db.from("users").select("id; DROP TABLE users");
    expect(col.error?.code).toBe("PGRST100");
    const bad = await db.from("users").select("nope");
    expect(bad.error?.code).toBe("42703");
    const table = await db.from("no_such_table").select("*");
    expect(table.error?.code).toBe("42P01");
  });
});
