-- 020: 설문 실험 그룹을 '가입할 때 무작위 배정'에서 '매칭에서 실제로 한 행동'으로 바꾼다
--
-- 바뀐 점
--  * 이전(017): 가입할 때 users."group"을 50:50 무작위로 정하고, B그룹은 토키 없이 바로 실제 대화를 요청하게 했다.
--    → 토키와 대화해 보고 싶은 사람도 B면 토키를 쓸 수 없었다.
--  * 이제: 모두 같은 흐름(상대의 AI 토키와 먼저 대화할 수 있음)을 쓰고, 그룹은 그 매칭에서 한 행동으로 정해진다.
--    - A: 토키와 한 번도 대화하지 않고 '대화하기'로 바로 실제 대화를 요청했다 (AI 대화 없음: persona_turns = 0인 채로 real_requested_at)
--    - B: 토키에게 첫 메시지를 보냈다 (AI 대화 있음: persona_turns 0 → 1)
--    - NULL: 아직 둘 다 하지 않았다 (미정). 한 번 정해지면 바뀌지 않는다
--      (A로 정해진 뒤 수락을 기다리며 토키와 이야기해도 A로 남는다 — 실제 대화를 '토키 없이' 요청했기 때문)
--  * 성별 등 다른 조건으로 나누지 않는다: 그룹과 설문 규칙은 모든 사용자에게 같다.
--  * 그룹은 사용자가 아니라 매칭(chat_rooms.study_group)에 붙는다: 같은 사람도 매칭마다 A일 수도 B일 수도 있다.
--  * 설문 위치 (모두에게 같다)
--    - 사전(pre)     : '대화하기'로 실제 대화를 요청하기 직전 (토키 대화를 했든 안 했든)
--    - 사후(post)    : 실제 대화에서 응답자가 메시지를 3개 이상 보낸 뒤 (상대 메시지는 세지 않는다)
--    - 후속(followup): B 매칭(토키와 대화)에서 실제 대화 메시지 10개 이상 (Q4가 토키 대화 소재 활용을 묻는다)
--  * 설문 응답의 그룹은 따로 저장하지 않고 매칭의 study_group을 조인해서 본다
--    (토키와 대화하지 않은 사람은 사전 설문에 답한 뒤 요청할 때 그룹이 정해지므로).
--
-- 같은 규칙이 백엔드(backend/src/domain/survey.ts, store/memoryStore.ts)와 프론트 데모(frontend/src/lib/survey.ts)에도 있다.

-- ---------------------------------------------------------------------------
-- 매칭별 실험 그룹
-- ---------------------------------------------------------------------------
ALTER TABLE chat_rooms ADD COLUMN study_group text CHECK (study_group IN ('A', 'B'));

-- 이미 있는 방은 지금까지의 행동으로 채운다 (토키와 대화했으면 B, 대화 없이 요청했으면 A, 나머지는 미정)
UPDATE chat_rooms SET study_group = CASE
  WHEN persona_turns > 0 THEN 'B'
  WHEN real_requested_at IS NOT NULL THEN 'A'
END;

-- 행동이 일어나는 순간(모의 대화 횟수가 오르거나 실제 대화를 요청할 때) 그룹을 정하고, 정해진 뒤에는 바꾸지 못하게 한다.
-- persona_turns는 메시지 트리거(001)가, real_requested_at은 request_real_chat()(005)이 UPDATE로 바꾸므로
-- 어떤 경로로 바뀌어도 여기서 함께 정해진다.
CREATE FUNCTION set_study_group() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.study_group IS NOT NULL AND NEW.study_group IS DISTINCT FROM OLD.study_group THEN
    RAISE EXCEPTION 'study group is fixed once decided' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.study_group IS NULL THEN
    IF NEW.persona_turns > 0 THEN
      NEW.study_group := 'B';  -- AI 대화 있음
    ELSIF NEW.real_requested_at IS NOT NULL THEN
      NEW.study_group := 'A';  -- AI 대화 없이 바로 요청
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER chat_rooms_study_group
  BEFORE UPDATE ON chat_rooms
  FOR EACH ROW EXECUTE FUNCTION set_study_group();

