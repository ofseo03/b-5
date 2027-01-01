/**
 * Supabase(PostgREST) 쿼리 빌더와 같은 모양으로 자체 PostgreSQL을 읽고 쓰는 작은 클라이언트.
 *
 * 왜 이렇게 만들었나:
 * - 서버 코드(src/server/bfive/*)는 `db.from("users").select(...).eq(...).maybeSingle()` 꼴로 50곳 넘게 DB를 읽는다.
 *   이 호출을 모두 SQL로 다시 쓰면 규칙(공개 규칙·설문·1:1 등)을 옮기다 실수할 수 있어서,
 *   호출 모양은 그대로 두고 그 밑에서 SQL을 만들어 우리 DB(database/ 스키마)에 바로 보낸다.
 * - 결과는 PostgREST와 같은 모양으로 돌려준다: `{ data, error, count }`, 오류는 던지지 않고 error에 담는다.
 *   JSON 직렬화도 PostgreSQL의 json_agg/to_json으로 해서 시간은 ISO 문자열, 배열은 배열, 숫자는 숫자로 나온다.
 *
 * 지원하는 것 (코드에서 쓰는 것만):
 * - select(컬럼 목록 | "*", { count: "exact", head }) / 다른 테이블 끼워 읽기 `테이블!외래키이름(컬럼)`
 * - insert / upsert({ onConflict, ignoreDuplicates }) / update / delete, 뒤에 .select() 가 오면 바뀐 행을 돌려준다
 * - 필터: eq, neq, gt, gte, lt, lte, like, ilike, is, in, not, or(PostgREST 문자열 문법), match
 * - order, limit, range, single, maybeSingle, rpc(함수 이름, 인자)
 *
 * 안전:
 * - 값은 모두 바인딩 매개변수($1, $2 …)로 보낸다. 문자열을 SQL에 직접 붙이지 않는다.
 * - 테이블·컬럼 이름은 실제 DB 카탈로그에 있는 것만 받는다 (없으면 오류). 이름은 항상 큰따옴표로 감싼다.
 */
import { getSql } from "./pg";

// ─────────────────────────────── 결과·오류 모양 ───────────────────────────────

export interface DbError {
  message: string;
  /** PostgreSQL SQLSTATE (예: 23505 = 유니크 위반). 빌더 자체 오류는 PGRST로 시작한다 */
  code: string;
  details: string | null;
  hint: string | null;
}

export interface DbResult<T = unknown> {
  data: T | null;
  error: DbError | null;
  count: number | null;
  status: number;
  statusText: string;
}

function toDbError(err: unknown): DbError {
  const e = err as { message?: string; code?: string; detail?: string; hint?: string };
  return {
    message: e?.message ?? String(err),
    code: e?.code ?? "PGRST000",
    details: e?.detail ?? null,
    hint: e?.hint ?? null,
  };
}

function builderError(code: string, message: string): DbError {
  return { message, code, details: null, hint: null };
}

// ─────────────────────────────── 카탈로그 (테이블·컬럼·함수) ───────────────────────────────

/** 테이블(또는 뷰) 이름 → (컬럼 이름 → 타입). 스키마는 실행 중에 바뀌지 않으므로 한 번 읽어 둔다 */
const columnCache = new Map<string, Promise<Map<string, string>>>();

async function columnsOf(table: string): Promise<Map<string, string>> {
  let cached = columnCache.get(table);
  if (!cached) {
    cached = (async () => {
      const rows = await getSql().unsafe<{ name: string; type: string }[]>(
        `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type
           FROM pg_attribute a
          WHERE a.attrelid = to_regclass('public.' || quote_ident($1))
            AND a.attnum > 0 AND NOT a.attisdropped`,
        [table],
      );
      if (!rows.length) throw Object.assign(new Error(`알 수 없는 테이블: ${table}`), { code: "42P01" });
      return new Map(rows.map((r) => [r.name, r.type]));
    })();
    columnCache.set(table, cached);
    // 실패한 조회는 다음에 다시 시도하게 지운다
    cached.catch(() => columnCache.delete(table));
  }
  return cached;
}

