/**
 * 자체 PostgreSQL 연결 (Lovable Cloud 대신 저장소의 database/ 스키마를 쓰는 DB).
 *
 * - 접속 주소는 DATABASE_URL 환경 변수로만 받는다. 코드에 주소·비밀번호를 적지 않는다.
 * - 서버 프로세스마다 연결 풀 하나를 만들어 같이 쓴다 (요청마다 새로 연결하지 않는다).
 * - 이 파일은 서버 전용이다. 화면 코드(src/bfive)에서 가져오지 않는다.
 */
import postgres from "postgres";

type Sql = ReturnType<typeof postgres>;

let sql: Sql | undefined;

/** 연결 풀을 돌려준다. 처음 부를 때 만든다 */
export function getSql(): Sql {
  if (sql) return sql;
  const url = process.env["DATABASE_URL"];
  if (!url) {
    const message = "DATABASE_URL 환경 변수가 없어요. database/ 의 마이그레이션을 적용한 PostgreSQL 주소를 .env에 넣어 주세요.";
    console.error(`[db] ${message}`);
    throw new Error(message);
  }
  sql = postgres(url, {
    max: Number(process.env["DATABASE_POOL_MAX"] ?? 10),
    // NOTICE(예: IF NOT EXISTS 안내)는 로그에 남기지 않는다
    onnotice: () => {},
    // 결과는 SQL의 json_agg/to_json으로 만들어 받는다 (아래 query.ts). 날짜 등은 문자열 그대로 둔다
    types: {},
  });
  closeOnShutdown();
  return sql;
}

let shutdownHooked = false;

/**
 * 서버가 종료 신호(SIGTERM·SIGINT)를 받으면 연결 풀을 닫는다.
 * 실시간 알림용 LISTEN 연결은 계속 열려 있어서, 닫지 않으면 서버가 HTTP를 닫은 뒤에도 프로세스가 끝나지 않는다
 * (배포 도구의 재시작이 멈춘다). 서버 자체의 종료 처리(nitro)는 그대로 두고 DB만 정리한다.
 */
function closeOnShutdown() {
  if (shutdownHooked || typeof process === "undefined" || typeof process.once !== "function") return;
  shutdownHooked = true;
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      void closeSql().catch(() => {});
    });
  }
}

/** 테스트·종료용: 연결 풀을 닫는다 */
export async function closeSql(): Promise<void> {
  const s = sql;
  sql = undefined;
  if (s) await s.end({ timeout: 5 });
}
