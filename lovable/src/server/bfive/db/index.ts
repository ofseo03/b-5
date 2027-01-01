/**
 * 서버 코드가 쓰는 DB 클라이언트 (Lovable Cloud의 supabaseAdmin 자리).
 *
 * 실제로는 db/query.ts의 PgClient가 자체 PostgreSQL(DATABASE_URL)에 SQL을 보낸다.
 * 타입은 기존 테이블 타입(src/integrations/supabase/types.ts, 우리 스키마와 같은 컬럼)을 그대로 빌려
 * 서버 코드의 행 타입 검사를 유지한다. @supabase/supabase-js는 타입으로만 쓰고 실행 코드에는 들어가지 않는다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { PgClient } from "./query";

export type Db = SupabaseClient<Database>;

let client: Db | undefined;

export function getPgDb(): Db {
  if (!client) client = new PgClient() as unknown as Db;
  return client;
}
