-- 022: 요청을 받은 사람도 요청한 사람의 AI 토키와 대화한다
--
--  지금까지는 Yes를 누른 사람(initiator)만 상대(partner)의 AI 토키와 대화했다.
--  이제 실제 대화를 요청받은 사람(partner)도, 수락·거절을 정하기 전에 요청한 사람(initiator)의 AI 토키와 대화해 볼 수 있다.
--  한 방에 토키 대화가 둘 생긴다:
--    * initiator의 토키 대화: initiator ↔ partner의 토키 (지금까지의 대화, persona_turns)
--    * partner의 토키 대화  : partner ↔ initiator의 토키 (새로 생김, partner_persona_turns)
--
--  규칙
--   * partner는 실제 대화를 요청받은 뒤부터(real_requested_at) 말할 수 있다. 횟수 한도는 같다 (최대 8회, 따로 센다).
--   * 어느 토키가 한 말인지 메시지에 적는다 (messages.persona_user_id = 그 토키의 주인).
--   * 공개 규칙: partner의 토키 대화는 수락해 실제 대화가 시작되기 전까지 partner만 본다 (initiator의 토키 대화가 요청 전까지 본인만 보는 것과 같다).
--     실제 대화가 시작되면 두 대화 모두 두 사람이 본다.
--   * 설문 실험 그룹(study_group)은 그대로 initiator의 행동(persona_turns, real_requested_at)으로만 정해진다.
--
--  같은 규칙이 백엔드(backend/src/store/memoryStore.ts, domain/visibility.ts)와 프론트 데모(frontend/src/lib/chatRoom.ts, api/local.ts)에도 있다.

-- ---------------------------------------------------------------------------
-- partner가 initiator의 토키에게 보낸 메시지 수
-- ---------------------------------------------------------------------------
ALTER TABLE chat_rooms
  ADD COLUMN partner_persona_turns smallint NOT NULL DEFAULT 0 CHECK (partner_persona_turns BETWEEN 0 AND 8);

-- ---------------------------------------------------------------------------
-- 어느 토키가 한 말인지 (토키 말에만 적는다)
--  토키의 주인은 방의 두 사람 중 하나라서, 그 사람이 지워지면 방과 함께 메시지도 지워진다 (ON DELETE CASCADE).
-- ---------------------------------------------------------------------------
ALTER TABLE messages ADD COLUMN persona_user_id uuid REFERENCES users(id) ON DELETE CASCADE;

-- 지금까지의 토키 말은 모두 partner의 토키가 한 말이다.
-- 메시지는 수정할 수 없으므로(messages_append_only) 이 한 번만 트리거를 끄고 채운다 (마이그레이션은 한 트랜잭션).
ALTER TABLE messages DISABLE TRIGGER messages_append_only;
UPDATE messages m SET persona_user_id = r.partner_id
  FROM chat_rooms r
 WHERE r.id = m.room_id AND m.sender_type = 'persona';
ALTER TABLE messages ENABLE TRIGGER messages_append_only;

ALTER TABLE messages
  ADD CONSTRAINT messages_persona_owner CHECK ((sender_type = 'persona') = (persona_user_id IS NOT NULL));

