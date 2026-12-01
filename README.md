# B-Five 🐾

**AI 페르소나 기반 익명 소개팅 웹앱 (모바일 우선)**

가입 질문으로 만든 AI 페르소나와 먼저 가볍게 대화해 보고, 마음이 맞으면 **같은 채팅방**에서 실제 상대와 대화를 이어가는 익명 소개팅 서비스입니다. 새 사람을 만나고 싶지만 첫 대화가 어색한 2030 성인이 하루 10~20분 이용하는 것을 목표로 합니다.

> 성공 기준: 처음 쓰는 사용자가 30분 안에 내 페르소나를 만들고, 상대 AI 페르소나와 첫 대화를 시작할 수 있어야 합니다.

## 저장소 구성

| 폴더 | 브랜치 | 내용 |
| --- | --- | --- |
| `frontend/` | `프론트앤드` | 모바일 우선 웹앱 (Vite + React + TypeScript) |
| `backend/` | `백앤드` | API 서버 (Express + WebSocket, Claude API 페르소나) — `backend/README.md` |
| `database/` | `데이터베이스` | PostgreSQL 스키마·마이그레이션·가상 프로필 시드 — `database/README.md` |

세 브랜치는 각자 자기 폴더만 바꾸므로 따로 머지할 수 있습니다.

## 실행 (프론트엔드)

프론트엔드는 b-5 백엔드 API에 연결해서 동작합니다. 먼저 `backend/`를 실행하세요 (기본 `http://localhost:8787`).

```bash
cd frontend
```

```bash
npm install
```

```bash
npm run dev
```

개발 서버는 `/api`(REST)와 `/ws`(WebSocket) 요청을 `http://127.0.0.1:8787`로 넘깁니다. 백엔드 주소가 다르면 `BACKEND_URL`로 바꿉니다.

```bash
BACKEND_URL=http://127.0.0.1:9000 npm run dev
```

프론트와 백엔드를 서로 다른 주소에 배포할 때만 `VITE_API_URL`을 설정합니다 (`frontend/.env.example` 참고).

```bash
npm test
```

```bash
npm run build
```

휴대폰 세로 화면 기준으로 설계했습니다. 데스크톱에서는 개발자 도구의 모바일 뷰로 확인하세요.

### 전체 스택 실행 순서
1. `database/`: PostgreSQL에 마이그레이션과 시드 적용 (`DATABASE_URL=... npm run seed`)
2. `backend/`: `DATABASE_URL=... npm run dev` (없으면 메모리 저장소로 동작). 가입 질문의 카드 작성에는 `ANTHROPIC_API_KEY`가 필요합니다.
3. `frontend/`: `npm run dev`

## 핵심 흐름

| 단계 | 화면 (`frontend/src/pages`) | 구현 내용 |
| --- | --- | --- |
| 1. 익명 가입 | `WelcomePage`, `SignupPage`, `LoginPage` | 닉네임(2~10자) + 숫자 비밀번호 + 동물 캐릭터만 입력, "개인정보를 입력하지 마세요" 안내 |
| 2. 가입 질문 · 페르소나 생성 | `OnboardingPage` | 질문 6개를 하나씩, 꼬리 질문 최대 2개(백엔드 LLM 판단), 성격·말투·취미 + 가치관·이상적인 하루 카드 |
| 3. 프로필 스와이프 | `DiscoverPage` | 키워드 일치도 순(“참고용” 병기), 겹치는 말·다른 점, 드래그/버튼/←→ 키로 Yes·No, Yes 전 사전 안내 |
| 4. AI 페르소나 모의 대화 | `ChatRoomPage` | 최대 5회, "AI 페르소나" 배지 상단 고정, 평가·상담성 질문에는 백엔드가 역할 안내 |
| 5. 실제 대화 전환 | `ChatRoomPage` | '대화하기' 버튼 상시 활성, 같은 방에서 전환(`/switch`), 전환 알림·안전 수칙, 방 나가기 |

### 대화 공개 규칙
- 실제 대화가 시작되기 전: 페르소나와의 대화는 **본인만** 볼 수 있습니다.
- 실제 대화가 시작된 후: 같은 방의 이전 대화를 **양쪽 모두** 볼 수 있습니다.
- 본인에게만 띄운 안내(역할 안내 등)는 계속 비공개이며, 화면에 "나만 보기"로 표시합니다.
- 구현: 백엔드 `backend/src/domain/visibility.ts`, DB `visible_messages()`가 규칙을 적용하고, 프론트엔드는 받은 메시지만 보여 줍니다.

## 안전 · 가드레일

- 단정적 성향 문구 금지 → "답변에서 보인 경향" 같은 완화 표현만 사용 (테스트로 검사)
- AI 페르소나는 연애·심리 상담사가 아님을 대화 전·대화 중에 안내
- 실제 대화 전환 시 오프라인 만남 안전 수칙 표시, `/safety`에서 전체 수칙 확인
- **만들지 않는 것** (`frontend/src/lib/__tests__/guardrails.test.ts`로 검사)
  - 페르소나에 필요 없는 개인정보 입력 필드 (성별·나이·연락처 등)
  - 그룹 채팅·제3자 참여 (1:1만 지원)
  - GPS·거리 표시·위치 기반 추천
  - 채팅 캡처 공유·링크 내보내기

## 데이터

- 서버에는 닉네임·동물 캐릭터·비밀번호 해시·가입 답변·페르소나 카드·스와이프·대화만 저장합니다. 브라우저에는 로그인 토큰과 "안전 수칙 확인함" 표시만 저장합니다.
- 추천 프로필은 `database/seeds/`(또는 백엔드 메모리 저장소)의 **가짜 데이터**(홍길동, 김철수, 이영희 …)입니다.
- 가상 프로필 상대의 "실제 대화"는 백엔드가 데모 응답으로 시뮬레이션합니다. `ANTHROPIC_API_KEY`를 설정하면 페르소나는 Claude API로 답합니다.

## 프론트엔드 구조

```
frontend/src/
  pages/       화면 (시작 · 가입 · 로그인 · 가입 질문 · 탐색 · 대화 목록 · 대화방 · 내 페르소나 · 마이 · 안전 수칙)
  components/  공용 UI (버튼, 입력칸, 바텀 시트, 페르소나 카드, 스와이프 덱, 동물 아바타, 아래 탭)
  lib/         api.ts(백엔드 REST + 응답 변환), realtime.ts(WebSocket), router.tsx, types.ts
  context/     로그인 상태, 토스트 알림
  config/      동물 캐릭터 모양, 자주 쓰는 문구, 안전 수칙
  styles/      디자인 토큰과 화면별 스타일
```

기술 스택: Vite + React + TypeScript, Vitest.