-- ---------------------------------------------------------------------------
-- 사용자 단위 그룹과 응답에 복사해 둔 그룹은 더 쓰지 않는다
--  * 뷰가 users."group"을 쓰므로 먼저 지우고 아래에서 다시 만든다.
--  * survey_responses."group"을 지우면 그 열을 쓰던 CHECK (phase = 'post' OR "group" = 'A')도 같이 지워진다.
-- ---------------------------------------------------------------------------
DROP VIEW match_message_counts;
ALTER TABLE survey_responses DROP COLUMN "group";
ALTER TABLE users DROP COLUMN "group";

-- 매칭별 메시지 수 (match_id 기준으로 조회). "group"은 이제 매칭의 study_group (미정이면 NULL)
--  initiator_is_mock : 가상 프로필이 연 방은 실험에서 뺀다
CREATE VIEW match_message_counts AS
SELECT
  r.id            AS match_id,
  r.initiator_id,
  r.partner_id,
  r.study_group   AS "group",
  u.is_mock       AS initiator_is_mock,
  r.mode,
  r.created_at,
  r.real_started_at,
  r.closed_at,
  r.persona_turns,
  count(m.id) FILTER (WHERE m.phase = 'real' AND m.sender_type = 'user')    AS real_message_count,
  count(m.id) FILTER (WHERE m.phase = 'persona' AND m.sender_type = 'user') AS persona_message_count
FROM chat_rooms r
JOIN users u ON u.id = r.initiator_id
LEFT JOIN messages m ON m.room_id = r.id
GROUP BY r.id, u.is_mock;

-- 설문 규칙 (017을 대신한다)
--  * 응답자는 그 매칭을 연 사람(initiator)이고, 가상 프로필이 아니어야 한다.
--  * 처음 3번의 매칭에서만 받는다.
--  * 사전 설문은 실제 대화를 요청하기 전에만 (토키 단계이고 real_requested_at이 없을 때).
--  * 사후 설문은 실제 대화에서 응답자가 직접 메시지를 3개 이상 보낸 뒤에만.
--  * 후속 설문은 B 매칭(토키와 대화)에서, 실제 대화 메시지가 10개 이상 오간 뒤에만.
CREATE OR REPLACE FUNCTION enforce_survey_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r chat_rooms%ROWTYPE;
  mock boolean;
  real_count integer;
  my_count integer;
BEGIN
  SELECT * INTO r FROM chat_rooms WHERE id = NEW.match_id;
  IF NEW.user_id <> r.initiator_id THEN
    RAISE EXCEPTION 'survey: only the match initiator answers' USING ERRCODE = 'check_violation';
  END IF;
  SELECT is_mock INTO mock FROM users WHERE id = NEW.user_id;
  IF mock THEN
    RAISE EXCEPTION 'survey: mock profiles are not surveyed' USING ERRCODE = 'check_violation';
  END IF;
  IF survey_match_index(NEW.match_id) >= 3 THEN
    RAISE EXCEPTION 'survey: only the first 3 matches are surveyed' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.phase = 'pre' AND (r.mode <> 'persona' OR r.real_requested_at IS NOT NULL) THEN
    RAISE EXCEPTION 'survey: pre survey must come before the real chat request' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.phase = 'followup' THEN
    SELECT real_message_count INTO real_count FROM match_message_counts WHERE match_id = NEW.match_id;
  END IF;
  -- 사후 설문은 응답자가 실제 대화에서 직접 보낸 메시지만 센다 (상대 메시지는 세지 않는다)
  IF NEW.phase = 'post' THEN
    SELECT count(*) INTO my_count FROM messages
    WHERE room_id = NEW.match_id AND phase = 'real' AND sender_type = 'user' AND sender_user_id = NEW.user_id;
    IF r.mode <> 'real' OR my_count < 3 THEN
      RAISE EXCEPTION 'survey: post survey needs 3 real messages from the respondent' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.phase = 'followup' THEN
    IF r.study_group IS DISTINCT FROM 'B' THEN
      RAISE EXCEPTION 'survey: follow-up is only for matches that talked with the toki' USING ERRCODE = 'check_violation';
    END IF;
    IF r.mode <> 'real' OR real_count < 10 THEN
      RAISE EXCEPTION 'survey: follow-up needs 10 real messages' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
