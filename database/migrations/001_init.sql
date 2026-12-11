-- B-Five 초기 스키마 (PostgreSQL 16)
--
-- 원칙
--  * 페르소나 학습에 필요한 정보만 저장한다. 실명·연락처·이메일·주소·생년월일·위치 컬럼은 만들지 않는다.
--  * 채팅방은 구조적으로 1:1이다. 멤버 테이블 없이 두 사용자 컬럼만 둔다 (그룹·제3자 참여 불가).
--  * 대화 공개 규칙은 DB 함수 visible_messages()로 강제한다.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- 사용자 (익명)
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nickname    varchar(10) NOT NULL CHECK (char_length(btrim(nickname)) BETWEEN 2 AND 10),
  animal      text NOT NULL CHECK (animal IN ('cat','dog','rabbit','fox','bear','penguin','hamster','otter')),
  is_mock     boolean NOT NULL DEFAULT false,   -- 테스트용 가상 프로필 여부
  created_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

-- ---------------------------------------------------------------------------
-- 가입 질문 답변 (반구조화: 선택지 + 자유 서술, 꼬리 질문 한도는 017에서 질문마다 1개로 바뀜)
-- ---------------------------------------------------------------------------
CREATE TABLE persona_answers (
  id            bigserial PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id   text NOT NULL,
  parent_id     text,                         -- 꼬리 질문이면 원 질문 id
  choice_ids    text[] NOT NULL DEFAULT '{}',
  answer_text   varchar(200) NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, question_id)
);

CREATE FUNCTION enforce_follow_up_limit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL AND (
    SELECT count(*) FROM persona_answers
    WHERE user_id = NEW.user_id AND parent_id IS NOT NULL AND question_id <> NEW.question_id
  ) >= 2 THEN
    RAISE EXCEPTION 'follow-up questions are limited to 2 per user' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER persona_answers_follow_up_limit
  BEFORE INSERT OR UPDATE ON persona_answers
  FOR EACH ROW EXECUTE FUNCTION enforce_follow_up_limit();

-- ---------------------------------------------------------------------------
-- 페르소나 카드 (고정 형식: 성격 · 말투 · 취미) + 매칭 키워드
-- ---------------------------------------------------------------------------
CREATE TABLE personas (
  user_id      uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  personality  text[] NOT NULL CHECK (cardinality(personality) BETWEEN 1 AND 5),
  tone         text NOT NULL,
  tone_style   text NOT NULL CHECK (tone_style IN ('warm','calm','playful','polite')),
  hobbies      text[] NOT NULL DEFAULT '{}',
  interests    text[] NOT NULL DEFAULT '{}',
  "values"     text[] NOT NULL DEFAULT '{}',
  intro        varchar(100),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  -- 단정적 성향 문구 금지 ("당신은 ○○형입니다")
  CONSTRAINT personas_no_assertive_label CHECK (
    (array_to_string(personality, ' ') || ' ' || tone) !~ '당신은\s?\S*\s?(형|타입|유형)(입니다|이에요|예요)'
  )
);

CREATE INDEX personas_interests_gin ON personas USING gin (interests);
CREATE INDEX personas_values_gin    ON personas USING gin ("values");

-- ---------------------------------------------------------------------------
-- 스와이프 (Yes / No)
-- ---------------------------------------------------------------------------
CREATE TABLE swipes (
  swiper_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  liked       boolean NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (swiper_id, target_id),
  CHECK (swiper_id <> target_id)
);

-- ---------------------------------------------------------------------------
-- 채팅방 (1:1 고정) — 페르소나 모의 대화와 실제 대화가 같은 방에서 이어진다
-- ---------------------------------------------------------------------------
CREATE TABLE chat_rooms (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  initiator_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,  -- 상대 AI 페르소나와 대화를 시작한 사람
  partner_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,  -- 페르소나의 주인 (실제 상대)
  mode             text NOT NULL DEFAULT 'persona' CHECK (mode IN ('persona','real')),
  persona_turns    smallint NOT NULL DEFAULT 0 CHECK (persona_turns BETWEEN 0 AND 5),
  real_started_at  timestamptz,
  closed_at        timestamptz,
  closed_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (initiator_id <> partner_id),
  CHECK ((mode = 'real') = (real_started_at IS NOT NULL))
);

-- 같은 두 사람 사이에는 열린 방이 하나만
CREATE UNIQUE INDEX chat_rooms_one_open_pair
  ON chat_rooms (least(initiator_id, partner_id), greatest(initiator_id, partner_id))
  WHERE closed_at IS NULL;

-- 실제 대화로 바뀐 방은 다시 페르소나 모드로 돌아가지 않는다
CREATE FUNCTION forbid_mode_rollback() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.mode = 'real' AND NEW.mode = 'persona' THEN
    RAISE EXCEPTION 'a room cannot go back to persona mode' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER chat_rooms_forbid_mode_rollback
  BEFORE UPDATE ON chat_rooms
  FOR EACH ROW EXECUTE FUNCTION forbid_mode_rollback();

-- ---------------------------------------------------------------------------
-- 메시지
-- ---------------------------------------------------------------------------
CREATE TABLE messages (
  id              bigserial PRIMARY KEY,
  room_id         uuid NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  sender_type     text NOT NULL CHECK (sender_type IN ('user','persona','system')),
  sender_user_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  phase           text NOT NULL CHECK (phase IN ('persona','real')),
  kind            text CHECK (kind IN ('notice','role','transition')),
  -- 특정 사용자에게만 보이는 안내 (역할 안내 등). NULL이면 공개 규칙을 따른다.
  audience_id     uuid REFERENCES users(id) ON DELETE CASCADE,
  body            varchar(1000) NOT NULL CHECK (char_length(btrim(body)) > 0),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((sender_type = 'user') = (sender_user_id IS NOT NULL)),
  CHECK ((sender_type = 'system') OR kind IS NULL)
);

