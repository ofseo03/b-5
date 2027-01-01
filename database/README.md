# 똑똑 데이터베이스 (PostgreSQL 16)

익명 소개팅 앱 똑똑의 스키마, 마이그레이션, 테스트용 가상 프로필 시드입니다. 서비스 규칙 중 데이터로 지킬 수 있는 것은 **DB 제약·트리거·함수로 강제**합니다. 그래서 백엔드에 버그가 있어도 규칙이 깨지지 않습니다.

## 실행

```bash
npm install
```

```bash
DATABASE_URL=postgres://user:pass@localhost:5432/bfive npm run migrate
```

```bash
DATABASE_URL=postgres://user:pass@localhost:5432/bfive npm run seed
```

테스트는 지정한 DB의 `public` 스키마를 **지우고** 다시 만듭니다. 반드시 테스트 전용 DB를 쓰세요.

```bash
TEST_DATABASE_URL=postgres://bfive:bfive@localhost:5432/bfive_test npm test
```

## 테이블

```mermaid
erDiagram
  users ||--o| personas : "토키 카드"
  personas ||--o{ persona_refinements : "구체화 대화"
  users ||--o{ persona_answers : "가입 질문 답변"
  users ||--o{ swipes : "Yes / No"
  users ||--o{ chat_rooms : "initiator / partner"
  chat_rooms ||--o{ messages : ""
  users ||--o{ blocks : "차단"
  users ||--o{ reports : "신고"
  users ||--o{ moderation_flags : "위험·욕설 표시"
  users ||--o{ survey_responses : "설문 응답"
  chat_rooms ||--o{ survey_responses : "매치"
```

| 테이블 | 내용 |
| --- | --- |
| `users` | 닉네임(2~10자, 탈퇴하지 않은 사람끼리만 고유), 탈퇴 표시 `deleted_at`(마이그레이션 `021`), 성별(`male`/`female`, 추천용 — 마이그레이션 `009`·`010`), 프로필 사진 경로 `photo`(가입할 때 고르는 사람 캐릭터 이미지 `/profiles/M01.webp`~`M30`·`F01`~`F30`, 성별과 같은 쪽만 — 마이그레이션 `015`·`016`), 동물 캐릭터 `animal`(사진이 없는 이전 가입자만, 새 가입자는 NULL — `016`), 가상 프로필 여부, 가입할 때 받은 만 나이 `age`(성인 19~99, 이전 가입자·가상 프로필은 NULL — 마이그레이션 `024`, Lovable 버전 `lovable/`에서 사용). 실명·연락처·위치·생년월일 컬럼 없음 |
| `persona_answers` | 반구조화 가입 질문 답변 (선택지 + 자유 서술 200자). 꼬리 질문은 질문마다 1개 |
| `personas` | 고정 형식 카드: 성격·말투·취미·가치관·하루. 취미·성격·가치관은 문장 목록(`text[]`), 말투·하루는 문장 하나. 섹션 한도는 글자 수로 세고 서버가 지킨다. DB는 성격이 한 문장 이상인지만 확인한다(마이그레이션 `014`). 상대에게 건넬 첫마디 `opener`(1~80자, 마이그레이션 `011`), 상태 메시지 `intro`(한 줄 1~60자, 마이그레이션 `018`), 위험·욕설 표현 표시 `flag_count`·`flagged_at`(마이그레이션 `012`), 가상 프로필의 페르소나 문서 원문 `persona_doc`(카드로 줄이기 전의 글, 시드의 `doc`만 채움 — 마이그레이션 `017`) |
| `persona_refinements` | 카드 완성 뒤의 구체화 대화: 질문·답변(200자) 한 쌍이 1회, 어느 섹션에 덧붙였는지. 마이그레이션 `008` |
| `swipes` | Yes/No 기록 |
| `chat_rooms` | **1:1 고정**(두 사용자 컬럼만, 멤버 테이블 없음), `persona` → `real` 모드, 모의 대화 횟수: `persona_turns`(말을 건 initiator가 partner의 토키에게), `partner_persona_turns`(요청을 받은 partner가 initiator의 토키에게, 마이그레이션 `022`) |
| `messages` | 추가만 가능(수정 불가), 단계(`persona`/`real`), 특정 사용자 전용 안내(`audience_id`), 토키 말이면 누구의 토키인지(`persona_user_id`, 적지 않으면 그 방의 partner. 마이그레이션 `022`) |
| `blocks` | 차단 (차단한 사람 → 차단된 사람). 마이그레이션 `004` |
| `onboarding_drafts` | 가입 질문 진행 상태(JSON). 카드가 완성되면 지운다. 마이그레이션 `003` |
| `daily_swipes` | 하루에 넘긴 프로필 수 (사용자·날짜별). 마이그레이션 `006` |
| `moderation_flags` | 위험·욕설 표현으로 걸린 기록: 누가, 어느 방·메시지에서, 어디서(`message`/`opener`/`intro`), 어떤 분류로. 서버가 OpenAI Moderation API 결과를 넣는다. 마이그레이션 `012` |
| `survey_responses` | 불확실성 감소 설문 응답: `user_id`, `match_id`(= 채팅방), `phase`(pre/post/followup), `q1`~`q4`(1~5, 단계에 없는 문항은 null, Q1은 원점수), `skipped`, `created_at`. 그룹은 저장하지 않고 매칭에서 응답자 역할의 그룹을 조인해서 본다 (연 사람이면 `chat_rooms.study_group`, 요청을 받은 사람이면 `partner_study_group`). 마이그레이션 `017_uncertainty_survey`, `020`, `023` |
| `chat_rooms.partner_study_group` | 요청을 받은 사람(partner)의 설문 실험 그룹: 본인의 행동으로, `study_group`과 따로 정해진다. `A` = initiator의 토키와 대화하지 않고 `start_real_chat()`(수락), `B` = 수락 전에 그 토키에게 말을 걺(`partner_persona_turns` 0 → 1), NULL = 아직 미정. `set_partner_study_group` 트리거가 정하고 한 번 정해지면 바꿀 수 없다. A는 수락하는 순간에만 정하므로 이전에 이미 수락된 방은 NULL로 남는다 (받은 사람의 설문·통계에서 뺀다). 마이그레이션 `023` |
| `chat_rooms.study_group` | 설문 실험 그룹(매칭을 연 initiator의 그룹): 그 매칭에서 한 행동으로 정해진다. `A` = 토키와 대화 없이 `request_real_chat()`(AI 대화 없음), `B` = 토키에게 먼저 말을 걺(`persona_turns` 0 → 1, AI 대화 있음), NULL = 아직 미정. 성별과 무관. `set_study_group` 트리거가 정하고 한 번 정해지면 바꿀 수 없다. 가입할 때 무작위로 정하던 `users."group"`과 응답에 복사하던 `survey_responses."group"`은 지웠다 (기존 방은 행동으로 채움). 마이그레이션 `020` |
| `reports` | 신고 사유(정해진 6가지)·내용(300자)·처리 상태. 탈퇴해도 기록과 대상이 남는다. 마이그레이션 `004` |

