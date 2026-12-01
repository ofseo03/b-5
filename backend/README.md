# B-Five 백엔드 (API 서버)

익명 사용자, 페르소나 생성, 키워드 추천, 1:1 채팅(페르소나 모의 대화 → 같은 방에서 실제 대화)을 제공하는 API 서버입니다. Node.js 22 + TypeScript + Express 5 + WebSocket(`ws`)으로 만들었습니다.

## 실행

```bash
npm install
```

```bash
npm run dev
```

기본 주소는 `http://localhost:8787`입니다.

API 키 없이 로컬에서 가입 질문까지 해 보려면 목업 카드 작성기를 켜세요 (PowerShell).

```powershell
$env:CARD_WRITER = "mock"; npm run dev
```

| 환경 변수 | 설명 | 기본값 |
| --- | --- | --- |
| `PORT` | 포트 | `8787` |
| `DATABASE_URL` | PostgreSQL 연결 문자열. 없으면 메모리 저장소(가상 프로필 포함)로 동작 | 없음 |
| `SESSION_SECRET` | 익명 세션 토큰 서명 키. 운영에서는 필수 | 실행마다 무작위 |
| `ANTHROPIC_API_KEY` | 있으면 Claude API로 페르소나가 답함, 없으면 규칙 기반 목업 | 없음 |
| `PERSONA_MODEL` | 페르소나 응답 모델 | `claude-opus-5-5` |
| `CARD_WRITER` | `mock`이면 가입 질문 카드를 LLM 없이 규칙으로 작성 (개발용). 그 외에는 Claude가 작성하며, `ANTHROPIC_API_KEY`가 없으면 가입 질문 답변 시 503 | Claude |
| `MOCK_REPLY_DELAY_MS` | 가상 프로필 상대의 데모 응답 지연 | `1200` |
| `CORS_ORIGIN` | 허용할 프론트엔드 주소 | `*` |

PostgreSQL을 쓸 때는 `database/`(데이터베이스 브랜치)의 마이그레이션과 시드를 먼저 적용하세요.

## 테스트

```bash
npm test
```

PostgreSQL에서도 같은 시나리오를 돌리려면 마이그레이션·시드를 적용한 **테스트 전용** DB를 지정하세요. 테스트는 그 DB의 가상 프로필이 아닌 사용자와 방을 지웁니다.

```bash
TEST_DATABASE_URL=postgres://bfive:bfive@localhost:5432/bfive_api npm test
```

## 구조

```
src/
  domain/      프론트엔드와 같은 규칙: 질문, 페르소나 생성, 키워드 일치도, 안전 규칙, 공개 규칙(visibility.ts)
  store/       Store 인터페이스, MemoryStore(개발·테스트), PgStore(PostgreSQL)
  persona/     페르소나 응답 엔진: Claude API / 규칙 기반 목업
  service.ts   서비스 규칙 (모의 대화 5회, 역할 안내, 개인정보 차단, 같은 방 전환)
  app.ts       REST API
  realtime.ts  WebSocket 이벤트 전달
```

## API

인증은 `POST /api/users`가 돌려주는 익명 토큰을 `Authorization: Bearer <token>`으로 보냅니다. 오류는 `{ "error": { "code", "message", "details"? } }` 형식입니다.

| 메서드 · 경로 | 설명 |
| --- | --- |
| `GET /api/meta` | 동물 캐릭터, 가입 질문, 꼬리 질문·모의 대화 제한, 안전 수칙, 역할 안내 문구 |
| `POST /api/users` | `{ nickname, animal }` → `{ user, token }`. 닉네임 2~10자, 개인정보로 보이면 422 |
| `GET /api/me` | 내 프로필과 페르소나 카드 |
| `DELETE /api/me` | 내 데이터 모두 삭제 |
| `PUT /api/me/persona` | `{ answers: [{ questionId, choiceIds, text }] }` → `{ persona }`. 꼬리 질문은 `<질문id>_more`, 최대 2개 |
| `GET /api/recommendations` | 키워드 일치도 순 `{ items: [{ profile, score, scoreNote, common, different }] }` |
| `POST /api/swipes` | `{ targetId, liked }`. Yes면 페르소나 대화방 `{ room }` 생성 |
| `DELETE /api/swipes/passed` | 넘긴(No) 프로필 다시 보기 |
| `GET /api/rooms` | 내 대화방 목록 (상대는 실제 대화가 시작된 방만 보임) |
| `GET /api/rooms/:id` | `{ room, messages }` — 공개 규칙을 적용한 메시지 |
| `POST /api/rooms/:id/messages` | `{ text, confirmPersonalInfo? }` → 새로 생긴 메시지들 |
| `POST /api/rooms/:id/switch` | 같은 방에서 실제 대화로 전환 → `{ room, messages, safetyTips }` |
| `POST /api/rooms/:id/leave` | 방 나가기 |
| `POST /api/blocks` | `{ targetId }` → 204. 열린 방을 닫고, 서로 추천에 나오지 않으며 새 방을 열 수 없다. 상대에게 알리지 않는다 |
| `POST /api/reports` | `{ targetId, roomId?, reason, detail? }` → `{ blocked: true }`. 사유는 `/api/meta`의 `reportReasons`. 신고하면 차단도 된다 |
| `WS /ws?token=` | 서버 → 클라이언트 이벤트: `message`, `room` |

메시지 형식: `{ id, roomId, sender: 'me'|'partner'|'persona'|'system', text, phase: 'persona'|'real', kind?, ownerOnly, createdAt }` (보는 사람 기준).

### 서비스 규칙
- **페르소나 모의 대화:** 관심(Yes)을 보낸 사람만, 최대 5회. 5회째에는 본인 전용 안내를 붙입니다.
- **역할 제한:** "잘될 확률" 같은 평가·상담성 질문에는 LLM을 부르지 않고, 본인에게만 보이는 역할 안내와 고정 답변을 보냅니다. 위기 신호에는 상담 기관 안내를 붙입니다.
- **개인정보:** 페르소나에게 보내는 메시지와 가입 답변에 연락처 등이 있으면 거절합니다. 실제 대화에서는 확인(`confirmPersonalInfo`)을 거쳐야 보낼 수 있습니다.
- **공개 규칙:** 실제 대화 전에는 상대에게 방의 존재도, 메시지도 보이지 않습니다. 전환 후에는 같은 방의 페르소나 대화까지 보입니다. 본인 전용 안내는 계속 비공개입니다. REST 응답과 WebSocket 모두 같은 규칙(`domain/visibility.ts`)을 따릅니다.
- **1:1 전용:** 초대·그룹·위치·공유 API는 없습니다.

### Claude API 페르소나
`ANTHROPIC_API_KEY`가 있으면 `claude-opus-5-5`가 `low` effort로 짧게 답합니다. 시스템 프롬프트에 페르소나 카드와 역할 제한(상담·평가 금지, 카드에 없는 사실을 지어내지 않기, 개인정보·위치·외부 링크 금지, 단정 표현 금지)을 담습니다. 응답 거절에는 서버 측 fallback(`fallbacks: "default"`)을 켜 두었습니다. 그래도 거절되거나 호출이 실패하면 목업 응답으로 대신합니다.

### 데모 한계
가상 프로필(홍길동 등)과의 "실제 대화"는 데모 응답으로 시뮬레이션합니다. 실제 사용자끼리는 WebSocket으로 실시간 전달됩니다.
