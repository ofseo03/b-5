CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. users
CREATE TABLE public.users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nickname      varchar(10) NOT NULL CHECK (char_length(btrim(nickname)) BETWEEN 2 AND 10),
  animal        text NOT NULL CHECK (animal IN ('cat','dog','rabbit','fox','bear','penguin','hamster','otter')),
  is_mock       boolean NOT NULL DEFAULT false,
  password_hash text,
  status_text   varchar(100) NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

CREATE UNIQUE INDEX users_nickname_unique
  ON public.users (btrim(nickname))
  WHERE deleted_at IS NULL;

GRANT ALL ON public.users TO service_role;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

-- 2. onboarding_drafts
CREATE TABLE public.onboarding_drafts (
  user_id    uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  draft      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT ALL ON public.onboarding_drafts TO service_role;
ALTER TABLE public.onboarding_drafts ENABLE ROW LEVEL SECURITY;

-- 3. persona_answers
CREATE TABLE public.persona_answers (
  id          bigserial PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  question_id text NOT NULL,
  parent_id   text,
  choice_ids  text[] NOT NULL DEFAULT '{}',
  answer_text varchar(200) NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, question_id)
);

GRANT ALL ON public.persona_answers TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.persona_answers_id_seq TO service_role;
ALTER TABLE public.persona_answers ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.enforce_follow_up_limit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL AND (
    SELECT count(*) FROM public.persona_answers
    WHERE user_id = NEW.user_id AND parent_id IS NOT NULL AND question_id <> NEW.question_id
  ) >= 2 THEN
    RAISE EXCEPTION 'follow-up questions are limited to 2 per user' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER persona_answers_follow_up_limit
  BEFORE INSERT OR UPDATE ON public.persona_answers
  FOR EACH ROW EXECUTE FUNCTION public.enforce_follow_up_limit();

-- 4. personas (5-section card: hobbies, personality, tone, values, ideal)
CREATE TABLE public.personas (
  user_id     uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  personality text[] NOT NULL CHECK (cardinality(personality) BETWEEN 1 AND 5),
  tone        text NOT NULL,
  hobbies     text[] NOT NULL DEFAULT '{}',
  "values"    text[] NOT NULL DEFAULT '{}',
  ideal       text NOT NULL DEFAULT '',
  intro       varchar(100),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT personas_no_assertive_label CHECK (
    (array_to_string(personality, ' ') || ' ' || tone) !~ '당신은\s?\S*\s?(형|타입|유형)(입니다|이에요|예요)'
  )
);

CREATE INDEX personas_hobbies_gin ON public.personas USING gin (hobbies);
CREATE INDEX personas_values_gin  ON public.personas USING gin ("values");

GRANT ALL ON public.personas TO service_role;
ALTER TABLE public.personas ENABLE ROW LEVEL SECURITY;

-- 5. swipes
CREATE TABLE public.swipes (
  swiper_id  uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  target_id  uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  liked      boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (swiper_id, target_id),
  CHECK (swiper_id <> target_id)
);

GRANT ALL ON public.swipes TO service_role;
ALTER TABLE public.swipes ENABLE ROW LEVEL SECURITY;

-- 6. chat_rooms (1:1 fixed)
CREATE TABLE public.chat_rooms (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  initiator_id    uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  partner_id      uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  mode            text NOT NULL DEFAULT 'persona' CHECK (mode IN ('persona','real')),
  persona_turns   smallint NOT NULL DEFAULT 0 CHECK (persona_turns BETWEEN 0 AND 5),
  real_started_at timestamptz,
  closed_at       timestamptz,
  closed_by       uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (initiator_id <> partner_id),
  CHECK ((mode = 'real') = (real_started_at IS NOT NULL))
);

CREATE UNIQUE INDEX chat_rooms_one_open_pair
  ON public.chat_rooms (least(initiator_id, partner_id), greatest(initiator_id, partner_id))
  WHERE closed_at IS NULL;