-- ---------------------------------------------------------------------------
-- 메시지 규칙 (019를 대신한다)
--  * 닫힌 방에는 쓸 수 없다.
--  * 토키 단계: initiator는 partner의 토키와, partner는 요청받은 뒤 initiator의 토키와 말한다. 각자 최대 8회.
--    토키 말에 주인을 적지 않으면 partner의 토키로 본다 (지금까지의 유일한 경우).
--    initiator의 토키는 실제 대화를 요청한 뒤에만 말한다.
--  * 실제 대화 단계: 방의 두 사람만 말할 수 있다. 토키는 말하지 않는다.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION enforce_message_rules() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  r chat_rooms%ROWTYPE;
BEGIN
  SELECT * INTO r FROM chat_rooms WHERE id = NEW.room_id FOR UPDATE;

  IF r.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'room is closed' USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.sender_type = 'persona' THEN
    NEW.persona_user_id := coalesce(NEW.persona_user_id, r.partner_id);
    IF NEW.persona_user_id NOT IN (r.initiator_id, r.partner_id) THEN
      RAISE EXCEPTION 'the persona must belong to a room member (1:1 only)' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.phase = 'persona' THEN
    IF r.mode <> 'persona' THEN
      RAISE EXCEPTION 'persona phase is over for this room' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.sender_type = 'user' THEN
      IF NEW.sender_user_id = r.initiator_id THEN
        IF r.persona_turns >= 8 THEN
          RAISE EXCEPTION 'persona chat is limited to 8 turns' USING ERRCODE = 'check_violation';
        END IF;
        UPDATE chat_rooms SET persona_turns = persona_turns + 1 WHERE id = r.id;
      ELSIF NEW.sender_user_id = r.partner_id THEN
        IF r.real_requested_at IS NULL THEN
          RAISE EXCEPTION 'only the initiator talks to the persona before a real chat request' USING ERRCODE = 'check_violation';
        END IF;
        IF r.partner_persona_turns >= 8 THEN
          RAISE EXCEPTION 'persona chat is limited to 8 turns' USING ERRCODE = 'check_violation';
        END IF;
        UPDATE chat_rooms SET partner_persona_turns = partner_persona_turns + 1 WHERE id = r.id;
      ELSE
        RAISE EXCEPTION 'only the two members can talk (1:1 only)' USING ERRCODE = 'check_violation';
      END IF;
    ELSIF NEW.sender_type = 'persona' AND NEW.persona_user_id = r.initiator_id AND r.real_requested_at IS NULL THEN
      RAISE EXCEPTION 'the persona of the initiator speaks only after a real chat request' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF r.mode <> 'real' THEN
      RAISE EXCEPTION 'real chat has not started' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.sender_type = 'persona' THEN
      RAISE EXCEPTION 'personas do not speak in real chat' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.sender_type = 'user' AND NEW.sender_user_id NOT IN (r.initiator_id, r.partner_id) THEN
      RAISE EXCEPTION 'only the two members can talk (1:1 only)' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.audience_id IS NOT NULL AND NEW.audience_id NOT IN (r.initiator_id, r.partner_id) THEN
    RAISE EXCEPTION 'audience must be a room member' USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------------
-- 대화 공개 규칙 (013을 대신한다)
--  * audience_id가 있는 안내는 그 사람에게만 (그대로)
--  * 실제 대화가 시작된 뒤에는 두 사람 모두 모든 메시지를 본다 (그대로)
--  * 그전에는 토키 대화마다 다르다:
--    - partner의 토키 대화(partner가 한 말, initiator의 토키가 한 말): partner만 본다
--    - 그 밖의 메시지(initiator의 토키 대화): initiator는 언제나, partner는 실제 대화를 요청받은 뒤부터 본다
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION visible_messages(p_room_id uuid, p_viewer_id uuid)
RETURNS SETOF messages LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT m.*
  FROM messages m
  JOIN chat_rooms r ON r.id = m.room_id
  WHERE m.room_id = p_room_id
    AND p_viewer_id IN (r.initiator_id, r.partner_id)
    AND (m.audience_id IS NULL OR m.audience_id = p_viewer_id)
    AND (
      r.mode = 'real'
      OR CASE
           WHEN m.phase = 'persona'
                AND ((m.sender_type = 'user' AND m.sender_user_id = r.partner_id)
                     OR (m.sender_type = 'persona' AND m.persona_user_id = r.initiator_id))
             THEN p_viewer_id = r.partner_id
           ELSE p_viewer_id = r.initiator_id OR r.real_requested_at IS NOT NULL
         END
    )
  ORDER BY m.id;
$$;

-- ---------------------------------------------------------------------------
-- 매칭별 메시지 수: 토키에게 보낸 메시지 수(persona_message_count)는 지금처럼 initiator가 보낸 것만 센다
-- (= persona_turns). partner가 initiator의 토키에게 보낸 수는 partner_persona_turns로 따로 본다.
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
  r.partner_persona_turns
FROM chat_rooms r
JOIN users u ON u.id = r.initiator_id
LEFT JOIN messages m ON m.room_id = r.id
GROUP BY r.id, u.is_mock;

CREATE INDEX messages_persona_user_id_idx ON public.messages(persona_user_id);
