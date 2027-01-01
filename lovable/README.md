# 똑똑(B-Five) Lovable 버전

Lovable 프로젝트에서 꺼낸 코드입니다. 앱 화면, 서버 처리 코드, 테스트, 공개 이미지가 들어 있습니다.

**데이터베이스는 Lovable Cloud 대신 이 저장소의 `database/` (PostgreSQL)를 씁니다.** 회원·토키 카드·대화방·메시지·설문·신고가 모두 그 DB에 저장되고, 서비스 규칙(토키 대화 8회, 공개 규칙, 1:1, 설문 조건)은 `database/`의 제약·트리거가 함께 지킵니다.

## 실행

1. PostgreSQL 16을 준비하고 `database/`의 마이그레이션과 테스트용 가상 프로필 시드를 적용합니다.

```sh
cd ../database && npm install
```

```sh
DATABASE_URL=postgres://사용자:비밀번호@localhost:5432/bfive npm run seed
```

2. `.env.example`을 복사해 `.env`를 만들고 `DATABASE_URL`, `SESSION_SECRET` 등을 채웁니다. `.env`는 GitHub에 올리지 마세요.

3. 개발 서버를 띄웁니다 (Node.js와 Bun 필요).

```sh
bun install --frozen-lockfile
```

```sh
bun run dev
```

접속 주소는 터미널에 표시된 주소를 사용하세요.

### 테스트와 배포용 빌드

```sh
bun run test --maxWorkers=2
```

DB 쿼리 계층까지 실제 DB로 확인하려면 테스트 전용 DB 주소를 줍니다 (운영 DB를 쓰지 마세요).

```sh
TEST_DATABASE_URL=postgres://bfive:bfive@localhost:5432/bfive_test bun run test --maxWorkers=2
```

빌드는 Node 서버(`.output/server/index.mjs`)로 나옵니다. 운영에서는 `SESSION_SECRET`이 없으면 시작하지 않습니다.

```sh
bun run build
```

```sh
DATABASE_URL=... SESSION_SECRET=... bun run start
```

## 자체 DB로 바꾼 구조

| 예전 (Lovable Cloud) | 지금 |
| --- | --- |
| `supabaseAdmin` (Supabase REST) | `src/server/bfive/db/` — 같은 호출 모양(`db.from().select().eq()…`, `db.rpc()`)을 SQL로 바꿔 `DATABASE_URL`의 PostgreSQL에 바로 보낸다. 값은 모두 바인딩 매개변수, 테이블·컬럼 이름은 DB 카탈로그에 있는 것만 받는다 |
| Supabase Realtime 채널 | PostgreSQL `NOTIFY bfive_ring` → 서버의 SSE `GET /api/bfive/events?topic=…` (`src/server/bfive/realtimeHub.ts`) → 브라우저 `EventSource`. 신호에는 방·메시지 id만 있고 내용은 공개 규칙이 걸린 서버 함수로 다시 읽는다 |
| Supabase 로그인 토큰 미들웨어 | 제거. 똑똑은 원래 자체 세션 토큰(`SESSION_SECRET` 서명)을 쓴다 |
| Cloudflare Workers 빌드 | Node 서버 빌드 (`vite.config.ts`의 `nitro.preset = "node-server"`) |
| `drizzle/` 마이그레이션 | 기록으로만 남긴다. 적용할 스키마는 `database/migrations/`가 기준이다 (가입 나이 `users.age`는 `024_user_age.sql`로 옮김) |

`src/integrations/supabase/types.ts`는 테이블 타입으로만 남아 있습니다 (우리 스키마와 같은 컬럼). `@supabase/supabase-js`도 타입 검사에만 쓰고 실행 코드에는 들어가지 않습니다.

## 남은 Lovable 의존

- AI 호출(토키 카드 문장, 토키 답장, 상태 메시지 추천)은 아직 `@lovable.dev/ai-gateway`를 씁니다. Lovable 밖에서는 인증이 없어 실패하고, 코드에 있는 기본 문장으로 대신합니다. 앱은 동작하지만 답장이 단순합니다.
- 둥근 글꼴 파일은 Lovable 자산 주소(`/__l5e/...`)를 가리켜 Lovable 밖에서는 기본 글꼴로 보입니다.
- 기존 Lovable Cloud의 회원·대화 데이터는 옮겨지지 않습니다. 필요하면 Lovable에서 **More → Database → Manage → Settings → Export data**로 내보낸 뒤 따로 옮겨야 합니다.

## 주요 폴더

- `src/bfive/`: 똑똑 앱 화면과 클라이언트 처리
- `src/server/bfive/`: 토키, 채팅, 계정, 설문 등 서버 처리
- `src/server/bfive/db/`: 자체 PostgreSQL 연결과 쿼리 계층
- `src/routes/`: 웹 페이지
- `src/test/`: 테스트
- `public/`: 공개 이미지와 정적 파일
- `drizzle/`: Lovable 시절 스키마 이력 (참고용)
