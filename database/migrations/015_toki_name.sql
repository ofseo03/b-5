-- 015: 서비스 이름을 '똑똑'으로, AI 페르소나를 '토키'로 부른다
--  실제 대화 전환 알림 문구만 바꾼다. 동작은 005와 같다.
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
          '🔔 지금부터 실제 상대와의 대화예요. 위의 AI 토키 대화는 이제 두 사람 모두 볼 수 있어요.');
  RETURN r;
END $$;