## DB에서 강제하는 규칙

| 규칙 | 구현 |
| --- | --- |
| 꼬리 질문은 질문마다 1개 (전체 개수 제한 없음) | `enforce_follow_up_limit` 트리거 |
| 구체화 대화 최대 5회, 답하지 않은 질문은 하나만 | `persona_refinements` `turn` CHECK(1~5) + `persona_refinements_one_pending` 유니크 인덱스 |
| 단정적 성향 문구 금지 | `personas_no_assertive_label` CHECK |
| 토키 모의 대화: initiator는 방이 열리면 partner의 토키와, partner는 실제 대화를 요청받은 뒤 initiator의 토키와. 각자 최대 8회(따로 센다). 토키는 방의 두 사람 것만, initiator의 토키는 요청 뒤에만 말한다 | `enforce_message_rules` 트리거 + `persona_turns`·`partner_persona_turns` CHECK, `messages_persona_owner` CHECK (마이그레이션 019에서 5회 → 8회, `022`에서 partner의 토키 대화) |
| 실제 대화 전환은 같은 방에서, 되돌릴 수 없음 | `start_real_chat()` 함수, `forbid_mode_rollback` 트리거 |
| 실제 대화는 initiator가 요청하고 partner가 수락해야 시작 | `request_real_chat()`, `start_real_chat()`(partner만, 요청 필요), `chat_rooms_real_needs_request` CHECK. 마이그레이션 `005` |
| 대화 공개 규칙 | `visible_messages(room, viewer)` 함수. 마이그레이션 `013`, `022` |
| 토키 첫마디 1~80자 | `personas.opener` CHECK |
| 상태 메시지 한 줄 1~60자, 단정 표현 금지 | `personas_intro_length`, `personas_intro_no_assertive_label` CHECK. 마이그레이션 `018` |
| 위험·욕설 플래그가 생기면 그 사람의 토키에 표시 | `moderation_flags_mark_persona` 트리거 → `personas.flag_count` + 1, `flagged_at` |
| 1:1만, 같은 두 사람 사이 열린 방 하나 | 컬럼 구조 + `chat_rooms_one_open_pair` 유니크 인덱스 |
| 키워드 일치도(참고용) 순 추천 | `keyword_match_score()`, `recommend_profiles()` — 취미·가치관 항목이 똑같이 겹치는 수로 세는 예전(라벨) 방식. 서버는 이 점수를 쓰지 않고 카드 문장으로 직접 계산한다 (`backend/src/domain/matching.ts`) |
| 탈퇴는 '삭제됨' 표시만: 본인 것(카드·답변·스와이프·내가 한 차단)만 지우고 열린 방을 닫는다. 상대와 나눈 대화방·메시지·설문 응답·신고·조정 플래그는 남는다 | `delete_account(user)` 함수 (닫은 방들을 돌려줌), `users.deleted_at`. 마이그레이션 `021` |
| 차단하면 열린 방이 닫힌다 | `blocks_close_rooms` 트리거 |
| 차단한 사이에는 새 방을 열 수 없고, 서로 추천에 나오지 않는다 | `chat_rooms_forbid_when_blocked` 트리거, `is_blocked()`, `recommend_profiles()` |
| 설문 그룹은 매칭에서 각자 한 행동으로, 한 번 정해지면 그대로. 연 사람: 대화 없이 요청 → A, 토키 대화 → B. 받은 사람: 대화 없이 수락 → A, 요청한 사람의 토키와 대화 → B | `set_study_group` 트리거 (`chat_rooms.study_group`, 마이그레이션 `020`), `set_partner_study_group` 트리거 (`chat_rooms.partner_study_group`, 마이그레이션 `023`) |
| 설문: 매칭의 두 사람만(가상 프로필·가상 프로필이 연 매칭 제외). 연 사람은 첫 3번의 매치, 받은 사람은 첫 3번의 받은 요청만 (따로 센다). pre는 연 사람이면 실제 대화 요청 전, 받은 사람이면 요청을 받은 뒤 수락 전. post는 응답자가 실제 대화에서 직접 보낸 메시지 3개 이상(상대 메시지 제외), followup은 응답자의 그룹이 B인 매치에서 실제 대화 메시지(두 사람 합) 10개 이상. 응답자의 그룹이 없는 실제 대화(이전에 수락된 방의 받은 사람)는 post·followup을 받지 않는다 | `enforce_survey_rules` 트리거, `survey_match_index()`, `survey_request_index()` (받은 요청 순번, 요청 전이면 NULL). 마이그레이션 `023` |
| 설문: 매치·단계마다 한 번, 단계별 문항만 채움, 건너뛰면 점수 없음 | `UNIQUE(user_id, match_id, phase)` + CHECK |
| 매치별 그룹·실제 대화 메시지 수·토키 대화 횟수 조회 | `match_message_counts` 뷰 (`group` = `study_group`, `initiator_is_mock`, `real_message_count`, `persona_turns`, `partner_persona_turns`. `persona_message_count`는 initiator가 토키에게 보낸 메시지만 센다. 받은 사람 쪽 통계용으로 `partner_group` = `partner_study_group`, `partner_is_mock`, `real_requested_at`) |