GRANT ALL ON public.chat_rooms TO service_role;
ALTER TABLE public.chat_rooms ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.forbid_mode_rollback()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.mode = 'real' AND NEW.mode = 'persona' THEN
    RAISE EXCEPTION 'a room cannot go back to persona mode' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER chat_rooms_forbid_mode_rollback
  BEFORE UPDATE ON public.chat_rooms
  FOR EACH ROW EXECUTE FUNCTION public.forbid_mode_rollback();

-- 7. messages
CREATE TABLE public.messages (
  id             bigserial PRIMARY KEY,
  room_id        uuid NOT NULL REFERENCES public.chat_rooms(id) ON DELETE CASCADE,
  sender_type    text NOT NULL CHECK (sender_type IN ('user','persona','system')),
  sender_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  phase          text NOT NULL CHECK (phase IN ('persona','real')),
  kind           text CHECK (kind IN ('notice','role','transition')),
  audience_id    uuid REFERENCES public.users(id) ON DELETE CASCADE,
  body           varchar(1000) NOT NULL CHECK (char_length(btrim(body)) > 0),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ((sender_type = 'user') = (sender_user_id IS NOT NULL)),
  CHECK ((sender_type = 'system') OR kind IS NULL)
);

CREATE INDEX messages_room_created ON public.messages (room_id, id);

GRANT ALL ON public.messages TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.messages_id_seq TO service_role;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.enforce_message_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  r public.chat_rooms%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.chat_rooms WHERE id = NEW.room_id FOR UPDATE;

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
      UPDATE public.chat_rooms SET persona_turns = persona_turns + 1 WHERE id = r.id;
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
  BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.enforce_message_rules();

CREATE OR REPLACE FUNCTION public.forbid_message_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'messages are append-only' USING ERRCODE = 'check_violation';
END $$;

CREATE TRIGGER messages_append_only
  BEFORE UPDATE ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.forbid_message_update();

-- 8. RPC functions
CREATE OR REPLACE FUNCTION public.start_real_chat(p_room_id uuid, p_user_id uuid)
RETURNS public.chat_rooms
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  r public.chat_rooms%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.chat_rooms WHERE id = p_room_id FOR UPDATE;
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

  UPDATE public.chat_rooms SET mode = 'real', real_started_at = now()
  WHERE id = p_room_id RETURNING * INTO r;

  INSERT INTO public.messages (room_id, sender_type, phase, kind, body)
  VALUES (p_room_id, 'system', 'real', 'transition',
          '🔔 지금부터 실제 상대와의 대화예요. 위의 AI 페르소나 대화는 이제 두 사람 모두 볼 수 있어요.');
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.visible_messages(p_room_id uuid, p_viewer_id uuid)
RETURNS SETOF public.messages
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT m.*
  FROM public.messages m
  JOIN public.chat_rooms r ON r.id = m.room_id
  WHERE m.room_id = p_room_id
    AND p_viewer_id IN (r.initiator_id, r.partner_id)
    AND (m.audience_id IS NULL OR m.audience_id = p_viewer_id)
    AND (p_viewer_id = r.initiator_id OR r.mode = 'real')
  ORDER BY m.id;
$$;