CREATE INDEX messages_room_created ON messages (room_id, id);

-- 메시지 규칙
--  * 닫힌 방에는 쓸 수 없다.
--  * 페르소나 단계: initiator만 말할 수 있고, 최대 5회. 실제 대화가 시작되면 페르소나 단계 메시지는 더 쓸 수 없다.
--  * 실제 대화 단계: 방의 두 사람만 말할 수 있다.
CREATE FUNCTION enforce_message_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r chat_rooms%ROWTYPE;
BEGIN
  SELECT * INTO r FROM chat_rooms WHERE id = NEW.room_id FOR UPDATE;

  IF r.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'room is closed' USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.phase = 'persona' THEN
    IF r.mode <> 'persona' THEN
      RAISE EXCEPTION 'persona phase is over for this room' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.sender_type = 'user' THEN
      IF NEW.sender_user_id <> r.initiator_id THEN
        RAISE EXCEPTION 'only the initiator talks to the persona' USING ERRCODE = 'check_violation';
      END IF;
      IF r.persona_turns >= 5 THEN
        RAISE EXCEPTION 'persona chat is limited to 5 turns' USING ERRCODE = 'check_violation';
      END IF;
      UPDATE chat_rooms SET persona_turns = persona_turns + 1 WHERE id = r.id;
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

CREATE TRIGGER messages_rules
  BEFORE INSERT ON messages
  FOR EACH ROW EXECUTE FUNCTION enforce_message_rules();

-- 메시지는 수정·삭제하지 않는다 (방 나가기는 closed_at으로 처리)
CREATE FUNCTION forbid_message_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'messages are append-only' USING ERRCODE = 'check_violation';
END $$;

CREATE TRIGGER messages_append_only
  BEFORE UPDATE ON messages
  FOR EACH ROW EXECUTE FUNCTION forbid_message_update();

-- ---------------------------------------------------------------------------
-- 실제 대화 전환 (같은 방 유지)
-- ---------------------------------------------------------------------------
CREATE FUNCTION start_real_chat(p_room_id uuid, p_user_id uuid) RETURNS chat_rooms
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

  UPDATE chat_rooms SET mode = 'real', real_started_at = now()
  WHERE id = p_room_id RETURNING * INTO r;

  INSERT INTO messages (room_id, sender_type, phase, kind, body)
  VALUES (p_room_id, 'system', 'real', 'transition',
          '🔔 지금부터 실제 상대와의 대화예요. 위의 AI 페르소나 대화는 이제 두 사람 모두 볼 수 있어요.');
  RETURN r;
END $$;

-- ---------------------------------------------------------------------------
-- 대화 공개 규칙
--  * initiator: 모든 메시지 (자기에게 온 안내 포함)
--  * partner  : 실제 대화가 시작되기 전에는 아무것도 볼 수 없다.
--               시작된 후에는 페르소나 대화를 포함한 기록을 볼 수 있다.
--  * audience_id가 있는 메시지는 그 사람에게만 보인다.
-- ---------------------------------------------------------------------------
CREATE FUNCTION visible_messages(p_room_id uuid, p_viewer_id uuid)
RETURNS SETOF messages LANGUAGE sql STABLE AS $$
  SELECT m.*
  FROM messages m
  JOIN chat_rooms r ON r.id = m.room_id
  WHERE m.room_id = p_room_id
    AND p_viewer_id IN (r.initiator_id, r.partner_id)
    AND (m.audience_id IS NULL OR m.audience_id = p_viewer_id)
    AND (p_viewer_id = r.initiator_id OR r.mode = 'real')
  ORDER BY m.id;
$$;

-- ---------------------------------------------------------------------------
-- 키워드 일치도 (참고용) 및 추천
-- ---------------------------------------------------------------------------
CREATE FUNCTION keyword_match_score(a text[], b text[]) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
  WITH ua AS (SELECT DISTINCT unnest(a) k),
       ub AS (SELECT DISTINCT unnest(b) k),
       inter AS (SELECT count(*) c FROM ua JOIN ub USING (k)),
       uni   AS (SELECT count(*) c FROM (SELECT k FROM ua UNION SELECT k FROM ub) u)
  SELECT CASE WHEN uni.c = 0 THEN 0 ELSE round(inter.c * 100.0 / uni.c)::int END
  FROM inter, uni;
$$;

CREATE FUNCTION recommend_profiles(p_user_id uuid, p_limit integer DEFAULT 20)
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
    SELECT array_cat(interests, "values") kw FROM personas WHERE user_id = p_user_id
  )
  SELECT u.id, u.nickname, u.animal, p.intro,
         keyword_match_score(me.kw, array_cat(p.interests, p."values")) AS score,
         ARRAY(SELECT k FROM unnest(array_cat(p.interests, p."values")) k WHERE k = ANY (me.kw)) AS common,
         ARRAY(SELECT k FROM unnest(array_cat(p.interests, p."values")) k WHERE NOT k = ANY (me.kw)) AS different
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
  ORDER BY score DESC, cardinality(ARRAY(SELECT k FROM unnest(array_cat(p.interests, p."values")) k WHERE k = ANY (me.kw))) DESC, u.created_at
  LIMIT p_limit;
$$;
