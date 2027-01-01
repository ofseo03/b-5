-- 023: 요청을 받은 사람(partner)도 설문에 답한다
--
-- 바뀐 점
--  * 이전(020): 설문은 그 매칭을 연 사람(initiator)만 답했다.
--  * 이제: 실제 대화 요청을 받은 사람도 같은 문항·같은 위치에서 답한다.
--    - 사전(pre)     : '수락'을 누를 때 (요청을 받은 뒤, 수락하기 직전)
--    - 사후(post)    : 실제 대화에서 응답자가 메시지를 3개 이상 보낸 뒤 (요청한 사람과 같다)
--    - 후속(followup): 받은 사람의 그룹이 B이고 실제 대화 메시지가 10개 이상 오간 뒤
--  * 받은 사람의 그룹은 본인의 행동으로 정해진다 (chat_rooms.partner_study_group). 요청한 사람의 그룹(study_group)과는 따로다.
--    - B: 수락하기 전에 요청한 사람의 AI 토키에게 말을 걸었다 (partner_persona_turns 0 → 1)
--    - A: 토키와 대화하지 않고 수락했다
--    - NULL: 아직 둘 다 하지 않았다 (미정). 한 번 정해지면 바뀌지 않는다
--  * 설문 대상 순번은 역할별로 따로 센다: 내가 연 처음 3번의 매칭(survey_match_index) +
--    내가 받은 처음 3번의 요청(survey_request_index). 한 사람이 최대 6번의 매칭에서 답한다.
--  * 이 마이그레이션 전에 이미 수락된 방은 받은 사람의 그룹이 NULL로 남는다 (채우지 않는다):
--    토키와 대화할 기회가 없었고 사전 설문도 받지 않았으므로, 받은 사람의 설문·통계에서 뺀다.
--
-- 같은 규칙이 백엔드(backend/src/domain/survey.ts, store/memoryStore.ts)와 프론트 데모(frontend/src/lib/survey.ts)에도 있다.

-- ---------------------------------------------------------------------------
-- 받은 사람의 실험 그룹
-- ---------------------------------------------------------------------------
ALTER TABLE chat_rooms ADD COLUMN partner_study_group text CHECK (partner_study_group IN ('A', 'B'));

-- 행동이 일어나는 순간 정한다: 토키에게 처음 말을 걸면 B, 토키 대화 없이 실제 대화로 넘어가면(수락) A.
-- partner_persona_turns는 메시지 트리거(022)가, mode는 start_real_chat()이 UPDATE로 바꾼다.
-- A는 '지금 수락했다'(persona → real)일 때만 정하므로, 이전에 이미 수락된 방은 NULL로 남는다.
CREATE FUNCTION set_partner_study_group() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.partner_study_group IS NOT NULL AND NEW.partner_study_group IS DISTINCT FROM OLD.partner_study_group THEN
    RAISE EXCEPTION 'study group is fixed once decided' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.partner_study_group IS NULL THEN
    IF NEW.partner_persona_turns > 0 THEN
      NEW.partner_study_group := 'B';  -- AI 대화 있음
    ELSIF OLD.mode = 'persona' AND NEW.mode = 'real' THEN
      NEW.partner_study_group := 'A';  -- AI 대화 없이 수락
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER chat_rooms_partner_study_group
  BEFORE UPDATE ON chat_rooms
  FOR EACH ROW EXECUTE FUNCTION set_partner_study_group();

