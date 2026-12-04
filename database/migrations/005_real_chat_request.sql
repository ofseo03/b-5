-- 005: 실제 대화 요청 · 수락
--
--  '대화하기'는 이제 바로 전환하지 않고 요청을 보낸다.
--  * initiator(상대 페르소나와 대화한 사람)가 요청한다: request_real_chat()
--  * partner(페르소나의 주인)가 수락하면 같은 방에서 실제 대화가 시작된다: start_real_chat()
--  * partner가 거절하면 방을 닫는다 (closed_by = partner). 별도 상태 없이 기존 방 닫기를 쓴다.
--  수락 전까지 partner는 메시지를 볼 수 없다 (visible_messages는 그대로).
--  → 013에서 바뀜: 요청을 받은 partner는 수락 전에도 페르소나 대화를 볼 수 있다.

ALTER TABLE chat_rooms ADD COLUMN real_requested_at timestamptz;

-- 이미 실제 대화로 넘어간 방은 그때 요청·수락된 것으로 본다
UPDATE chat_rooms SET real_requested_at = coalesce(real_started_at, now()) WHERE mode = 'real';

ALTER TABLE chat_rooms
  ADD CONSTRAINT chat_rooms_real_needs_request CHECK (mode <> 'real' OR real_requested_at IS NOT NULL);

-- 요청: initiator만, 열린 방에서. 이미 요청했으면 그대로 돌려준다
CREATE FUNCTION request_real_chat(p_room_id uuid, p_user_id uuid) RETURNS chat_rooms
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
  IF p_user_id <> r.initiator_id THEN
    RAISE EXCEPTION 'only the initiator requests real chat' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF r.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'room is closed' USING ERRCODE = 'check_violation';
  END IF;
  IF r.real_requested_at IS NOT NULL THEN
    RETURN r;
  END IF;
  UPDATE chat_rooms SET real_requested_at = now() WHERE id = p_room_id RETURNING * INTO r;
  RETURN r;
END $$;

-- 수락: partner만, 요청이 있을 때. 같은 방에서 실제 대화로 전환하고 전환 알림을 남긴다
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
          '🔔 지금부터 실제 상대와의 대화예요. 위의 AI 페르소나 대화는 이제 두 사람 모두 볼 수 있어요.');
  RETURN r;
END $$;
