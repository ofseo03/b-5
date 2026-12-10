-- 016: '불확실성 감소 이론' 기반 설문 (A/B 실험)
--
-- 실험 설계
--  * 새로 가입하는 사용자를 50:50으로 무작위 배정해 users."group"에 저장한다 (배정은 백엔드 service.createUser).
--    - A(실험군): 상대의 AI 토키와 먼저 대화한 뒤 실제 대화로 간다.
--    - B(비교군): 토키 없이 프로필만 보고 바로 실제 대화를 요청한다.
--    - 이전 가입자와 가상 프로필(is_mock)은 NULL: 실험에 넣지 않고 기존 흐름(A와 같음)을 쓰며 설문도 띄우지 않는다.
--  * 설문은 대화방(= 매칭, match_id) 단위로 남긴다. 단계와 문항은 아래와 같다 (5점 척도, 1 전혀 그렇지 않다 ~ 5 매우 그렇다).
--    - pre      (A만, 토키 대화 전)          : Q1, Q2
--    - post     (A·B, 실제 대화로 가기 직전)  : Q1, Q2, Q3
--    - followup (A만, 실제 대화 메시지 10개 이상): Q4
--    Q1은 역문항이지만 원점수 그대로 저장한다 (분석할 때 6 - 점수로 역코딩).
--  * 설문은 그 사람이 처음 연 매칭 3개(내가 Yes를 눌러 연 방, 닫힌 방 포함)에서만 받는다.
--  * 개인정보는 늘리지 않는다: 점수(1~5)와 건너뛰기 여부만 저장한다.

-- ---------------------------------------------------------------------------
-- 실험 그룹
-- ---------------------------------------------------------------------------
ALTER TABLE users ADD COLUMN "group" text CHECK ("group" IN ('A', 'B'));

-- ---------------------------------------------------------------------------
-- 설문 응답
-- ---------------------------------------------------------------------------
CREATE TABLE survey_responses (
  id          bigserial PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id    uuid NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,  -- 매칭 = 대화방
  "group"     text NOT NULL CHECK ("group" IN ('A', 'B')),               -- 응답 당시 그룹 (분석 편의를 위해 복사)
  phase       text NOT NULL CHECK (phase IN ('pre', 'post', 'followup')),
  q1          smallint CHECK (q1 BETWEEN 1 AND 5),  -- 역문항, 원점수
  q2          smallint CHECK (q2 BETWEEN 1 AND 5),
  q3          smallint CHECK (q3 BETWEEN 1 AND 5),
  q4          smallint CHECK (q4 BETWEEN 1 AND 5),
  skipped     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  -- 매칭마다 단계별로 한 번만 (후속 설문도 매칭당 최대 한 번)
  UNIQUE (user_id, match_id, phase),
  -- 사전 설문과 후속 설문은 토키를 만난 A그룹만
  CHECK (phase = 'post' OR "group" = 'A'),
  -- 건너뛰면 점수를 남기지 않고, 답했다면 그 단계 문항만 모두 채운다 (나머지는 NULL)
  CHECK (
    (skipped AND q1 IS NULL AND q2 IS NULL AND q3 IS NULL AND q4 IS NULL)
    OR (NOT skipped AND phase = 'pre'
        AND q1 IS NOT NULL AND q2 IS NOT NULL AND q3 IS NULL AND q4 IS NULL)
    OR (NOT skipped AND phase = 'post'
        AND q1 IS NOT NULL AND q2 IS NOT NULL AND q3 IS NOT NULL AND q4 IS NULL)
    OR (NOT skipped AND phase = 'followup'
        AND q1 IS NULL AND q2 IS NULL AND q3 IS NULL AND q4 IS NOT NULL)
  )
);

CREATE INDEX survey_responses_created ON survey_responses (created_at);
CREATE INDEX survey_responses_match ON survey_responses (match_id);

-- ---------------------------------------------------------------------------
-- 매칭별 메시지 수 (match_id 기준으로 조회)
--  real_message_count    : 실제 대화에서 두 사람이 주고받은 메시지 수 (시스템 안내 제외)
--  persona_message_count : 토키에게 보낸 메시지 수 (= 모의 대화 횟수)
-- ---------------------------------------------------------------------------
CREATE VIEW match_message_counts AS
SELECT
  r.id            AS match_id,
  r.initiator_id,
  r.partner_id,
  u."group",
  r.mode,
  r.created_at,
  r.real_started_at,
  r.closed_at,
  r.persona_turns,  -- 토키 모의 대화 횟수 (관리자 통계: 대화 횟수별 불확실성 감소)
  count(m.id) FILTER (WHERE m.phase = 'real' AND m.sender_type = 'user')    AS real_message_count,
  count(m.id) FILTER (WHERE m.phase = 'persona' AND m.sender_type = 'user') AS persona_message_count
FROM chat_rooms r
JOIN users u ON u.id = r.initiator_id
LEFT JOIN messages m ON m.room_id = r.id
GROUP BY r.id, u."group";

-- 이 매칭이 initiator가 연 몇 번째 매칭인지 (0부터). 닫힌 방도 센다.
CREATE FUNCTION survey_match_index(p_match_id uuid) RETURNS integer
LANGUAGE sql STABLE AS $$
  SELECT count(*)::integer
  FROM chat_rooms o
  JOIN chat_rooms r ON r.id = p_match_id
  WHERE o.initiator_id = r.initiator_id
    AND (o.created_at, o.id) < (r.created_at, r.id)
$$;

-- 설문 규칙 (백엔드 domain/survey.ts, 프론트 lib/survey.ts와 같다)
--  * 응답자는 그 매칭을 연 사람(initiator)이고, 응답 그룹은 지금 그 사람의 그룹과 같아야 한다.
--  * 처음 3번의 매칭에서만 받는다.
--  * 사전 설문은 토키와 대화하기 전에만 (모의 대화 0회, 토키 단계).
--  * 후속 설문은 실제 대화 메시지가 10개 이상 오간 뒤에만.
CREATE FUNCTION enforce_survey_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r chat_rooms%ROWTYPE;
  g text;
  real_count integer;
BEGIN
  SELECT * INTO r FROM chat_rooms WHERE id = NEW.match_id;
  IF NEW.user_id <> r.initiator_id THEN
    RAISE EXCEPTION 'survey: only the match initiator answers' USING ERRCODE = 'check_violation';
  END IF;
  SELECT "group" INTO g FROM users WHERE id = NEW.user_id;
  IF g IS NULL OR g <> NEW."group" THEN
    RAISE EXCEPTION 'survey: user is not in this study group' USING ERRCODE = 'check_violation';
  END IF;
  IF survey_match_index(NEW.match_id) >= 3 THEN
    RAISE EXCEPTION 'survey: only the first 3 matches are surveyed' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.phase = 'pre' AND (r.mode <> 'persona' OR r.persona_turns > 0) THEN
    RAISE EXCEPTION 'survey: pre survey must come before the toki chat' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.phase = 'followup' THEN
    SELECT real_message_count INTO real_count FROM match_message_counts WHERE match_id = NEW.match_id;
    IF r.mode <> 'real' OR real_count < 10 THEN
      RAISE EXCEPTION 'survey: follow-up needs 10 real messages' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER survey_responses_rules
  BEFORE INSERT ON survey_responses
  FOR EACH ROW EXECUTE FUNCTION enforce_survey_rules();
