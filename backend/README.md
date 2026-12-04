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
| `NODE_ENV` | `production`이면 아래 위험한 기본값을 허용하지 않고, 설정이 모자라면 서버를 띄우지 않는다 (`src/config.ts`) | 없음 |
| `SESSION_SECRET` | 익명 세션 토큰 서명 키. 운영에서는 필수, 32자 이상 | 실행마다 무작위 |
| `ANTHROPIC_API_KEY` | 있으면 Claude API로 페르소나가 답함, 없으면 규칙 기반 목업 | 없음 |
| `PERSONA_MODEL` | 페르소나 응답 모델 | `claude-opus-5-5` |
| `CARD_WRITER` | `mock`이면 가입 질문 카드를 LLM 없이 규칙으로 작성 (개발용). 그 외에는 Claude가 작성하며, `ANTHROPIC_API_KEY`가 없으면 가입 질문 답변 시 503 | Claude |
| `CARD_MODEL` | 카드 작성 모델 (Claude 작성기일 때) | `claude-opus-5-5` |
| `DAILY_SWIPE_LIMIT` | 하루에 넘길 수 있는 프로필 수 (Yes·No 모두, 한국 시간 자정에 다시 채워짐). `0`이면 제한 없음 | `10` |
| `MOCK_REPLY_DELAY_MS` | 가상 프로필 상대의 데모 응답 지연 | `1200` |
| `CORS_ORIGIN` | 허용할 프론트엔드 주소. 쉼표로 여러 개. 운영에서는 필수이고 `*`는 안 됨 | `*` (개발) |
| `MOCK_PROFILES` | `on`/`off` — 가상 프로필(홍길동 등)을 추천·스와이프에 보여 줄지 | 개발 `on`, 운영 `off` |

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
  persona/     페르소나 응답 엔진(engine.ts)과 카드 작성기(cardWriter.ts): Claude API / 규칙 기반 목업
  service.ts   서비스 규칙 (모의 대화 5회, 역할 안내, 개인정보 차단, 같은 방 전환)
  app.ts       REST API
  realtime.ts  WebSocket 이벤트 전달