-- 이 방이 partner가 받은 몇 번째 실제 대화 요청인지 (0부터, 닫힌 방도 센다). 아직 요청이 없으면 NULL
CREATE FUNCTION survey_request_index(p_match_id uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE WHEN r.real_requested_at IS NOT NULL THEN (
    SELECT count(*)::integer
    FROM chat_rooms o
    WHERE o.partner_id = r.partner_id
      AND o.real_requested_at IS NOT NULL
      AND (o.real_requested_at, o.id) < (r.real_requested_at, r.id)
  ) END
  FROM chat_rooms r
  WHERE r.id = p_match_id
$$;

-- ---------------------------------------------------------------------------
-- 설문 규칙 (020을 대신한다)
--  * 응답자는 그 매칭의 두 사람 중 하나이고, 가상 프로필이 아니어야 한다. 가상 프로필이 연 매칭은 받지 않는다.
--  * 연 사람은 처음 3번의 매칭에서, 받은 사람은 처음 3번의 받은 요청에서만 받는다.
--  * 사전 설문: 연 사람은 실제 대화를 요청하기 전에만, 받은 사람은 요청을 받은 뒤 수락하기 전에만.
--  * 사후 설문은 실제 대화에서 응답자가 직접 메시지를 3개 이상 보낸 뒤에만.
--  * 후속 설문은 응답자의 그룹이 B이고(토키와 대화), 실제 대화 메시지가 10개 이상 오간 뒤에만.
--  * 실제 대화가 시작됐는데 응답자의 그룹이 없는 방(이 기능 전에 수락된 방의 받은 사람)은 사후·후속을 받지 않는다.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION enforce_survey_rules() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  r chat_rooms%ROWTYPE;
  is_partner boolean;
  my_group text;
  real_count integer;
  my_count integer;
BEGIN
  SELECT * INTO r FROM chat_rooms WHERE id = NEW.match_id;
  IF NEW.user_id = r.initiator_id THEN
    is_partner := false;
    my_group := r.study_group;
  ELSIF NEW.user_id = r.partner_id THEN
    is_partner := true;
    my_group := r.partner_study_group;
  ELSE
    RAISE EXCEPTION 'survey: only the two people in the match answer' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM users WHERE id IN (NEW.user_id, r.initiator_id) AND is_mock) THEN
    RAISE EXCEPTION 'survey: mock profiles are not surveyed' USING ERRCODE = 'check_violation';
  END IF;
  IF is_partner THEN
    IF r.real_requested_at IS NULL THEN
      RAISE EXCEPTION 'survey: the recipient answers only after a real chat request' USING ERRCODE = 'check_violation';
    END IF;
    IF survey_request_index(NEW.match_id) >= 3 THEN
      RAISE EXCEPTION 'survey: only the first 3 received requests are surveyed' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.phase = 'pre' AND r.mode <> 'persona' THEN
      RAISE EXCEPTION 'survey: pre survey must come before accepting the request' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF survey_match_index(NEW.match_id) >= 3 THEN
      RAISE EXCEPTION 'survey: only the first 3 matches are surveyed' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.phase = 'pre' AND (r.mode <> 'persona' OR r.real_requested_at IS NOT NULL) THEN
      RAISE EXCEPTION 'survey: pre survey must come before the real chat request' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- 사후 설문은 응답자가 실제 대화에서 직접 보낸 메시지만 센다 (상대 메시지는 세지 않는다)
  IF NEW.phase = 'post' THEN
    SELECT count(*) INTO my_count FROM messages
    WHERE room_id = NEW.match_id AND phase = 'real' AND sender_type = 'user' AND sender_user_id = NEW.user_id;
    IF r.mode <> 'real' OR my_group IS NULL OR my_count < 3 THEN
      RAISE EXCEPTION 'survey: post survey needs 3 real messages from the respondent' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.phase = 'followup' THEN
    IF my_group IS DISTINCT FROM 'B' THEN
      RAISE EXCEPTION 'survey: follow-up is only for matches that talked with the toki' USING ERRCODE = 'check_violation';
    END IF;
    SELECT real_message_count INTO real_count FROM match_message_counts WHERE match_id = NEW.match_id;
    IF r.mode <> 'real' OR real_count < 10 THEN
      RAISE EXCEPTION 'survey: follow-up needs 10 real messages' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------------
-- 매칭별 메시지 수: 받은 사람 쪽 통계에 쓰는 열을 뒤에 덧붙인다
--  partner_group     : 받은 사람의 그룹 (partner_study_group)
--  partner_is_mock   : 가상 프로필이 받은 요청은 받은 사람 통계에서 뺀다
--  real_requested_at : 받은 사람에게는 요청을 받은 때가 매칭의 시작이다
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW match_message_counts AS
SELECT
  r.id            AS match_id,
  r.initiator_id,
  r.partner_id,
  r.study_group   AS "group",
  r.mode,
  r.created_at,
  r.real_started_at,
  r.closed_at,
  r.persona_turns,
  count(m.id) FILTER (WHERE m.phase = 'real' AND m.sender_type = 'user')    AS real_message_count,
  count(m.id) FILTER (WHERE m.phase = 'persona' AND m.sender_type = 'user' AND m.sender_user_id = r.initiator_id) AS persona_message_count,
  u.is_mock       AS initiator_is_mock,
  r.partner_persona_turns,
  r.partner_study_group AS partner_group,
  p.is_mock       AS partner_is_mock,
  r.real_requested_at
FROM chat_rooms r
JOIN users u ON u.id = r.initiator_id
JOIN users p ON p.id = r.partner_id
LEFT JOIN messages m ON m.room_id = r.id
GROUP BY r.id, u.is_mock, p.is_mock;

CREATE INDEX chat_rooms_partner_request_idx ON public.chat_rooms(partner_id, real_requested_at, id) WHERE real_requested_at IS NOT NULL;