### 대화 공개 규칙 (`visible_messages`)
- initiator(상대 토키와 대화한 사람): 자기 토키 대화는 처음부터 봅니다.
- partner(토키의 주인): 실제 대화를 요청받기 전에는 아무것도 볼 수 없습니다. 요청받은 뒤에는(수락하기 전에도) 토키 대화를 포함한 기록을 볼 수 있습니다.
- partner가 요청을 받은 뒤 initiator의 토키와 나눈 대화(partner의 메시지와 `persona_user_id` = initiator인 토키 말): 수락하기 전까지 partner만 봅니다.
- 실제 대화가 시작되면(`mode = 'real'`) 두 사람 모두 방의 모든 메시지를 봅니다.
- `audience_id`가 있는 안내는 그 사람에게만 보입니다.
- 방에 속하지 않은 사람은 아무것도 볼 수 없습니다.

## 시드 데이터
`seeds/mock_profiles.json`에는 홍길동·김철수·이영희 등 **가상 프로필 32개**만 들어 있습니다 (`is_mock = true`, 카드·한 줄 소개·첫마디 포함). 모든 프로필에 취미에 맞는 사람 캐릭터 사진 경로 `photo`(예: `/profiles/M01.webp`, 파일은 `frontend/public/profiles/`)가 있습니다. 실제 개인정보는 넣지 마세요. 가상 프로필은 이름·사진만 다를 뿐, 남성은 모두 김선달, 여성은 모두 홍계월과 같은 카드·한 줄 소개·첫마디·페르소나 문서 원문 `doc`(카드로 줄이기 전의 글, `personas.persona_doc`에 저장)을 씁니다.

가상 프로필의 원본은 이 파일 하나입니다. `npm run seed`가 DB에 넣고(이미 있으면 내용을 맞춤), 백엔드는 DB에서 읽습니다. DB 없이 띄운 백엔드(메모리 저장소)와 프론트엔드 데모 모드도 이 파일과 같은 내용을 씁니다.