async function columnType(table: string, column: string): Promise<string> {
  const type = (await columnsOf(table)).get(column);
  if (!type) throw Object.assign(new Error(`알 수 없는 컬럼: ${table}.${column}`), { code: "42703" });
  return type;
}

/** 외래 키 이름 → 어느 테이블의 어느 컬럼이 어느 테이블의 어느 컬럼을 가리키는지 */
interface ForeignKey {
  fromTable: string;
  fromColumns: string[];
  toTable: string;
  toColumns: string[];
}

const fkCache = new Map<string, Promise<ForeignKey[]>>();

/** 두 테이블 사이의 외래 키 목록 (방향 무관). 이름(hint)이 있으면 그것만 */
async function foreignKeysBetween(a: string, b: string, hint?: string): Promise<ForeignKey[]> {
  const key = `${a}|${b}|${hint ?? ""}`;
  let cached = fkCache.get(key);
  if (!cached) {
    cached = (async () => {
      const rows = await getSql().unsafe<
        { from_table: string; to_table: string; from_cols: string[]; to_cols: string[] }[]
      >(
        `SELECT c.conrelid::regclass::text AS from_table,
                c.confrelid::regclass::text AS to_table,
                ARRAY(SELECT a.attname FROM unnest(c.conkey) WITH ORDINALITY k(n, i)
                        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n ORDER BY k.i) AS from_cols,
                ARRAY(SELECT a.attname FROM unnest(c.confkey) WITH ORDINALITY k(n, i)
                        JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.n ORDER BY k.i) AS to_cols
           FROM pg_constraint c
          WHERE c.contype = 'f'
            AND ((c.conrelid = to_regclass('public.' || quote_ident($1)) AND c.confrelid = to_regclass('public.' || quote_ident($2)))
              OR (c.conrelid = to_regclass('public.' || quote_ident($2)) AND c.confrelid = to_regclass('public.' || quote_ident($1))))
            AND ($3::text IS NULL OR c.conname = $3::text)`,
        [a, b, hint ?? null],
      );
      return rows.map((r) => ({
        fromTable: stripSchema(r.from_table),
        toTable: stripSchema(r.to_table),
        fromColumns: r.from_cols,
        toColumns: r.to_cols,
      }));
    })();
    fkCache.set(key, cached);
    cached.catch(() => fkCache.delete(key));
  }
  return cached;
}

function stripSchema(name: string): string {
  const n = name.startsWith("public.") ? name.slice("public.".length) : name;
  return n.replace(/^"(.*)"$/, "$1");
}

/** 함수 인자 이름 → 타입, 반환 모양 */
interface FunctionInfo {
  args: Map<string, string>;
  /** SETOF 또는 TABLE을 돌려주면 true (결과는 배열) */
  returnsSet: boolean;
  /** 행(복합 타입)을 돌려주면 true (결과는 객체) */
  returnsRow: boolean;
}

const fnCache = new Map<string, Promise<FunctionInfo>>();

async function functionInfo(name: string): Promise<FunctionInfo> {
  let cached = fnCache.get(name);
  if (!cached) {
    cached = (async () => {
      const rows = await getSql().unsafe<
        { arg_names: string[] | null; arg_types: string[]; retset: boolean; typtype: string }[]
      >(
        `SELECT p.proargnames AS arg_names,
                ARRAY(SELECT format_type(t, NULL) FROM unnest(p.proargtypes::oid[]) t) AS arg_types,
                p.proretset AS retset, rt.typtype::text AS typtype
           FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_type rt ON rt.oid = p.prorettype
          WHERE n.nspname = 'public' AND p.proname = $1
          LIMIT 1`,
        [name],
      );
      const row = rows[0];
      if (!row) throw Object.assign(new Error(`알 수 없는 함수: ${name}`), { code: "42883" });
      const args = new Map<string, string>();
      row.arg_types.forEach((type, i) => {
        const argName = row.arg_names?.[i];
        if (argName) args.set(argName, type);
      });
      return { args, returnsSet: row.retset, returnsRow: row.typtype === "c" };
    })();
    fnCache.set(name, cached);
    cached.catch(() => fnCache.delete(name));
  }
  return cached;
}

