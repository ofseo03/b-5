-- 013: 대화를 보고 수락하기
--
--  실제 대화를 요청받은 사람(partner)은 요청한 사람이 내 AI 페르소나와 나눈 대화를 먼저 보고
--  수락할지 거절할지 정한다. 공개 규칙을 바꾼다:
--    * initiator: 모든 메시지 (그대로)
--    * partner: 요청을 받은 뒤부터 (real_requested_at IS NOT NULL) 볼 수 있다. 요청 전에는 아무것도 볼 수 없다
--    * audience_id가 있는 안내는 그 사람에게만 (그대로)
CREATE OR REPLACE FUNCTION visible_messages(p_room_id uuid, p_viewer_id uuid)
RETURNS SETOF messages LANGUAGE sql STABLE AS $$
  SELECT m.*
  FROM messages m
  JOIN chat_rooms r ON r.id = m.room_id
  WHERE m.room_id = p_room_id
    AND p_viewer_id IN (r.initiator_id, r.partner_id)
    AND (m.audience_id IS NULL OR m.audience_id = p_viewer_id)
    AND (p_viewer_id = r.initiator_id OR r.mode = 'real' OR r.real_requested_at IS NOT NULL)
  ORDER BY m.id;
$$;
