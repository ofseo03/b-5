-- 021: 탈퇴는 '삭제됨' 표시만 한다
--
--  지금까지는 users 행을 지워서(ON DELETE CASCADE) 상대와 나눈 대화방·메시지·설문 응답까지 함께 사라졌고,
--  신고 기록은 대상이 비었다(SET NULL). 상대 쪽 기록과 실험 자료를 남기도록 탈퇴 방식을 바꾼다.
--
--  delete_account(user_id):
--   * users.deleted_at을 채우고 비밀번호를 비운다 (로그인 불가). 세션 버전도 올려 남은 토큰을 막는다.
--     닉네임은 그대로 두지만 users_nickname_unique가 deleted_at IS NULL 조건이라 다른 사람이 다시 쓸 수 있다.
--   * 본인 것만 지운다: 토키 카드·가입 답변·구체화 대화·온보딩 초안·스와이프·하루 넘긴 수·내가 한 차단.
--   * 열려 있던 대화방은 본인이 닫은 것으로 닫는다 (closed_by). 닫은 방들을 돌려준다 (백엔드가 상대에게 알린다).
--   * 대화방·메시지·설문 응답·신고·조정 플래그는 남는다. 닫힌 방은 API로 볼 수 없다.
--     설문 대상 순번(survey_match_index)도 방이 남아 있어 달라지지 않는다.
--  가상 프로필(is_mock)과 이미 탈퇴한 계정에는 아무것도 하지 않는다.
CREATE FUNCTION delete_account(p_user_id uuid) RETURNS SETOF chat_rooms
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE users
     SET deleted_at = now(), password_hash = NULL, session_version = session_version + 1
   WHERE id = p_user_id AND NOT is_mock AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  DELETE FROM onboarding_drafts WHERE user_id = p_user_id;
  DELETE FROM personas WHERE user_id = p_user_id;          -- 구체화 대화(persona_refinements)도 함께
  DELETE FROM persona_answers WHERE user_id = p_user_id;
  DELETE FROM swipes WHERE swiper_id = p_user_id OR target_id = p_user_id;
  DELETE FROM daily_swipes WHERE user_id = p_user_id;
  DELETE FROM blocks WHERE blocker_id = p_user_id;

  RETURN QUERY
    UPDATE chat_rooms SET closed_at = now(), closed_by = p_user_id
     WHERE closed_at IS NULL AND p_user_id IN (initiator_id, partner_id)
    RETURNING *;
END $$;