// ─────────────────────────────── SQL 조립 도구 ───────────────────────────────

/** 식별자(테이블·컬럼 이름)를 큰따옴표로 감싼다 */
function ident(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/**
 * 값 하나를 매개변수로 넣고 "$n::text::타입" 조각을 돌려준다.
 * 값은 항상 text로 보내고 PostgreSQL이 타입으로 바꾼다. postgres.js는 서버가 알려 준 매개변수 타입에 맞춰
 * 값을 다시 직렬화하므로(json이면 한 번 더 JSON으로, boolean이면 참·거짓 판정), text로 고정해 그 변환을 막는다.
 */
class Params {
  readonly values: (string | null)[] = [];
  add(value: unknown, type?: string): string {
    this.values.push(serialize(value));
    const ref = `$${this.values.length}::text`;
    return type && type !== "text" ? `${ref}::${type}` : ref;
  }
}

function serialize(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return String(value);
  if (value instanceof Date) return value.toISOString();
  return JSON.stringify(value);
}

/** JS 배열 → PostgreSQL 배열 문자열 ({"a","b",NULL}). 각 원소는 큰따옴표로 감싸고 \ 와 " 를 이스케이프한다 */
function pgArrayLiteral(list: unknown[]): string {
  return `{${list
    .map((v) => {
      const s = serialize(v);
      return s === null ? "NULL" : `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
    })
    .join(",")}}`;
}

/** 맨 바깥 쉼표로 나눈다 (괄호·큰따옴표 안의 쉼표는 나누지 않는다) */
function splitTopLevel(input: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let current = "";
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (ch === '"' && input[i - 1] !== "\\") quoted = !quoted;
    if (!quoted) {
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (ch === "," && depth === 0) {
        out.push(current);
        current = "";
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) out.push(current);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** PostgREST 값 표기에서 큰따옴표를 벗긴다 */
function unquote(value: string): string {
  return value.length >= 2 && value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1).replace(/\\"/g, '"') : value;
}

type Condition = (table: string, alias: string, params: Params) => Promise<string>;

const COMPARE: Record<string, string> = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=", like: "LIKE", ilike: "ILIKE" };

/** 컬럼 연산자 값 하나를 SQL 조건으로 (eq·is·in 등). value는 JS 값 또는 PostgREST 문자열 */
function compare(column: string, op: string, value: unknown, fromString: boolean): Condition {
  return async (table, alias, params) => {
    const col = `${alias}.${ident(column)}`;
    if (op === "is") {
      const v = value === null ? "null" : String(value).toLowerCase();
      if (v === "null") return `${col} IS NULL`;
      if (v === "true") return `${col} IS TRUE`;
      if (v === "false") return `${col} IS FALSE`;
      if (v === "unknown") return `${col} IS UNKNOWN`;
      throw Object.assign(new Error(`is 필터 값이 올바르지 않아요: ${v}`), { code: "PGRST100" });
    }
    const type = await columnType(table, column);
    if (op === "in") {
      let list: unknown[];
      if (Array.isArray(value)) list = value;
      else {
        const raw = String(value).trim();
        list = splitTopLevel(raw.replace(/^\(/, "").replace(/\)$/, "")).map(unquote);
      }
      if (!list.length) return "FALSE";
      return `${col} = ANY(${params.add(pgArrayLiteral(list), "text[]")}::${type}[])`;
    }
    const sqlOp = COMPARE[op];
    if (!sqlOp) throw Object.assign(new Error(`지원하지 않는 필터: ${op}`), { code: "PGRST100" });
    const v = fromString ? unquote(String(value)) : value;
    if (op === "like" || op === "ilike") return `${col}::text ${sqlOp} ${params.add(String(v).replace(/\*/g, "%"), "text")}`;
    return `${col} ${sqlOp} ${params.add(v, type)}`;
  };
}

/** or()/and() 안의 PostgREST 문자열 조건을 해석한다. 예: and(a.eq.1,b.lt.2),c.is.null */
function parseLogic(expr: string, joiner: "AND" | "OR"): Condition {
  const parts = splitTopLevel(expr).map(parseItem);
  return async (table, alias, params) => {
    const sqls: string[] = [];
    for (const p of parts) sqls.push(await p(table, alias, params));
    return sqls.length ? `(${sqls.join(` ${joiner} `)})` : "TRUE";
  };
}

function parseItem(item: string): Condition {
  const group = /^(not\.)?(and|or)\((.*)\)$/s.exec(item);
  if (group) {
    const inner = parseLogic(group[3]!, group[2] === "and" ? "AND" : "OR");
    return group[1] ? async (t, a, p) => `NOT ${await inner(t, a, p)}` : inner;
  }
  // 컬럼.연산자.값 (값 안의 점은 그대로 둔다: 시간 문자열 등)
  const firstDot = item.indexOf(".");
  if (firstDot < 0) throw Object.assign(new Error(`조건을 읽을 수 없어요: ${item}`), { code: "PGRST100" });
  const column = item.slice(0, firstDot);
  let rest = item.slice(firstDot + 1);
  let negate = false;
  if (rest.startsWith("not.")) {
    negate = true;
    rest = rest.slice(4);
  }
  const secondDot = rest.indexOf(".");
  if (secondDot < 0) throw Object.assign(new Error(`조건을 읽을 수 없어요: ${item}`), { code: "PGRST100" });
  const op = rest.slice(0, secondDot);
  const value = rest.slice(secondDot + 1);
  const cond = compare(column, op, value, true);
  return negate ? async (t, a, p) => `NOT (${await cond(t, a, p)})` : cond;
}

// ─────────────────────────────── select 목록 ───────────────────────────────

interface SelectStar {
  kind: "star";
}
interface SelectColumn {
  kind: "column";
  name: string;
}
interface SelectEmbed {
  kind: "embed";
  table: string;
  hint?: string;
  columns: SelectItem[];
}
type SelectItem = SelectStar | SelectColumn | SelectEmbed;

function parseSelect(input: string): SelectItem[] {
  return splitTopLevel(input.replace(/\s+/g, " ")).map((raw): SelectItem => {
    const s = raw.trim();
    if (s === "*") return { kind: "star" };
    const embed = /^([a-z_][a-z0-9_]*)(?:!([a-z_][a-z0-9_]*))?\((.*)\)$/is.exec(s);
    if (embed) {
      return { kind: "embed", table: embed[1]!, ...(embed[2] ? { hint: embed[2] } : {}), columns: parseSelect(embed[3]!) };
    }
    if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw Object.assign(new Error(`select 항목을 읽을 수 없어요: ${s}`), { code: "PGRST100" });
    return { kind: "column", name: s };
  });
}

let aliasSeq = 0;

/** select 목록을 SQL 컬럼 목록으로. alias는 바깥 테이블의 별칭 */
async function selectSql(table: string, alias: string, items: SelectItem[]): Promise<string> {
  const out: string[] = [];
  for (const item of items) {
    if (item.kind === "star") out.push(`${alias}.*`);
    else if (item.kind === "column") {
      await columnType(table, item.name);
      out.push(`${alias}.${ident(item.name)}`);
    } else {
      const fks = await foreignKeysBetween(table, item.table, item.hint);
      const fk = fks[0];
      if (!fk || fks.length > 1) {
        throw Object.assign(new Error(`${table}와 ${item.table} 사이의 관계를 하나로 정할 수 없어요`), { code: "PGRST200" });
      }
      const sub = `e${++aliasSeq}`;
      const inner = await selectSql(item.table, sub, item.columns);
      if (fk.fromTable === table) {
        // 바깥 행이 외래 키를 가진 쪽: 가리키는 행 하나를 객체로
        const on = fk.fromColumns.map((c, i) => `${sub}.${ident(fk.toColumns[i]!)} = ${alias}.${ident(c)}`).join(" AND ");
        out.push(`(SELECT to_json(x) FROM (SELECT ${inner} FROM ${ident(item.table)} ${sub} WHERE ${on} LIMIT 1) x) AS ${ident(item.table)}`);
      } else {
        // 끼워 읽는 쪽이 외래 키를 가진 쪽: 여러 행을 배열로
        const on = fk.fromColumns.map((c, i) => `${sub}.${ident(c)} = ${alias}.${ident(fk.toColumns[i]!)}`).join(" AND ");
        out.push(`(SELECT coalesce(json_agg(x), '[]'::json) FROM (SELECT ${inner} FROM ${ident(item.table)} ${sub} WHERE ${on}) x) AS ${ident(item.table)}`);
      }
    }
  }
  return out.join(", ");
}

// ─────────────────────────────── 쿼리 빌더 ───────────────────────────────

type Action =
  | { kind: "select" }
  | { kind: "insert"; rows: Record<string, unknown>[] }
  | { kind: "upsert"; rows: Record<string, unknown>[]; onConflict?: string; ignoreDuplicates?: boolean }
  | { kind: "update"; values: Record<string, unknown> }
  | { kind: "delete" };

interface Order {
  column: string;
  ascending: boolean;
  nullsFirst?: boolean;
}

export class QueryBuilder<T = unknown> implements PromiseLike<DbResult<T>> {
  private action: Action = { kind: "select" };
  /** select()에 받은 문자열. 실행할 때 해석해 잘못된 항목도 throw 대신 error로 돌려준다 */
  private selectRaw: string | null = null;
  private countMode: "exact" | null = null;
  private head = false;
  private conditions: Condition[] = [];
  private orders: Order[] = [];
  private limitCount: number | null = null;
  private offsetCount: number | null = null;
  private singleMode: "single" | "maybe" | null = null;

  constructor(private readonly table: string) {}

  // ── 동작 ──
  select(columns = "*", options?: { count?: "exact" | "planned" | "estimated"; head?: boolean }): this {
    this.selectRaw = columns;
    if (options?.count) this.countMode = "exact";
    if (options?.head) this.head = true;
    return this;
  }

  insert(rows: Record<string, unknown> | Record<string, unknown>[]): this {
    this.action = { kind: "insert", rows: Array.isArray(rows) ? rows : [rows] };
    return this;
  }

  upsert(
    rows: Record<string, unknown> | Record<string, unknown>[],
    options?: { onConflict?: string; ignoreDuplicates?: boolean },
  ): this {
    this.action = {
      kind: "upsert",
      rows: Array.isArray(rows) ? rows : [rows],
      ...(options?.onConflict ? { onConflict: options.onConflict } : {}),
      ...(options?.ignoreDuplicates ? { ignoreDuplicates: true } : {}),
    };
    return this;
  }

  update(values: Record<string, unknown>): this {
    this.action = { kind: "update", values };
    return this;
  }

  delete(): this {
    this.action = { kind: "delete" };
    return this;
  }

  // ── 필터 ──
  eq(column: string, value: unknown): this {
    this.conditions.push(compare(column, "eq", value, false));
    return this;
  }
  neq(column: string, value: unknown): this {
    this.conditions.push(compare(column, "neq", value, false));
    return this;
  }
  gt(column: string, value: unknown): this {
    this.conditions.push(compare(column, "gt", value, false));
    return this;
  }
  gte(column: string, value: unknown): this {
    this.conditions.push(compare(column, "gte", value, false));
    return this;
  }
  lt(column: string, value: unknown): this {
    this.conditions.push(compare(column, "lt", value, false));
    return this;
  }
  lte(column: string, value: unknown): this {
    this.conditions.push(compare(column, "lte", value, false));
    return this;
  }
  like(column: string, pattern: string): this {
    this.conditions.push(compare(column, "like", pattern, false));
    return this;
  }
  ilike(column: string, pattern: string): this {
    this.conditions.push(compare(column, "ilike", pattern, false));
    return this;
  }
  is(column: string, value: null | boolean): this {
    this.conditions.push(compare(column, "is", value, false));
    return this;
  }
  in(column: string, values: readonly unknown[]): this {
    this.conditions.push(compare(column, "in", [...values], false));
    return this;
  }
  /** not("real_requested_at", "is", null) → NOT (real_requested_at IS NULL) */
  not(column: string, op: string, value: unknown): this {
    const cond = compare(column, op, value, typeof value === "string" && op === "in");
    this.conditions.push(async (t, a, p) => `NOT (${await cond(t, a, p)})`);
    return this;
  }
  /** PostgREST 문자열 문법: "a.eq.1,and(b.eq.2,c.is.null)" */
  or(filters: string): this {
    this.conditions.push(parseLogic(filters, "OR"));
    return this;
  }
  match(query: Record<string, unknown>): this {
    for (const [k, v] of Object.entries(query)) this.eq(k, v);
    return this;
  }
  filter(column: string, op: string, value: unknown): this {
    this.conditions.push(compare(column, op, value, true));
    return this;
  }

  // ── 정렬·개수 ──
  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): this {
    this.orders.push({
      column,
      ascending: options?.ascending ?? true,
      ...(options?.nullsFirst !== undefined ? { nullsFirst: options.nullsFirst } : {}),
    });
    return this;
  }
  limit(count: number): this {
    this.limitCount = count;
    return this;
  }
  range(from: number, to: number): this {
    this.offsetCount = from;
    this.limitCount = to - from + 1;
    return this;
  }
  single(): this {
    this.singleMode = "single";
    return this;
  }
  maybeSingle(): this {
    this.singleMode = "maybe";
    return this;
  }

  then<R1 = DbResult<T>, R2 = never>(
    onfulfilled?: ((value: DbResult<T>) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  // ── 실행 ──
  private async whereSql(alias: string, params: Params): Promise<string> {
    const parts: string[] = [];
    for (const c of this.conditions) parts.push(await c(this.table, alias, params));
    return parts.length ? ` WHERE ${parts.join(" AND ")}` : "";
  }

  private async orderSql(alias: string): Promise<string> {
    if (!this.orders.length) return "";
    const parts: string[] = [];
    for (const o of this.orders) {
      await columnType(this.table, o.column);
      let s = `${alias}.${ident(o.column)} ${o.ascending ? "ASC" : "DESC"}`;
      if (o.nullsFirst !== undefined) s += o.nullsFirst ? " NULLS FIRST" : " NULLS LAST";
      parts.push(s);
    }
    return ` ORDER BY ${parts.join(", ")}`;
  }

  private limitSql(): string {
    let s = "";
    if (this.limitCount !== null) s += ` LIMIT ${Math.max(0, Math.floor(this.limitCount))}`;
    if (this.offsetCount !== null) s += ` OFFSET ${Math.max(0, Math.floor(this.offsetCount))}`;
    return s;
  }

  /** 쓰기에서 쓸 컬럼 목록: 행들에 실제로 값이 있는 키 (undefined는 빼서 DB 기본값을 쓰게 한다) */
  private async writeColumns(rows: Record<string, unknown>[]): Promise<string[]> {
    const keys = new Set<string>();
    for (const r of rows) for (const [k, v] of Object.entries(r)) if (v !== undefined) keys.add(k);
    for (const k of keys) await columnType(this.table, k);
    return [...keys];
  }

  private async build(): Promise<{ text: string; params: Params; wantsRows: boolean }> {
    const params = new Params();
    const t = ident(this.table);
    const a = this.action;
    const items: SelectItem[] = this.selectRaw !== null ? parseSelect(this.selectRaw) : [{ kind: "star" }];
    // 쓰기 결과(w)를 select 목록 모양으로 JSON 배열로 만든다
    const wrap = (source: string, alias: string, cols: string) =>
      `SELECT coalesce(json_agg(r), '[]'::json) AS data, NULL::int AS count FROM (SELECT ${cols} FROM ${source} ${alias}) r`;

    if (a.kind === "select") {
      const where = await this.whereSql("t", params);
      const countSql = this.countMode ? `(SELECT count(*) FROM ${t} t${where})` : "NULL";
      if (this.head) return { text: `SELECT NULL::json AS data, ${countSql}::int AS count`, params, wantsRows: false };
      const cols = await selectSql(this.table, "t", items);
      const order = await this.orderSql("t");
      const text =
        `SELECT (SELECT coalesce(json_agg(r), '[]'::json) FROM (SELECT ${cols} FROM ${t} t${where}${order}${this.limitSql()}) r) AS data, ` +
        `${countSql}::int AS count`;
      return { text, params, wantsRows: true };
    }

    const wantsRows = this.selectRaw !== null;
    const returning = wantsRows ? await selectSql(this.table, "t", items) : "";

    if (a.kind === "insert" || a.kind === "upsert") {
      if (!a.rows.length) return { text: `SELECT '[]'::json AS data, NULL::int AS count`, params, wantsRows };
      const cols = await this.writeColumns(a.rows);
      const colList = cols.map(ident).join(", ");
      const json = params.add(a.rows, "json");
      let conflict = "";
      if (a.kind === "upsert") {
        const target = (a.onConflict ?? "").split(",").map((s) => s.trim()).filter(Boolean);
        if (!target.length) {
          // onConflict가 없으면 기본 키로 (PostgREST와 같다)
          const pk = await getSql().unsafe<{ name: string }[]>(
            `SELECT a.attname AS name FROM pg_index i
               JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
              WHERE i.indrelid = to_regclass('public.' || quote_ident($1)) AND i.indisprimary`,
            [this.table],
          );
          target.push(...pk.map((r) => r.name));
        }
        for (const c of target) await columnType(this.table, c);
        const updates = cols.filter((c) => !target.includes(c));
        conflict =
          a.ignoreDuplicates || !updates.length
            ? ` ON CONFLICT (${target.map(ident).join(", ")}) DO NOTHING`
            : ` ON CONFLICT (${target.map(ident).join(", ")}) DO UPDATE SET ${updates.map((c) => `${ident(c)} = EXCLUDED.${ident(c)}`).join(", ")}`;
      }
      const insert = `INSERT INTO ${t} AS t (${colList}) SELECT ${colList} FROM json_populate_recordset(NULL::${t}, ${json})${conflict} RETURNING t.*`;
      const text = wantsRows
        ? `WITH w AS (${insert}) ${wrap("w", "t", returning)}`
        : `WITH w AS (${insert}) SELECT NULL::json AS data, NULL::int AS count`;
      return { text, params, wantsRows };
    }

    if (a.kind === "update") {
      const cols = await this.writeColumns([a.values]);
      if (!cols.length) throw Object.assign(new Error("바꿀 값이 없어요"), { code: "PGRST100" });
      const json = params.add(a.values, "json");
      const sets = cols.map((c) => `${ident(c)} = (SELECT v.${ident(c)} FROM json_populate_record(NULL::${t}, ${json}) v)`).join(", ");
      const where = await this.whereSql("t", params);
      const update = `UPDATE ${t} AS t SET ${sets}${where} RETURNING t.*`;
      const text = wantsRows
        ? `WITH w AS (${update}) ${wrap("w", "t", returning)}`
        : `WITH w AS (${update}) SELECT NULL::json AS data, NULL::int AS count`;
      return { text, params, wantsRows };
    }

    // delete
    const where = await this.whereSql("t", params);
    const del = `DELETE FROM ${t} AS t${where} RETURNING t.*`;
    const text = wantsRows
      ? `WITH w AS (${del}) ${wrap("w", "t", returning)}`
      : `WITH w AS (${del}) SELECT NULL::json AS data, NULL::int AS count`;
    return { text, params, wantsRows };
  }

  private async execute(): Promise<DbResult<T>> {
    try {
      const { text, params, wantsRows } = await this.build();
      const rows = await getSql().unsafe<{ data: unknown; count: number | null }[]>(text, params.values);
      const row = rows[0];
      const count = row?.count ?? null;
      let data: unknown = wantsRows ? (row?.data ?? []) : null;
      if (this.singleMode && wantsRows) {
        const list = data as unknown[];
        if (list.length > 1 || (list.length === 0 && this.singleMode === "single")) {
          return {
            data: null,
            error: builderError("PGRST116", `JSON object requested, multiple (or no) rows returned (${list.length})`),
            count,
            status: 406,
            statusText: "Not Acceptable",
          };
        }
        data = list[0] ?? null;
      }
      return { data: data as T, error: null, count, status: 200, statusText: "OK" };
    } catch (err) {
      return { data: null, error: toDbError(err), count: null, status: 400, statusText: "Bad Request" };
    }
  }
}

/** rpc 호출 결과를 기다릴 수 있게 감싼 것 */
class RpcCall<T = unknown> implements PromiseLike<DbResult<T>> {
  constructor(
    private readonly name: string,
    private readonly args: Record<string, unknown>,
  ) {}

  then<R1 = DbResult<T>, R2 = never>(
    onfulfilled?: ((value: DbResult<T>) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  private async execute(): Promise<DbResult<T>> {
    try {
      const info = await functionInfo(this.name);
      const params = new Params();
      const argSql: string[] = [];
      for (const [k, v] of Object.entries(this.args)) {
        const type = info.args.get(k);
        if (!type) throw Object.assign(new Error(`${this.name}에 없는 인자: ${k}`), { code: "42883" });
        argSql.push(`${ident(k)} := ${params.add(v, type)}`);
      }
      const call = `${ident(this.name)}(${argSql.join(", ")})`;
      let data: unknown;
      if (info.returnsSet || info.returnsRow) {
        const rows = await getSql().unsafe<{ data: unknown[] }[]>(
          `SELECT coalesce(json_agg(r), '[]'::json) AS data FROM ${call} r`,
          params.values,
        );
        const list = rows[0]?.data ?? [];
        data = info.returnsSet ? list : (list[0] ?? null);
      } else {
        const rows = await getSql().unsafe<{ data: unknown }[]>(`SELECT to_json(${call}) AS data`, params.values);
        data = rows[0]?.data ?? null;
      }
      return { data: data as T, error: null, count: null, status: 200, statusText: "OK" };
    } catch (err) {
      return { data: null, error: toDbError(err), count: null, status: 400, statusText: "Bad Request" };
    }
  }
}

/** Supabase 클라이언트의 DB 부분(from·rpc)과 같은 모양 */
export class PgClient {
  from(table: string): QueryBuilder {
    return new QueryBuilder(table);
  }
  rpc(name: string, args: Record<string, unknown> = {}): RpcCall {
    return new RpcCall(name, args);
  }
}
