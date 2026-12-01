-- 002: 닉네임+비밀번호 로그인, 페르소나 카드 5섹션 구조
--
-- 백엔드 변경에 맞춘 스키마:
--  * 로그인 도입: users에 password_hash (scrypt), 닉네임은 로그인 ID이므로 고유해야 한다.
--    기존 사용자/가상 프로필(is_mock)의 password_hash는 NULL = 로그인 대상이 아니다.
--  * 페르소나 카드가 5섹션(취미·성격·말투·가치관·이상형)으로 바뀌었다.
--    tone_style, interests 컬럼은 카드에서 제거되어 삭제한다. 매칭은 hobbies+values로.

-- ---------------------------------------------------------------------------
-- users: 로그인
-- ---------------------------------------------------------------------------
ALTER TABLE users ADD COLUMN password_hash text;

-- 닉네임 고유 (로그인 ID). 삭제되지 않은 사용자에만 적용.
CREATE UNIQUE INDEX users_nickname_unique ON users (btrim(nickname)) WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- personas: 카드 5섹션 구조
-- ---------------------------------------------------------------------------
DROP INDEX IF EXISTS personas_interests_gin;

ALTER TABLE personas DROP COLUMN tone_style;
ALTER TABLE personas DROP COLUMN interests;

-- 이상형 섹션 ("마음 맞는 사람과 보내고 싶은 하루" 서술)
ALTER TABLE personas ADD COLUMN ideal text NOT NULL DEFAULT '';

CREATE INDEX personas_hobbies_gin ON personas USING gin (hobbies);

-- ---------------------------------------------------------------------------

-- 추천: 매칭 키워드를 hobbies+values로 갱신 (interests 컬럼 삭제 반영)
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