GRANT EXECUTE ON FUNCTION public.start_real_chat(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.visible_messages(uuid, uuid) TO service_role;

-- 9. Seed 8 mock profiles
INSERT INTO public.users (id, nickname, animal, is_mock) VALUES
  ('00000000-0000-4000-8000-000000000001', '홍길동', 'fox',     true),
  ('00000000-0000-4000-8000-000000000002', '김철수', 'bear',    true),
  ('00000000-0000-4000-8000-000000000003', '이영희', 'rabbit',  true),
  ('00000000-0000-4000-8000-000000000004', '성춘향', 'cat',     true),
  ('00000000-0000-4000-8000-000000000005', '이몽룡', 'dog',     true),
  ('00000000-0000-4000-8000-000000000006', '심청',   'penguin', true),
  ('00000000-0000-4000-8000-000000000007', '고길동', 'otter',   true),
  ('00000000-0000-4000-8000-000000000008', '박둘리', 'hamster', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.personas (user_id, personality, tone, hobbies, "values", ideal, intro) VALUES
  ('00000000-0000-4000-8000-000000000001',
   ARRAY['처음 만난 사람에게 먼저 다가가는 편', '의견이 다를 땐 바로 이야기해서 푸는 편'],
   '유쾌하고 장난스러운 말투',
   ARRAY['운동·산책','전시·공연','여행'], ARRAY['유머','솔직함','성장'],
   '함께 산책하고 전시를 보면서 유쾌하게 웃는 하루',
   '주말엔 산책하고 전시 보는 걸 좋아해요.'),
  ('00000000-0000-4000-8000-000000000002',
   ARRAY['처음엔 천천히 다가가는 편', '의견이 다를 땐 상대 이야기를 먼저 듣는 편'],
   '차분하고 담백한 말투',
   ARRAY['요리·베이킹','영화·드라마','음악 감상'], ARRAY['안정감','배려','대화가 잘 통하는 것'],
   '집에서 요리하고 영화를 보며 차분하게 보내는 하루',
   '요리하고 영화 보는 조용한 주말이 좋아요.'),
  ('00000000-0000-4000-8000-000000000003',
   ARRAY['말을 걸어 주면 반갑게 받는 편', '의견이 다를 땐 생각을 정리한 뒤 이야기하는 편'],
   '다정하고 부드러운 말투',
   ARRAY['카페 탐방','독서','전시·공연'], ARRAY['배려','취향 공유','대화가 잘 통하는 것'],
   '조용한 카페에서 책 이야기를 나누는 하루',
   '카페 탐방이랑 책 읽는 게 취미예요.'),
  ('00000000-0000-4000-8000-000000000004',
   ARRAY['상황에 따라 유연하게 맞추는 편', '의견이 다를 땐 바로 이야기해서 푸는 편'],
   '예의 바르고 정중한 말투',
   ARRAY['음악 감상','여행','카페 탐방'], ARRAY['솔직함','개인 시간','안정감'],
   '음악을 듣고 함께 여행 계획을 세우는 여유로운 하루',
   '음악 듣고 여행 계획 세우는 걸 좋아해요.'),
  ('00000000-0000-4000-8000-000000000005',
   ARRAY['처음 만난 사람에게 먼저 다가가는 편', '의견이 다를 땐 가볍게 웃으며 넘기는 편'],
   '유쾌하고 장난스러운 말투',
   ARRAY['게임','운동·산책','영화·드라마'], ARRAY['유머','취향 공유','성장'],
   '게임도 하고 같이 운동하며 활동적으로 보내는 하루',
   '게임도 운동도 좋아하는 활동파예요.'),
  ('00000000-0000-4000-8000-000000000006',
   ARRAY['처음엔 천천히 다가가는 편', '의견이 다를 땐 상대 이야기를 먼저 듣는 편'],
   '다정하고 부드러운 말투',
   ARRAY['요리·베이킹','전시·공연','독서'], ARRAY['배려','안정감','개인 시간'],
   '베이킹을 하고 전시를 보러 다니는 따뜻한 하루',
   '베이킹하고 전시 보러 다니는 걸 좋아해요.'),
  ('00000000-0000-4000-8000-000000000007',
   ARRAY['생각을 정리한 뒤 이야기하는 편', '대화가 잘 통하는 걸 소중히 여기는 편'],
   '차분하고 담백한 말투',
   ARRAY['여행','운동·산책','카페 탐방'], ARRAY['대화가 잘 통하는 것','솔직함','개인 시간'],
   '물가를 산책하며 사진을 찍고 여행하는 하루',
   '물가 산책, 사진, 여행을 좋아하는 편이에요.'),
  ('00000000-0000-4000-8000-000000000008',
   ARRAY['말을 걸어 주면 반갑게 받는 편', '의견이 다를 땐 가볍게 웃으며 넘기는 편'],
   '유쾌하고 장난스러운 말투',
   ARRAY['게임','음악 감상','요리·베이킹'], ARRAY['유머','배려','취향 공유'],
   '게임하고 음악을 들으며 맛있는 것을 만들어 먹는 하루',
   '게임이랑 음악, 맛있는 거 만들기를 좋아해요.')
ON CONFLICT (user_id) DO NOTHING;