# 똑똑 백엔드 (API 서버)

익명 사용자, 토키 생성, 키워드 추천, 1:1 채팅(토키 모의 대화 → 같은 방에서 실제 대화)을 제공하는 API 서버입니다. Node.js 22 + TypeScript + Express 5 + WebSocket(`ws`)으로 만들었습니다.

## 실행

```bash
npm install
```

```bash
npm run dev
```

기본 주소는 `http://localhost:8787`입니다.

| 환경 변수 | 설명 | 기본값 |
| --- | --- | --- |
| `PORT` | 포트 | `8787` |
| `DATABASE_URL` | PostgreSQL 연결 문자열. 없으면 메모리 저장소로 동작 (가상 프로필은 `database/seeds/mock_profiles.json`에서 읽는다) | 없음 |
| `SESSION_SECRET` | 익명 세션 토큰 서명 키. `NODE_ENV=production`이면 필수 | 실행마다 무작위 |
| `ANTHROPIC_API_KEY` | 있으면 Claude API로 토키가 답함, 없으면 규칙 기반 목업 | 없음 |
| `PERSONA_MODEL` | 토키 응답 모델 | `claude-sonnet-5-5` |
| `CARD_MODEL` | 가입 질문 카드 작성 모델. `ANTHROPIC_API_KEY`가 없으면 가입 질문 답변 시 503 | `claude-sonnet-5-5` |
| `DAILY_SWIPE_LIMIT` | 하루에 넘길 수 있는 프로필 수 (Yes·No 모두, 한국 시간 자정에 다시 채워짐). `0`이면 제한 없음 | `10` |
| `MOCK_REPLY_DELAY_MS` | 가상 프로필 상대의 데모 응답 지연 | `1200` |
| `CORS_ORIGIN` | 허용할 프론트엔드 주소. 쉼표로 여러 개 | `*` |
| `OPENAI_API_KEY` | 있으면 채팅 메시지·토키 첫마디·상태 메시지를 OpenAI Moderation API로 확인해 위험·욕설 표현에 플래그를 남긴다. 없으면 확인하지 않는다 | 없음 |
| `MODERATION_MODEL` | Moderation 모델 | `omni-moderation-latest` |
| `TRUST_PROXY` | 서버 앞에 둔 프록시(로드 밸런서 등) 수. 1 이상이면 `X-Forwarded-For`에서 접속한 곳(IP)을 읽는다. 프록시 뒤에서 이 값을 넣지 않으면 모든 접속이 같은 곳으로 보여 로그인 실패 횟수가 한데 묶인다 | `0` |
| `ADMIN_PASSWORD` | 관리자 모드 비밀번호 (4자 이상). 설문 결과 API `GET /api/admin/survey/summary`를 `X-Admin-Password` 헤더로 열 때 쓴다. 없거나 4자보다 짧으면 관리자 API가 열리지 않는다 (404) | 없음 |

PostgreSQL을 쓸 때는 `database/`(데이터베이스 브랜치)의 마이그레이션과 시드를 먼저 적용하세요. 가상 프로필(홍길동 등)은 서버 코드가 아니라 DB에 있습니다 (`npm run seed`).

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
  domain/      프론트엔드와 같은 규칙: 질문, 토키 생성, 키워드 일치도, 안전 규칙, 공개 규칙(visibility.ts)
  store/       Store 인터페이스, MemoryStore(개발·테스트), PgStore(PostgreSQL)
  persona/     토키 응답 엔진(engine.ts: Claude API / 규칙 기반 목업)과 카드 작성기(cardWriter.ts: Claude API)
  service.ts   서비스 규칙 (모의 대화 8회, 토키 첫마디, 실제 대화 요청·수락, 같은 방 전환)
  moderation.ts  위험·욕설 표현 확인 (OpenAI Moderation API, 플래그만 남김)
  app.ts       REST API
  realtime.ts  WebSocket 이벤트 전달
