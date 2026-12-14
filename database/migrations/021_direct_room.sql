-- 021: 토키 대화 없이 바로 요청한 방 표시 (설문 실험 B그룹)
--
--  B그룹(비교군)은 프로필만 보고 같은 방에서 바로 실제 대화를 요청한다. 이 방에는 토키 대화가 없는데,
--  요청을 받은 사람 화면과 전환 알림은 "AI 토키와 나눈 대화"가 있는 것처럼 안내했다.
--  방을 만들 때 그 방이 '바로 요청한 방'인지 적어 두고(chat_rooms.direct), 안내를 나눈다.
--  방을 연 사람의 지금 그룹이 아니라 방을 만들 때의 흐름을 따른다 (나중에 그룹이 채워져도 열려 있던 방은 그대로).
ALTER TABLE chat_rooms ADD COLUMN direct boolean NOT NULL DEFAULT false;

-- 이미 있는 방: B그룹이 연 방은 바로 요청한 방이다 (토키와 대화한 적이 없는 방만)
UPDATE chat_rooms r SET direct = true
  FROM users u
 WHERE u.id = r.initiator_id AND u."group" = 'B' AND r.persona_turns = 0;

-- 바로 요청한 방에서는 토키에게 말을 걸 수 없다 (백엔드 403 toki_unavailable과 같은 규칙)
ALTER TABLE chat_rooms ADD CONSTRAINT chat_rooms_direct_no_toki CHECK (NOT direct OR persona_turns = 0);

-- 수락: 전환 알림을 방의 흐름에 맞춘다 (나머지는 015와 같다)
CREATE OR REPLACE FUNCTION start_real_chat(p_room_id uuid, p_user_id uuid) RETURNS chat_rooms
LANGUAGE plpgsql AS $$
DECLARE
  r chat_rooms%ROWTYPE;
BEGIN
  SELECT * INTO r FROM chat_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'room not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF p_user_id NOT IN (r.initiator_id, r.partner_id) THEN
    RAISE EXCEPTION 'not a room member' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF r.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'room is closed' USING ERRCODE = 'check_violation';
  END IF;
  IF r.mode = 'real' THEN
    RETURN r;
  END IF;
  IF p_user_id <> r.partner_id THEN
    RAISE EXCEPTION 'only the partner accepts real chat' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF r.real_requested_at IS NULL THEN
    RAISE EXCEPTION 'real chat was not requested' USING ERRCODE = 'check_violation';
  END IF;

  UPDATE chat_rooms SET mode = 'real', real_started_at = now()
  WHERE id = p_room_id RETURNING * INTO r;

  INSERT INTO messages (room_id, sender_type, phase, kind, body)
  VALUES (p_room_id, 'system', 'real', 'transition',
          CASE WHEN r.direct
            THEN '🔔 지금부터 실제 상대와의 대화예요. 서로 프로필만 보고 시작하는 대화예요.'
            ELSE '🔔 지금부터 실제 상대와의 대화예요. 위의 AI 토키 대화는 이제 두 사람 모두 볼 수 있어요.'
          END);
  RETURN r;
END $$;