```

## API

인증은 `POST /api/users`(가입) 또는 `POST /api/auth/login`(로그인)이 돌려주는 토큰을 `Authorization: Bearer <token>`으로 보냅니다. 오류는 `{ "error": { "code", "message", "details"? } }` 형식입니다.

| 메서드 · 경로 | 설명 |
| --- | --- |
| `GET /api/health` | `{ ok: true }` |
| `GET /api/meta` | `animals`, `questions`(자유 서술 6개), `maxFollowUps`, `maxPersonaTurns`, `safetyTips`, `roleNotice`, `reportReasons` |
| `POST /api/users` | `{ nickname, animal, password }` → 201 `{ user, token }`. 닉네임 2~10자·고유(로그인 ID), 개인정보로 보이면 422 `personal_info`. 비밀번호는 숫자 6~64자 (`invalid_password`), 중복 닉네임은 409 `nickname_taken` |
| `POST /api/auth/login` | `{ nickname, password }` → `{ user, token }`. 틀리면 401 `invalid_credentials`. 같은 닉네임으로 15분 안에 5번 틀리면 429 `too_many_attempts` (`details.retryAfterSeconds`) |
| `PUT /api/me/persona` | 카드 직접 고치기 `{ hobbies[], personality[], tone, values[], ideal, intro }` → `{ persona }`. 취미 5개·성격 1~3개·가치관 3개까지, 한 줄 소개 60자. 개인정보 422 `personal_info`, 단정 표현·개수·길이 422 `invalid_card` (`details: { field, reason }`) |
| `PUT /api/me/password` | `{ currentPassword, newPassword }` → `{ token }` (지금 기기용 새 토큰, 다른 기기는 로그아웃 — 이후 401 `session_expired`). 지금 비밀번호가 틀리면 403 `wrong_password`(로그아웃되지 않게 401 대신), 정책 위반 422 `invalid_password`, 같은 비밀번호 422 `same_password` |
| `GET /api/me` | `{ user, persona }`. 페르소나 카드: `{ hobbies[], personality[], tone, values[], ideal }` (온보딩 전이면 `null`) |
| `DELETE /api/me` | 내 데이터 모두 삭제 |
| `GET /api/me/onboarding` | 진행 상태. `{ draft: null, nextQuestion }` (시작 전) 또는 `{ draft: { card, answered, followUpsUsed }, nextQuestion \| followUp }` |
| `POST /api/me/onboarding/answer` | `{ answer: { questionId, text } }` → `{ step: 'question', nextQuestion }` / `{ step: 'followUp', followUp: { questionId, text } }` / `{ step: 'done', persona }`. 질문 순서대로 하나씩, 꼬리 질문은 `<질문id>_more`로 최대 2개. 개인정보가 있으면 카드 작성 전에 422 `personal_info`. 카드 작성 실패는 503 `card_writer_failed` |
| `GET /api/recommendations` | 키워드 일치도 순 `{ items: [{ profile, score, scoreNote, common, different }], daily: { limit, used, remaining } \| null }`. 하루 제한이 있으면 남은 수만큼만 |
| `POST /api/swipes` | `{ targetId, liked }`. Yes면 페르소나 대화방 `{ room }` 생성. 오늘 한도를 다 쓰면 429 `daily_limit` |
| `DELETE /api/swipes/passed` | 넘긴(No) 프로필 다시 보기 |
| `GET /api/rooms` | 내 대화방 목록 (상대는 실제 대화가 시작된 방만 보임) |
| `GET /api/rooms/:id` | `{ room, messages }` — 공개 규칙을 적용한 메시지 |
| `GET /api/rooms/:id/icebreakers` | 첫 마디 추천 `{ items: string[] }` (최대 3개). 겹치는 취미 → 상대 취미 → 가치관 → 일반 질문 순 |
| `POST /api/rooms/:id/messages` | `{ text, confirmPersonalInfo? }` → 201 `{ room, messages }` (새로 생긴 메시지들). 페르소나에게 개인정보 422 `personal_info`, 실제 대화에서 확인 없이 연락처 409 `personal_info_confirm`, 모의 대화 5회 초과 409 `persona_turn_limit` |
| `POST /api/rooms/:id/switch` | '대화하기' = 실제 대화 **요청** (initiator만) → `{ room, messages, safetyTips }`. `room.realRequestedAt`이 채워지고, 상대 목록에 요청이 나타난다. 가상 프로필은 바로 수락해 `mode: 'real'` |
| `POST /api/rooms/:id/accept` | 요청을 받은 사람(partner)이 수락 → 같은 방에서 실제 대화 시작 `{ room, messages, safetyTips }`. 요청이 없으면 409 `real_not_requested` |
| `POST /api/rooms/:id/decline` | partner가 거절 → 204, 방이 닫힌다 (요청한 쪽에는 나간 방과 같게 410) |
| `POST /api/rooms/:id/leave` | 방 나가기 |
| `POST /api/blocks` | `{ targetId }` → 204. 열린 방을 닫고, 서로 추천에 나오지 않으며 새 방을 열 수 없다. 상대에게 알리지 않는다 |
| `GET /api/blocks` | 내가 차단한 사람 `{ items: [{ profile, blockedAt }] }` (최근 순) |
| `DELETE /api/blocks/:targetId` | 차단 풀기 → 204. 다시 추천에 나올 수 있다 (상대도 나를 차단했다면 그대로). 닫힌 대화방은 다시 열리지 않는다 |
| `POST /api/reports` | `{ targetId, roomId?, reason, detail? }` → `{ blocked: true }`. 사유는 `/api/meta`의 `reportReasons`. 신고하면 차단도 된다 |
| `WS /ws?token=` | 서버 → 클라이언트 이벤트: `message`, `room` |

메시지 형식: `{ id, roomId, sender: 'me'|'partner'|'persona'|'system', text, phase: 'persona'|'real', kind?, ownerOnly, createdAt }` (보는 사람 기준).

### 서비스 규칙
- **페르소나 모의 대화:** 관심(Yes)을 보낸 사람만, 최대 5회. 5회째에는 본인 전용 안내를 붙입니다.
- **역할 제한:** "잘될 확률" 같은 평가·상담성 질문에는 LLM을 부르지 않고, 본인에게만 보이는 역할 안내와 고정 답변을 보냅니다. 위기 신호에는 상담 기관 안내를 붙입니다.
- **개인정보:** 페르소나에게 보내는 메시지와 가입 답변에 연락처 등이 있으면 거절합니다. 실제 대화에서는 확인(`confirmPersonalInfo`)을 거쳐야 보낼 수 있습니다.
- **실제 대화 요청:** '대화하기'는 요청을 보내고, 상대가 수락해야 같은 방에서 실제 대화가 시작됩니다. 요청을 받은 상대에게는 방이 목록에 보이지만, 수락 전에는 메시지가 보이지 않습니다.
- **공개 규칙:** 실제 대화 요청 전에는 상대에게 방의 존재도, 메시지도 보이지 않습니다. 전환 후에는 같은 방의 페르소나 대화까지 보입니다. 본인 전용 안내는 계속 비공개입니다. REST 응답과 WebSocket 모두 같은 규칙(`domain/visibility.ts`)을 따릅니다.
- **1:1 전용:** 초대·그룹·위치·공유 API는 없습니다.

### 페르소나 카드 작성
가입 질문 답변 하나마다 카드 작성기가 해당 섹션을 채우거나 꼬리 질문을 정합니다. 기본은 Claude(`CARD_MODEL`, 기본 `claude-opus-5-5`)이며, 키가 없으면 답변 시 503을 돌려줍니다(대체 없음). `CARD_WRITER=mock`이면 규칙으로 작성합니다(개발용). 취미·성격·가치관은 목록으로 합치고, 말투·하루는 문장 하나로 둡니다.

### 일치도 계산 (참고용)
- **점수 (정렬용):** 카드 문장의 틀("답변에서 … 경향이 보여요" 등)을 지운 뒤, 글자 n-gram TF-IDF 코사인 유사도를 0~100으로 냅니다. 공백을 지운 텍스트의 글자 1~6gram과 단어 경계 안의 글자 2~6gram, 두 가지로 벡터화해 평균합니다. 조사·어미가 달라도("사랑을"·"사랑이") 겹치는 글자 조각으로 비슷함을 잡고, 형태소 분석기는 쓰지 않습니다.
- **IDF:** 추천할 때마다 서비스에 있는 모든 카드(가상 프로필 + 가입한 사람)로 `ln(N / df)`를 계산합니다. 모든 카드에 나오는 글자 조각은 0이 됩니다. 새 사람이 가입하면 다음 추천부터 반영됩니다.
- **공통점·차이점:** 취미·가치관 라벨끼리 비교합니다. "운동·산책"처럼 묶인 라벨은 나눠서 비교합니다.

### 명사 추출 (목업 카드 작성기용)
`CARD_WRITER=mock`일 때 답변에서 취미·가치관 라벨을 뽑는 데 씁니다(`src/domain/nouns.ts`, 서버 전용). 점수에는 쓰지 않습니다.
- 명사 사전(`src/domain/nounDictionary.ts`, 약 3만 7천 개)에 있는 단어는 조사가 붙어도 통째로 남깁니다: 고양이가 → 고양이, 민주주의를 → 민주주의.
- 사전에 없는 단어는 조사 규칙으로만 뗍니다. 받침 규칙('이·을·과'는 받침 뒤, '가·를·와'는 받침 없는 글자 뒤)과 조사 겹침 금지('이가'처럼 겹쳐 떼지 않음)를 씁니다.
- 사전은 [open-korean-text](https://github.com/open-korean-text/open-korean-text) 2.1.0의 명사 목록(Apache License 2.0, Copyright 2014 Twitter, Inc.)으로 `python3 scripts/build-noun-dictionary.py`가 만듭니다. 직접 고치지 말고 스크립트를 다시 돌리세요.

### Claude API 페르소나
`ANTHROPIC_API_KEY`가 있으면 `claude-opus-5-5`가 `low` effort로 짧게 답합니다. 시스템 프롬프트에 페르소나 카드와 역할 제한(상담·평가 금지, 카드에 없는 사실을 지어내지 않기, 개인정보·위치·외부 링크 금지, 단정 표현 금지)을 담습니다. 응답 거절에는 서버 측 fallback(`fallbacks: "default"`)을 켜 두었습니다. 그래도 거절되거나 호출이 실패하면 목업 응답으로 대신합니다.

### 데모 한계
가상 프로필(홍길동 등)과의 "실제 대화"는 데모 응답으로 시뮬레이션합니다. 실제 사용자끼리는 WebSocket으로 실시간 전달됩니다.