```

## API

인증은 `POST /api/users`(가입) 또는 `POST /api/auth/login`(로그인)이 돌려주는 토큰을 `Authorization: Bearer <token>`으로 보냅니다. 오류는 `{ "error": { "code", "message", "details"? } }` 형식입니다.

| 메서드 · 경로 | 설명 |
| --- | --- |
| `GET /api/health` | `{ ok: true }` |
| `GET /api/meta` | `animals`(사진이 없는 이전 가입자용), `photoCount`(성별마다 고를 수 있는 사진 수, 30), `questions`(자유 서술 6개), `maxPersonaTurns`, `maxOpenerLength`, `safetyTips`, `reportReasons` |
| `POST /api/users` | `{ nickname, photo, password, gender }` → 201 `{ user, token }`. 닉네임 2~10자·고유(로그인 ID). `gender`는 `male`/`female`(없거나 다른 값이면 422 `invalid_gender`)이고, 추천은 반대 성별만 보여 준다. `photo`는 고른 성별의 사람 캐릭터 사진 경로(남성 `/profiles/M01.webp`~`M30`, 여성 `F01`~`F30`, 아니면 422 `invalid_photo`). 동물 캐릭터는 받지 않고 `user.animal`은 `null`이다. 비밀번호는 숫자 6~64자 (`invalid_password`), 중복 닉네임은 409 `nickname_taken` |
| `POST /api/auth/login` | `{ nickname, password }` → `{ user, token }`. 틀리면 401 `invalid_credentials`. 같은 닉네임·같은 접속한 곳(IP)에서 15분 안에 5번 틀리면 429 `too_many_attempts` (`details.retryAfterSeconds`). 실패는 닉네임과 접속한 곳을 함께 보고 세고(다른 곳에서의 실패가 내 로그인에 영향을 주지 않게), 닉네임 하나의 전체 실패는 50번에서 막는다. 횟수는 서버 메모리에만 있어 서버를 다시 켜면 지워진다. 탈퇴한 계정은 401 |
| `PUT /api/me/password` | `{ currentPassword, newPassword }` → `{ token }` (지금 기기용 새 토큰, 다른 기기는 로그아웃 — 이후 401 `session_expired`). 지금 비밀번호가 틀리면 403 `wrong_password`(로그아웃되지 않게 401 대신), 정책 위반 422 `invalid_password`, 같은 비밀번호 422 `same_password` |
| `GET /api/me` | `{ user, hasPersona, hasOpener }`. 토키 카드 내용은 본인에게 돌려주지 않고, 만들었는지만 알린다 |
| `GET /api/me/intro` | 내 상태 메시지 `{ intro, saved }`. 저장된 글이 없으면 카드의 취미 문장을 주고 `saved: false`. 카드가 없으면 409 `persona_required` |
| `POST /api/me/intro/suggestions` | AI 추천 후보 `{ suggestions }`(최대 3개, 저장하지 않음). 키가 없거나 실패하면 503 `intro_suggest_unavailable` |
| `PUT /api/me/intro` | `{ text }` → `{ intro }`. 한 줄로 정리해 저장(1~60자, "당신은 ○○형입니다" 같은 단정 표현 금지, 아니면 422 `invalid_intro`). 조정 검사 대상(`source: intro`) |
| `PUT /api/me/opener` | `{ text }` → `{ hasOpener: true }`. 내 토키가 상대에게 건넬 첫마디(1~80자, 아니면 422 `invalid_opener`). 카드가 없으면 409 `persona_required` |
| `DELETE /api/me` | 탈퇴 → 204. 계정에 '삭제됨' 표시를 하고 로그인을 막는다(남은 토큰은 401). 본인 것(토키 카드·가입 답변·구체화 대화·스와이프·내가 한 차단)만 지우고, 열려 있던 방은 본인이 나간 것으로 닫아 상대에게 `room` 이벤트로 알린다. 상대와 주고받은 대화·설문 응답·신고·조정 플래그는 남는다(닫힌 방은 API로 볼 수 없다). 닉네임은 다른 사람이 다시 쓸 수 있다 |
| `GET /api/me/onboarding` | 진행 상태. `{ draft: null, nextQuestion }` (시작 전) 또는 `{ draft: { answered, followUpsUsed }, nextQuestion \| followUp }` |
| `POST /api/me/onboarding/answer` | `{ answer: { questionId, text } }` → `{ step: 'question', nextQuestion }` / `{ step: 'followUp', followUp: { questionId, text } }` / `{ step: 'done' }` (완성된 카드는 응답에 담지 않는다). 질문 순서대로 하나씩, 꼬리 질문은 `<질문id>_more`로 질문마다 최대 1개 (전체 개수 제한 없음). 카드 작성 실패는 503 `card_writer_failed`. 이미 토키를 만든 계정은 409 `persona_exists` |
| `GET /api/me/refine` | 토키 구체화 대화 진행 상태 `{ turns, maxTurns: 5, question: { text } \| null }`. 카드가 없으면 409 `persona_required` |
| `POST /api/me/refine/question` | 다음 추가 질문 → 진행 상태. 질문은 카드 작성기(LLM)가 지금 카드를 보고 정한다. 답하지 않은 질문이 있으면 그 질문을 다시 준다. 5회를 모두 썼으면 409 `refine_limit` |
| `POST /api/me/refine/answer` | `{ text }` → 진행 상태. 답변에서 새로 드러난 내용만 카드에 덧붙인다(기존 내용은 그대로). 응답에 카드는 없다. 질문 없이 답하면 409 `refine_no_question` |
| `GET /api/recommendations` | 키워드 일치도 순 `{ items: [{ profile, score, scoreNote }], daily: { limit, used, remaining } \| null }`. 하루 제한이 있으면 남은 수만큼만. `profile.photo`는 사람 캐릭터 사진 경로(예: `/profiles/M01.webp`), 사진이 없는 이전 가입자는 `null`(동물 캐릭터를 보여 준다) |
| `POST /api/swipes` | `{ targetId, liked }`. Yes면 토키 대화방 `{ room }` 생성. 방에는 본인 전용 안내와, 상대의 AI 토키가 건네는 첫마디(상대가 써 둔 말, 없으면 기본 인사)가 먼저 들어간다. 오늘 한도를 다 쓰면 429 `daily_limit`. 한 사람의 스와이프는 들어온 순서대로 하나씩 처리한다. 이미 Yes를 누른 프로필에 다시 Yes를 보내면 열려 있는 그 방을 그대로 돌려주고(한도를 다시 쓰지 않음), 그 방이 닫혔으면 409 `already_swiped`. 탈퇴했거나 차단 관계인 프로필은 409 `not_available` |
| `DELETE /api/swipes/passed` | 넘긴(No) 프로필 다시 보기 |
| `GET /api/rooms` | 내 대화방 목록 (상대는 실제 대화를 요청받았거나 시작된 방만 보임). 방의 `partner.isMock`은 상대가 테스트용 가상 프로필인지 |
| `GET /api/rooms/:id` | `{ room, messages }` — 공개 규칙을 적용한 메시지. 토키 말(`sender: 'persona'`)에는 누구의 토키인지 `personaOf`(`'me'` = 내 토키, `'partner'` = 상대의 토키)가 붙는다. `room.personaTurns`는 말을 건 사람이, `room.partnerPersonaTurns`는 요청을 받은 사람이 상대의 토키에게 보낸 메시지 수 (요청한 사람에게는 수락 전까지 0) |
| `POST /api/rooms/:id/messages` | `{ text, phase? }` → 201 `{ room, messages }` (새로 생긴 메시지들). `phase`(`persona`/`real`)는 보내는 화면이 알고 있던 단계로, 그사이 방의 단계가 바뀌었으면(토키에게 쓴 글이 실제 상대에게 가지 않게) 409 `phase_changed`. 토키 단계에서는 말을 건 사람은 상대의 토키와, 실제 대화를 요청받은 사람은 요청한 사람의 토키와 대화한다 (각자 최대 8회, 따로 센다). 모의 대화 8회 초과 409 `persona_turn_limit`. 한 사람이 10초에 20개 넘게 보내면 429 `too_fast`. 길이: AI 토키에게는 1~100자, 실제 대화는 1~300자 (넘으면 422 `invalid_message`). 내용으로 메시지를 막지 않는다 |
| `POST /api/rooms/:id/switch` | '대화하기' = 실제 대화 **요청** (initiator만) → `{ room, messages, safetyTips }`. `room.realRequestedAt`이 채워지고, 상대 목록에 요청이 나타나며, 상대도 지금까지의 토키 대화를 볼 수 있다. 처음 요청할 때 상대에게만 보이는 안내와, 요청한 사람의 AI 토키가 건네는 첫마디(요청한 사람이 써 둔 말)가 들어가 상대가 그 토키와 대화를 시작할 수 있다 (가상 프로필 상대에게는 넣지 않는다). 이 응답의 `room.mode`는 아직 `'persona'`이며, 상대가 수락해야 `'real'`이 된다. 가상 프로필도 바로 넘어가지 않고 잠시 뒤(`mockAcceptDelayMs`, 기본 `mockReplyDelayMs`×2) 수락하며, 그 전에 방을 나가면 수락하지 않는다 |
| `POST /api/rooms/:id/accept` | 요청을 받은 사람(partner)이 수락 → 같은 방에서 실제 대화 시작 `{ room, messages, safetyTips }`. 요청이 없으면 409 `real_not_requested` |
| `POST /api/rooms/:id/decline` | partner가 거절 → 204, 방이 닫힌다 (요청한 쪽에는 나간 방과 같게 410) |
| `POST /api/rooms/:id/leave` | 방 나가기 |
| `POST /api/blocks` | `{ targetId }` → 204. 열린 방을 닫고, 서로 추천에 나오지 않으며 새 방을 열 수 없다. 상대에게 알리지 않는다 |
| `GET /api/blocks` | 내가 차단한 사람 `{ items: [{ profile, blockedAt }] }` (최근 순) |
| `DELETE /api/blocks/:targetId` | 차단 풀기 → 204. 다시 추천에 나올 수 있다 (상대도 나를 차단했다면 그대로). 닫힌 대화방은 다시 열리지 않는다 |
| `POST /api/reports` | `{ targetId, roomId?, reason, detail? }` → `{ blocked: true }`. 사유는 `/api/meta`의 `reportReasons`. 신고하면 차단도 된다 |
| `GET /api/rooms/:id/survey` | 이 방(매치)의 설문 상태 `{ role, group, eligible, due: ['pre'\|'post'\|'followup'], realMessageCount, myRealMessageCount }`. `role`은 이 매칭에서 내 역할(`initiator` = 요청한 사람, `partner` = 요청을 받은 사람), `group`은 이 매칭에서 내가 한 행동으로 정해진 그룹(미정이면 null), `due`가 지금 띄울 설문 |
| `POST /api/rooms/:id/survey` | `{ phase, skipped?, q1?, q2?, q3?, q4? }` (1~5 정수) → 201 설문 상태. 단계에 없는 문항은 null로 저장. 지금 띄울 단계가 아니면 409 `survey_not_due`, 이미 답했으면 409 `survey_duplicate`, 문항이 빠지거나 남으면 422 `invalid_survey` |
| `GET /api/admin/survey/summary?range=7d\|30d\|all&role=initiator\|partner` | 관리자 모드: 로그인 + `X-Admin-Password`. `role`(기본 `initiator`)로 요청한 사람과 요청을 받은 사람의 응답을 따로 집계한다 (받은 사람 집계는 요청을 받은 매칭만, 그룹·토키 대화 횟수도 받은 사람 것). 집계만 돌려준다: `choice`(매칭 수: A · B · 미정), `prePost`(그룹별 pre·post), `postByGroup`, `followupQ4`, `messages`(그룹별 평균 실제 대화 메시지 수), `responses`(단계별 응답·건너뛰기 비율), `turnsEffect`(post를 토키 대화 횟수로 묶은 평균 `buckets` — 0회 = A, 1~8회 = B — 와, 대화 횟수와 세 문항 평균의 피어슨 상관계수 `trend: { r, n }`). 로그인하지 않으면 401, 비밀번호가 틀리면 403 `wrong_admin_password`, 한 사람 15분에 5번(서버 전체 30번) 틀리면 429 `too_many_attempts` |
| `WS /ws?token=` | 서버 → 클라이언트 이벤트: `message`, `room`. 비밀번호를 바꾸거나 탈퇴하면 그 계정의 연결을 4401로 닫는다. 연결이 끊긴 동안의 이벤트는 다시 보내지 않으므로, 클라이언트는 다시 연결되면 목록·대화방을 새로 불러온다 |

메시지 형식: `{ id, roomId, sender: 'me'|'partner'|'persona'|'system', text, phase: 'persona'|'real', kind?, ownerOnly, createdAt }` (보는 사람 기준).

### 서비스 규칙
- **토키 모의 대화:** 관심(Yes)을 보낸 사람은 방이 열리면 상대의 AI 토키와, 실제 대화를 요청받은 사람은 수락·거절을 정하기 전에 요청한 사람의 AI 토키와 대화합니다. 각자 최대 8회(`Room.personaTurns` / `Room.partnerPersonaTurns`), 한 번에 100자까지. 8회째에는 본인 전용 안내를 붙입니다. 토키에게는 그 대화의 기록만 넘깁니다 (`Store.personaHistory(roomId, thread)`). 요청을 받은 사람과의 대화에서는 토키에게 '주인이 먼저 요청했고 상대가 정하는 중'이라고 알려 줍니다 (`PersonaReplyInput.requested`).
- **상태 메시지(한 줄 소개):** 다른 사람에게 보이는 프로필의 사진 아래 한 줄(`personas.intro`). 가입 질문을 마쳐 카드가 생기면 카드 작성기(Claude)가 후보를 만들어 첫 문장을 기본값으로 저장한다(백그라운드, 그사이 직접 저장했으면 덮어쓰지 않음). 실패하거나 키가 없으면 카드의 첫 번째 취미 문장을 보여 준다. 규칙은 `domain/intro.ts`(INTRO_MAX 60), DB `personas_intro_length`·`personas_intro_no_assertive_label`, 프론트 `lib/intro.ts`가 같다.
- **토키 첫마디:** 가입 질문을 마친 뒤 본인이 쓴다(1~80자). 방이 열리면 상대의 AI 토키가 이 말로 먼저 말을 건다. 실제 대화를 요청하면 요청한 사람의 AI 토키도 그 사람의 첫마디로 요청을 받은 사람에게 말을 건다. 모의 대화 8회에는 들어가지 않는다.
- **위험·욕설 표현:** 개인정보·상담성 질문을 정규식으로 걸러 막거나 안내를 끼워 넣지 않는다. `OPENAI_API_KEY`가 있으면 채팅 메시지(토키 대화·실제 대화)와 첫마디를 OpenAI Moderation API로 확인하고, 걸리면 `moderation_flags`에 기록한다(보낸 사람·방·메시지·분류). DB 트리거가 그 사람의 `personas.flag_count`를 올린다. 확인은 응답을 기다리지 않고 뒤에서 하며, 메시지를 막지 않고, 플래그는 API 응답에 담지 않는다. 확인에 실패하면 플래그 없이 넘어간다.
- **실제 대화 요청(상대 동의):** '대화하기'는 요청을 보내고, 상대가 수락해야만 같은 방에서 실제 대화가 시작됩니다. 수락 전에 보낸 메시지는 실제 상대가 아니라 토키에게 갑니다. 가상 프로필도 같은 절차(요청 → 잠시 뒤 수락)를 거칩니다. 요청을 받은 상대에게는 방이 목록에 보이고, 수락하기 전에도 지금까지의 토키 대화를 읽을 수 있고, 요청한 사람의 AI 토키와 직접 이야기해 볼 수도 있습니다 (대화를 보고 수락·거절).
- **처리 순서:** 한 방의 메시지 보내기와 실제 대화 시작, 한 사람의 스와이프는 들어온 순서대로 하나씩 처리합니다 (서버 한 대 기준). AI 토키의 답장을 기다리는 중에 '대화하기'가 들어오면, 그 답장을 저장한 뒤에 넘어갑니다.
- **공개 규칙:** 실제 대화 요청 전에는 상대에게 방의 존재도, 메시지도 보이지 않습니다. 요청한 뒤에는 같은 방의 토키 대화가 상대에게도 보입니다. 요청을 받은 사람이 요청한 사람의 토키와 나눈 대화는 수락하기 전까지 본인만 보고(요청한 사람에게는 그 횟수도 0으로 보임), 수락해 실제 대화가 시작되면 두 사람 모두 봅니다. 본인 전용 안내는 계속 비공개입니다. REST 응답과 WebSocket 모두 같은 규칙(`domain/visibility.ts`)을 따릅니다.
- **설문 A/B 실험:** 가입할 때 그룹을 정하지 않는다 (사용자 응답에 `group` 없음). 모두 같은 흐름(토키 방)으로 시작하고, 매칭마다 한 행동으로 그룹이 정해진다. 매칭의 두 사람이 모두 답하고, 그룹은 각자 본인의 행동으로 따로 정해진다. 요청한 사람(`Room.studyGroup`, `decideStudyGroup`, DB `set_study_group` 트리거): 토키와 대화 없이 '대화하기'(`/switch`)를 누르면 A(AI 대화 없음), 토키에게 먼저 말을 걸면 B(AI 대화 있음). 요청을 받은 사람(`Room.partnerStudyGroup`, `decidePartnerStudyGroup`, DB `set_partner_study_group` 트리거): 요청한 사람의 토키와 대화하지 않고 수락(`/accept`)하면 A, 수락하기 전에 그 토키에게 말을 걸면 B. 성별과 상관없이 같은 규칙. pre는 요청한 사람이면 실제 대화 요청 전('대화하기'를 누를 때), 받은 사람이면 요청을 받은 뒤 수락 전('수락'을 누를 때). post는 실제 대화에서 내가 보낸 메시지 3개 이상(`POST_MESSAGE_THRESHOLD`, 상대 메시지 제외 — 응답의 `myRealMessageCount`), followup은 내 그룹이 B인 매칭에서 실제 대화 메시지(두 사람 합) 10개 이상. 설문 대상은 역할별로 따로 센다: 내가 연 첫 3번의 매치 + 내가 받은 첫 3번의 요청 (`Store.matchIndex(roomId, role)`), 가상 프로필과 가상 프로필이 연 매칭은 제외, 매치·단계마다 한 번. 받은 사람의 설문을 넣기 전에 이미 수락된 방(받은 사람의 그룹이 없는 실제 대화)은 받은 사람의 설문·통계에서 뺀다 (`domain/survey.ts`, DB `enforce_survey_rules` 트리거와 같은 규칙).
- **탈퇴:** 계정 행을 지우지 않고 '삭제됨'으로 표시합니다 (DB `delete_account()`, 마이그레이션 `021`). 상대의 대화 기록·신고·설문 자료가 탈퇴 때문에 사라지지 않게 하기 위해서입니다. 탈퇴한 사람은 추천·차단 목록에 나오지 않습니다.
- **1:1 전용:** 초대·그룹·위치·공유 API는 없습니다.

### 토키 카드 작성
가입 질문 답변 하나마다 카드 작성기가 해당 섹션을 채우거나 꼬리 질문을 정합니다. 기본은 Claude(`CARD_MODEL`, 기본 `claude-sonnet-5-5`)이며, 키가 없으면 답변 시 503을 돌려줍니다(대체 없음).

카드는 낱말·라벨이 아니라 **문장**으로 씁니다. 답변을 옮겨 적지 않고, 답변에서 보이는 모습을 "~해요"체 문장으로 서술합니다.

섹션 한도는 모두 **글자 수**로 셉니다 (`domain/refine.ts`의 `ONBOARDING_LIMITS`, `REFINE_LIMITS`). 목록 섹션은 문장들의 글자 수를 더해서 셉니다.

| 섹션 | 형식 | 가입 질문 | 구체화 대화 뒤 |
| --- | --- | --- | --- |
| 취미 `hobbies` | 문장 배열 | 320자까지 | 480자까지 |
| 성격 `personality` | 문장 배열 | 320자까지 (질문 두 개가 나눠 채움) | 480자까지 |
| 가치관 `values` | 문장 배열 | 240자까지 | 400자까지 |
| 말투 `tone` | 문장 하나 | | 200자까지 |
| 하루 `ideal` | 문장 하나 | | 300자까지 |

- 한 문장은 80자 이내로 쓰게 하므로, 목록 한도는 80자 문장 기준으로 가입 질문 4·4·3문장, 구체화 대화 뒤 6·6·5문장 분량입니다.
- 한도를 넘기는 문장부터는 덧붙이지 않습니다. 이미 있는 문장은 자르지 않습니다.
- 프롬프트도 한 번의 답변으로 쓸 분량을 글자 수로 알려 줍니다 (`persona/cardWriter.ts`의 `ANSWER_CHARS`): 취미 240·성격 160·가치관 240자(문장 배열), 말투·하루 80자(문장 하나). 구체화 대화에서는 목록 160자, 말투·하루 80자씩 덧붙입니다.
- **토키 대화에서 배우기**: 상대 AI 토키와의 모의 대화에서 내가 메시지를 보내면(말을 건 사람이든, 요청을 받아 요청한 사람의 토키와 이야기하는 사람이든 쓴 사람의 카드에), 서버가 응답을 기다리지 않는 백그라운드 작업으로 카드 작성기(`learnFromChat`)에 지금 카드·상대 토키의 직전 말·내 메시지·이 방에서 앞서 쓴 내 메시지(말투 자료)를 넘깁니다. 새로 드러난 내 이야기만 섹션별로 받아 덧붙입니다 (한 메시지에 섹션마다 목록 80자, 말투·하루 60자까지). 한도는 구체화 대화 뒤와 같고, 카드가 가득 차면 부르지 않습니다. 한 사람의 작업은 들어온 순서대로 하나씩 처리하고, 저장소는 저장하는 시점의 카드에 덧붙이므로(`appendToPersona`, PostgreSQL은 `FOR UPDATE`) 구체화 대화 답변과 겹쳐도 서로 덮어쓰지 않습니다. 실패하면 로그만 남기고, 실제 대화로 넘어간 뒤의 메시지는 반영하지 않습니다. 서버를 끌 때는 `backgroundIdle()`로 남은 작업을 기다립니다.
- 꼬리 질문에 답하면 목록 섹션은 새로 드러난 문장만 뒤에 덧붙입니다 (이미 쓴 문장은 고치지 않음).
- 꼬리 질문을 부른 처음 답변은 그 시점에 카드에 쓰이지 않습니다. 꼬리 질문에 답할 때 원래 질문·처음 답변을 함께 넘겨, 두 답변의 내용을 모두 섹션에 담습니다.
- 한 줄 소개는 첫 번째 취미 문장을 그대로 씁니다 (`domain/intro.ts`). 예전 카드처럼 취미가 라벨이면 "카페 탐방이랑 독서를 좋아해요."처럼 만듭니다.
- 가상 프로필 32명은 이름·사진만 다른 김선달(남성 16명)·홍계월(여성 16명)입니다. 카드·한 줄 소개·첫마디·페르소나 문서 원문이 모두 두 사람 것과 같습니다. 가입자 카드에 라벨이 남아 있을 수 있어 문장인지 라벨인지는 계속 `isSentence()`로 가립니다.

### 일치도 계산 (참고용)
- **점수 (정렬용):** 카드 문장의 틀("답변에서 … 경향이 보여요" 등)을 지운 뒤, 글자 n-gram TF-IDF 코사인 유사도를 0~100으로 냅니다. 공백을 지운 텍스트의 글자 1~6gram과 단어 경계 안의 글자 2~6gram, 두 가지로 벡터화해 평균합니다. 조사·어미가 달라도("사랑을"·"사랑이") 겹치는 글자 조각으로 비슷함을 잡고, 형태소 분석기는 쓰지 않습니다.
- **IDF:** 추천할 때마다 서비스에 있는 모든 카드(가상 프로필 + 가입한 사람)로 `ln(N / df)`를 계산합니다. 모든 카드에 나오는 글자 조각은 0이 됩니다. 새 사람이 가입하면 다음 추천부터 반영됩니다.
- 점수만 계산합니다. 카드 문장을 꺼내 공통점·차이점으로 보여 주지 않습니다 (카드는 본인에게도 상대에게도 보이지 않습니다).

### Claude API 토키
`ANTHROPIC_API_KEY`가 있으면 `claude-sonnet-5-5`(`PERSONA_MODEL`)가 `low` effort로 짧게 답합니다. 시스템 프롬프트에는 토키 카드와, 그 사람을 1인칭으로 흉내 내는 데 필요한 지시(카드의 말투대로 짧게 말하기, 카드에 없는 사실을 지어내지 않고 알려진 성향에 비추어 답하기, 만날 약속은 대신 정하지 않기)만 담습니다. 한 주제에만 머물지 않게, 네 번째 메시지에 답할 차례에는 "이번 답에서 카드의 다른 이야기로 화제를 옮기라"는 안내를 프롬프트 뒤에 따로 붙입니다(`buildTurnNote`, 상대가 이미 화제를 바꿨으면 그 이야기를 이어 감). 응답 거절에는 서버 측 fallback(`fallbacks: "default"`)을 켜 두었습니다. 그래도 거절되거나 호출이 실패하면 목업 응답으로 대신합니다.

가상 프로필에 페르소나 문서 원문(`doc`, DB `personas.persona_doc`)이 있으면 카드 뒤에 통째로 싣습니다 (지금은 가상 프로필 32명 모두). 카드는 글자 수 한도에 맞춰 줄인 것이라 둘이 다르면 문서를 따르게 하고, 답의 길이·줄 나눔·되묻기도 "1~3문장" 규칙 대신 문서에 적힌 방식을 따릅니다 (짧은 말을 나눠 보낸다고 적힌 사람만 줄을 나누고, 그런 말이 없으면 줄을 바꾸지 않고 1~3문장). 말투가 과장되지 않게, 말높이는 첫마디와 같게 시작해 상대가 말을 놓으면 같이 놓고, 문서의 말버릇·농담은 답마다 넣지 않으며(반말 표현을 존댓말로 억지로 바꾸지 않음), 카드·문서 문장을 그대로 읊지 않게 합니다. 이 프로필의 답은 줄마다 말풍선 하나로 나눠 저장합니다(`splitBubbles`, 한 번에 최대 3개 — 모의 대화 횟수는 사용자가 보낸 메시지만 셉니다). 문서 원문은 카드처럼 API 응답에 담지 않습니다. 데모 모드(규칙 기반)는 문서를 쓰지 않습니다.

### 데모 한계
가상 프로필(홍길동 등)과의 "실제 대화"는 데모 응답으로 시뮬레이션합니다. 실제 사용자끼리는 WebSocket으로 실시간 전달됩니다.
