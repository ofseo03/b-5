-- 003: 신고 · 차단
--
--  * blocks: A가 B를 차단하면 두 사람은 서로의 추천에 나오지 않고, 새 방을 열 수 없다.
--    차단하는 순간 두 사람 사이의 열린 방은 닫힌다 (차단한 사람이 닫은 것으로 기록).
--  * reports: 신고 사유와 내용(선택, 300자)을 남긴다. 신고하면 백엔드가 차단도 함께 한다.
--    검토 화면은 아직 없다. status로 처리 상태만 둔다.

-- ---------------------------------------------------------------------------
-- 차단
-- ---------------------------------------------------------------------------
CREATE TABLE blocks (
  blocker_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

CREATE INDEX blocks_blocked_idx ON blocks (blocked_id);

-- 두 사람 중 누구라도 상대를 차단했는지
CREATE FUNCTION is_blocked(a uuid, b uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM blocks
    WHERE (blocker_id = a AND blocked_id = b) OR (blocker_id = b AND blocked_id = a)
  );
$$;

-- 차단하면 두 사람 사이의 열린 방을 닫는다
CREATE FUNCTION close_rooms_on_block() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE chat_rooms
     SET closed_at = now(), closed_by = NEW.blocker_id
   WHERE closed_at IS NULL
     AND least(initiator_id, partner_id) = least(NEW.blocker_id, NEW.blocked_id)
     AND greatest(initiator_id, partner_id) = greatest(NEW.blocker_id, NEW.blocked_id);
  RETURN NEW;
END;
$$;

CREATE TRIGGER blocks_close_rooms
  AFTER INSERT ON blocks
  FOR EACH ROW EXECUTE FUNCTION close_rooms_on_block();

-- 차단한 사이에는 새 방을 열 수 없다
CREATE FUNCTION forbid_room_when_blocked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF is_blocked(NEW.initiator_id, NEW.partner_id) THEN
    RAISE EXCEPTION 'users have blocked each other' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER chat_rooms_forbid_when_blocked
  BEFORE INSERT ON chat_rooms
  FOR EACH ROW EXECUTE FUNCTION forbid_room_when_blocked();

-- ---------------------------------------------------------------------------
-- 신고
-- ---------------------------------------------------------------------------
CREATE TABLE reports (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- 계정을 지워도 신고 기록은 남긴다
  reporter_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  target_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  room_id      uuid REFERENCES chat_rooms(id) ON DELETE SET NULL,
  reason       text NOT NULL CHECK (reason IN ('abuse', 'sexual', 'personal_info', 'money', 'fake', 'other')),
  detail       varchar(300) NOT NULL DEFAULT '',
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'dismissed')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (reporter_id IS NULL OR target_id IS NULL OR reporter_id <> target_id)
);

CREATE INDEX reports_open_idx ON reports (created_at) WHERE status = 'open';
CREATE INDEX reports_target_idx ON reports (target_id);

-- ---------------------------------------------------------------------------
-- 추천: 차단한 사이는 서로 나오지 않는다
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION recommend_profiles(p_user_id uuid, p_limit integer DEFAULT 20)
RETURNS TABLE (
  user_id    uuid,
  nickname   varchar,
  animal     text,
  intro      varchar,
  score      integer,
  common     text[],
  different  text[]
) LANGUAGE sql STABLE AS $$
  WITH me AS (
    SELECT array_cat(hobbies, "values") kw FROM personas WHERE user_id = p_user_id
  )
  SELECT u.id, u.nickname, u.animal, p.intro,
         keyword_match_score(me.kw, array_cat(p.hobbies, p."values")) AS score,
         ARRAY(SELECT k FROM unnest(array_cat(p.hobbies, p."values")) k WHERE k = ANY (me.kw)) AS common,
         ARRAY(SELECT k FROM unnest(array_cat(p.hobbies, p."values")) k WHERE NOT k = ANY (me.kw)) AS different
  FROM users u
  JOIN personas p ON p.user_id = u.id
  CROSS JOIN me
  WHERE u.id <> p_user_id
    AND u.deleted_at IS NULL
    AND NOT is_blocked(p_user_id, u.id)
    AND NOT EXISTS (SELECT 1 FROM swipes s WHERE s.swiper_id = p_user_id AND s.target_id = u.id)
    AND NOT EXISTS (
      SELECT 1 FROM chat_rooms r
      WHERE r.closed_at IS NULL
        AND least(r.initiator_id, r.partner_id) = least(p_user_id, u.id)
        AND greatest(r.initiator_id, r.partner_id) = greatest(p_user_id, u.id)
    )
  ORDER BY score DESC, cardinality(ARRAY(SELECT k FROM unnest(array_cat(p.hobbies, p."values")) k WHERE k = ANY (me.kw))) DESC, u.created_at
  LIMIT p_limit;
$$;
