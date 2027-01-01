-- 1. User gender & session version
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS gender text CHECK (gender IN ('male', 'female'));
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 0 CHECK (session_version >= 0);

-- 2. Real chat request timestamp
ALTER TABLE public.chat_rooms ADD COLUMN IF NOT EXISTS real_requested_at timestamptz;
UPDATE public.chat_rooms SET real_requested_at = coalesce(real_started_at, now()) WHERE mode = 'real' AND real_requested_at IS NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chat_rooms_real_needs_request') THEN
    ALTER TABLE public.chat_rooms
      ADD CONSTRAINT chat_rooms_real_needs_request CHECK (mode <> 'real' OR real_requested_at IS NOT NULL);
  END IF;
END $$;

-- 3. Persona opener, moderation flag counters, and sentence-format personality constraint
ALTER TABLE public.personas ADD COLUMN IF NOT EXISTS opener varchar(80)
  CHECK (opener IS NULL OR char_length(btrim(opener)) BETWEEN 1 AND 80);
ALTER TABLE public.personas ADD COLUMN IF NOT EXISTS flag_count integer NOT NULL DEFAULT 0 CHECK (flag_count >= 0);
ALTER TABLE public.personas ADD COLUMN IF NOT EXISTS flagged_at timestamptz;

ALTER TABLE public.personas DROP CONSTRAINT IF EXISTS personas_personality_check;
ALTER TABLE public.personas ADD CONSTRAINT personas_personality_check CHECK (cardinality(personality) >= 1);

-- 4. Blocks
CREATE TABLE IF NOT EXISTS public.blocks (
  blocker_id  uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  blocked_id  uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
GRANT ALL ON public.blocks TO service_role;
ALTER TABLE public.blocks ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS blocks_blocked_idx ON public.blocks (blocked_id);

CREATE OR REPLACE FUNCTION public.is_blocked(a uuid, b uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.blocks
    WHERE (blocker_id = a AND blocked_id = b) OR (blocker_id = b AND blocked_id = a)
  );
$$;

CREATE OR REPLACE FUNCTION public.close_rooms_on_block() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  UPDATE public.chat_rooms
     SET closed_at = now(), closed_by = NEW.blocker_id
   WHERE closed_at IS NULL
     AND least(initiator_id, partner_id) = least(NEW.blocker_id, NEW.blocked_id)
     AND greatest(initiator_id, partner_id) = greatest(NEW.blocker_id, NEW.blocked_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS blocks_close_rooms ON public.blocks;
CREATE TRIGGER blocks_close_rooms
  AFTER INSERT ON public.blocks
  FOR EACH ROW EXECUTE FUNCTION public.close_rooms_on_block();

CREATE OR REPLACE FUNCTION public.forbid_room_when_blocked() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF public.is_blocked(NEW.initiator_id, NEW.partner_id) THEN
    RAISE EXCEPTION 'users have blocked each other' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS chat_rooms_forbid_when_blocked ON public.chat_rooms;
CREATE TRIGGER chat_rooms_forbid_when_blocked
  BEFORE INSERT ON public.chat_rooms
  FOR EACH ROW EXECUTE FUNCTION public.forbid_room_when_blocked();

-- 5. Reports
CREATE TABLE IF NOT EXISTS public.reports (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id  uuid REFERENCES public.users(id) ON DELETE SET NULL,
  target_id    uuid REFERENCES public.users(id) ON DELETE SET NULL,
  room_id      uuid REFERENCES public.chat_rooms(id) ON DELETE SET NULL,
  reason       text NOT NULL CHECK (reason IN ('abuse', 'sexual', 'personal_info', 'money', 'fake', 'other')),
  detail       varchar(300) NOT NULL DEFAULT '',
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'dismissed')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (reporter_id IS NULL OR target_id IS NULL OR reporter_id <> target_id)
);
GRANT ALL ON public.reports TO service_role;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS reports_open_idx ON public.reports (created_at) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS reports_target_idx ON public.reports (target_id);

-- 6. Daily swipes
CREATE TABLE IF NOT EXISTS public.daily_swipes (
  user_id  uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  day      date NOT NULL,
  count    integer NOT NULL DEFAULT 0 CHECK (count >= 0),
  PRIMARY KEY (user_id, day)
);
GRANT ALL ON public.daily_swipes TO service_role;
ALTER TABLE public.daily_swipes ENABLE ROW LEVEL SECURITY;

-- 7. Persona refinements
CREATE TABLE IF NOT EXISTS public.persona_refinements (
  user_id      uuid NOT NULL REFERENCES public.personas(user_id) ON DELETE CASCADE,
  turn         smallint NOT NULL CHECK (turn BETWEEN 1 AND 5),
  section      text NOT NULL CHECK (section IN ('hobbies', 'personality', 'tone', 'values', 'ideal')),
  question     varchar(200) NOT NULL CHECK (btrim(question) <> ''),
  answer_text  varchar(200) CHECK (answer_text IS NULL OR btrim(answer_text) <> ''),
  created_at   timestamptz NOT NULL DEFAULT now(),
  answered_at  timestamptz,
  PRIMARY KEY (user_id, turn)
);
GRANT ALL ON public.persona_refinements TO service_role;
ALTER TABLE public.persona_refinements ENABLE ROW LEVEL SECURITY;
CREATE UNIQUE INDEX IF NOT EXISTS persona_refinements_one_pending ON public.persona_refinements (user_id) WHERE answer_text IS NULL;

-- 8. Moderation flags
CREATE TABLE IF NOT EXISTS public.moderation_flags (
  id          bigserial PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  room_id     uuid REFERENCES public.chat_rooms(id) ON DELETE SET NULL,
  message_id  bigint REFERENCES public.messages(id) ON DELETE SET NULL,
  source      text NOT NULL CHECK (source IN ('message', 'opener')),
  categories  text[] NOT NULL CHECK (cardinality(categories) >= 1),
  created_at  timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.moderation_flags TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.moderation_flags_id_seq TO service_role;
ALTER TABLE public.moderation_flags ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS moderation_flags_user ON public.moderation_flags (user_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.mark_persona_flagged() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  UPDATE public.personas SET flag_count = flag_count + 1, flagged_at = NEW.created_at WHERE user_id = NEW.user_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS moderation_flags_mark_persona ON public.moderation_flags;
CREATE TRIGGER moderation_flags_mark_persona
  AFTER INSERT ON public.moderation_flags
  FOR EACH ROW EXECUTE FUNCTION public.mark_persona_flagged();

-- 9. Seed all 30 mock profiles (with gender and opener)
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000001', '홍길동', 'fox', 'male', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000001', ARRAY['운동·산책', '전시·공연', '여행']::text[], ARRAY['답변에서 먼저 다가가는 적극적인 경향이 보여요.', '생각을 바로 나누는 걸 편하게 여기는 것 같아요.']::text[], '유쾌하고 장난스러운 말투를 편하게 느끼는 것 같아요.', ARRAY['유머', '솔직함', '성장']::text[], '함께 산책하고 전시를 보면서 유쾌하게 웃는 하루', '주말엔 산책하고 전시 보는 걸 좋아해요.', '안녕하세요! 산책하기 좋은 코스 알고 있어요? 🌿') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000002', '김철수', 'bear', 'male', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000002', ARRAY['요리·베이킹', '영화·드라마', '음악 감상']::text[], ARRAY['답변에서 천천히 가까워지는 신중한 경향이 보여요.', '상대 이야기를 먼저 들어 보려는 모습이 보여요.']::text[], '차분하고 담백한 말투를 편하게 느끼는 것 같아요.', ARRAY['안정감', '배려', '대화']::text[], '집에서 요리하고 영화를 보며 차분하게 보내는 하루', '요리하고 영화 보는 조용한 주말이 좋아요.', '반가워요! 최근에 만들어 본 것 중에 제일 맛있었던 건 뭐예요? 🍳') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000003', '이영희', 'rabbit', 'female', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000003', ARRAY['카페 탐방', '독서', '전시·공연']::text[], ARRAY['답변에서 말을 걸어 주면 반갑게 받는 경향이 보여요.', '생각을 정리한 뒤 이야기하는 편으로 보여요.']::text[], '다정하고 부드러운 말투를 편하게 느끼는 것 같아요.', ARRAY['배려', '취향 공유', '대화']::text[], '조용한 카페에서 책 이야기를 나누는 하루', '카페 탐방이랑 책 읽는 게 취미예요.', '안녕하세요, 만나서 반가워요! 요즘 자주 가는 카페 있어요? 분위기 좋은 곳 추천받고 싶어요 ☕') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000004', '성춘향', 'cat', 'female', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000004', ARRAY['음악 감상', '여행', '카페 탐방']::text[], ARRAY['답변에서 상황에 따라 유연하게 맞추는 경향이 보여요.', '솔직하게 이야기하는 걸 중요하게 여기는 것 같아요.']::text[], '예의 바르고 정중한 말투를 편하게 느끼는 것 같아요.', ARRAY['솔직함', '개인 시간', '안정감']::text[], '음악을 듣고 함께 여행 계획을 세우는 여유로운 하루', '음악 듣고 여행 계획 세우는 걸 좋아해요.', '안녕하세요! 요즘 자주 듣는 노래 있어요? 🎧') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000005', '이몽룡', 'dog', 'male', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000005', ARRAY['게임', '운동·산책', '영화·드라마']::text[], ARRAY['답변에서 먼저 말을 건네는 활발한 경향이 보여요.', '가볍게 웃으며 넘기는 여유가 보여요.']::text[], '유쾌하고 장난스러운 말투를 편하게 느끼는 것 같아요.', ARRAY['유머', '취향 공유', '성장']::text[], '게임도 하고 같이 운동하며 활동적으로 보내는 하루', '게임도 운동도 좋아하는 활동파예요.', '반가워요! 요즘 빠져 있는 게임 있어요? 🎮') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000006', '심청', 'penguin', 'female', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000006', ARRAY['요리·베이킹', '전시·공연', '독서']::text[], ARRAY['답변에서 천천히 친해지는 차분한 경향이 보여요.', '상대 이야기를 먼저 들어 보려는 모습이 보여요.']::text[], '다정하고 부드러운 말투를 편하게 느끼는 것 같아요.', ARRAY['배려', '안정감', '개인 시간']::text[], '베이킹을 하고 전시를 보러 다니는 따뜻한 하루', '베이킹하고 전시 보러 다니는 걸 좋아해요.', '안녕하세요, 만나서 반가워요! 최근에 본 전시나 공연 중에 기억에 남는 거 있어요?') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000007', '고길동', 'otter', 'male', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000007', ARRAY['여행', '운동·산책', '카페 탐방']::text[], ARRAY['답변에서 생각을 정리한 뒤 말하는 신중한 경향이 보여요.', '대화가 잘 통하는 걸 소중히 여기는 것 같아요.']::text[], '차분하고 담백한 말투를 편하게 느끼는 것 같아요.', ARRAY['대화', '솔직함', '개인 시간']::text[], '물가를 산책하며 사진을 찍고 여행하는 하루', '물가 산책, 사진, 여행을 좋아하는 편이에요.', '안녕하세요! 가장 기억에 남는 여행지가 어디예요? ✈️') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000008', '박둘리', 'hamster', 'female', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000008', ARRAY['게임', '음악 감상', '요리·베이킹']::text[], ARRAY['답변에서 말을 걸어 주면 잘 받아 주는 경향이 보여요.', '웃으며 분위기를 풀어 가는 모습이 보여요.']::text[], '유쾌하고 장난스러운 말투를 편하게 느끼는 것 같아요.', ARRAY['유머', '배려', '취향 공유']::text[], '게임하고 음악을 들으며 맛있는 것을 만들어 먹는 하루', '게임이랑 음악, 맛있는 거 만들기를 좋아해요.', '반가워요! 요즘 빠져 있는 게임 있어요? 🎮') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000009', '흥부', 'dog', 'male', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000009', ARRAY['요리·베이킹', '운동·산책', '음악 감상']::text[], ARRAY['답변에서 말을 걸어 주면 반갑게 받는 경향이 보여요.', '상대 이야기를 먼저 들어 보려는 모습이 보여요.']::text[], '다정하고 부드러운 말투를 편하게 느끼는 것 같아요.', ARRAY['배려', '안정감', '대화']::text[], '같이 장 보고 요리해서 나눠 먹는 하루', '텃밭 가꾸고 이웃이랑 밥 나눠 먹는 걸 좋아해요.', '안녕하세요, 만나서 반가워요! 최근에 만들어 본 것 중에 제일 맛있었던 건 뭐예요? 🍳') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000010', '콩쥐', 'rabbit', 'female', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000010', ARRAY['독서', '운동·산책', '카페 탐방']::text[], ARRAY['답변에서 천천히 친해지는 차분한 경향이 보여요.', '생각을 정리한 뒤 이야기하는 편으로 보여요.']::text[], '다정하고 부드러운 말투를 편하게 느끼는 것 같아요.', ARRAY['배려', '솔직함', '성장']::text[], '꽃길을 걷다 작은 카페에서 일기 쓰는 하루', '꽃 보러 다니고 일기 쓰는 걸 좋아해요.', '안녕하세요! 최근에 재밌게 읽은 책 있어요? 📚') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000011', '견우', 'bear', 'male', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000011', ARRAY['운동·산책', '여행', '음악 감상']::text[], ARRAY['답변에서 천천히 친해지는 차분한 경향이 보여요.', '생각을 바로 나누는 걸 편하게 여기는 것 같아요.']::text[], '차분하고 담백한 말투를 편하게 느끼는 것 같아요.', ARRAY['안정감', '성장', '솔직함']::text[], '낮엔 등산하고 밤엔 별을 보러 가는 하루', '꾸준히 운동하고 별 보러 다니는 걸 좋아해요.', '반가워요! 산책하기 좋은 코스 알고 있어요? 🌿') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000012', '직녀', 'cat', 'female', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000012', ARRAY['전시·공연', '음악 감상', '영화·드라마']::text[], ARRAY['답변에서 말을 걸어 주면 반갑게 받는 경향이 보여요.', '생각을 정리한 뒤 이야기하는 편으로 보여요.']::text[], '예의 바르고 정중한 말투를 편하게 느끼는 것 같아요.', ARRAY['취향 공유', '개인 시간', '대화']::text[], '전시를 보고 공연까지 이어서 보는 하루', '뜨개질이랑 전시 보기를 좋아해요.', '안녕하세요, 만나서 반가워요! 요즘 보는 영화나 드라마 있어요? 🎬') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000013', '전우치', 'fox', 'male', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000013', ARRAY['게임', '전시·공연', '여행']::text[], ARRAY['답변에서 먼저 다가가는 적극적인 경향이 보여요.', '가볍게 웃으며 넘기는 여유가 보여요.']::text[], '유쾌하고 장난스러운 말투를 편하게 느끼는 것 같아요.', ARRAY['유머', '성장', '취향 공유']::text[], '즉흥으로 떠나 새로운 걸 해 보는 하루', '마술 공연 보고 새로운 게임 해 보는 걸 좋아해요.', '안녕하세요! 최근에 본 전시나 공연 중에 기억에 남는 거 있어요?') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000014', '장화', 'penguin', 'female', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000014', ARRAY['영화·드라마', '운동·산책', '독서']::text[], ARRAY['답변에서 천천히 친해지는 차분한 경향이 보여요.', '상대 이야기를 먼저 들어 보려는 모습이 보여요.']::text[], '차분하고 담백한 말투를 편하게 느끼는 것 같아요.', ARRAY['안정감', '개인 시간', '배려']::text[], '영화 한 편 보고 강가를 천천히 걷는 하루', '조용히 영화 보고 산책하는 게 좋아요.', '반가워요! 요즘 보는 영화나 드라마 있어요? 🎬') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000015', '홍련', 'hamster', 'female', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000015', ARRAY['요리·베이킹', '카페 탐방', '여행']::text[], ARRAY['답변에서 말을 걸어 주면 반갑게 받는 경향이 보여요.', '가볍게 웃으며 넘기는 여유가 보여요.']::text[], '다정하고 부드러운 말투를 편하게 느끼는 것 같아요.', ARRAY['취향 공유', '유머', '배려']::text[], '빵을 굽고 예쁜 카페를 찾아다니는 하루', '베이킹하고 사진 찍는 걸 좋아해요.', '안녕하세요, 만나서 반가워요! 요즘 자주 가는 카페 있어요? 분위기 좋은 곳 추천받고 싶어요 ☕') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000016', '바리', 'otter', 'female', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000016', ARRAY['여행', '독서', '음악 감상']::text[], ARRAY['답변에서 상황에 따라 유연하게 맞추는 경향이 보여요.', '생각을 바로 나누는 걸 편하게 여기는 것 같아요.']::text[], '차분하고 담백한 말투를 편하게 느끼는 것 같아요.', ARRAY['성장', '솔직함', '개인 시간']::text[], '낯선 동네를 걸으며 이야기 나누는 하루', '먼 곳으로 여행 가는 걸 좋아해요.', '안녕하세요! 가장 기억에 남는 여행지가 어디예요? ✈️') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000017', '허생', 'bear', 'male', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000017', ARRAY['독서', '게임', '카페 탐방']::text[], ARRAY['답변에서 천천히 친해지는 차분한 경향이 보여요.', '생각을 정리한 뒤 이야기하는 편으로 보여요.']::text[], '예의 바르고 정중한 말투를 편하게 느끼는 것 같아요.', ARRAY['대화', '성장', '유머']::text[], '보드게임 카페에서 수다 떠는 하루', '책 읽고 보드게임 하는 걸 좋아해요.', '반가워요! 최근에 재밌게 읽은 책 있어요? 📚') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000018', '별주부', 'penguin', 'male', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000018', ARRAY['여행', '운동·산책', '요리·베이킹']::text[], ARRAY['답변에서 말을 걸어 주면 반갑게 받는 경향이 보여요.', '생각을 바로 나누는 걸 편하게 여기는 것 같아요.']::text[], '예의 바르고 정중한 말투를 편하게 느끼는 것 같아요.', ARRAY['솔직함', '안정감', '배려']::text[], '바닷가를 걷고 해산물 요리를 먹는 하루', '바다 보러 가고 수영하는 걸 좋아해요.', '안녕하세요, 만나서 반가워요! 가장 기억에 남는 여행지가 어디예요? ✈️') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000019', '토생원', 'rabbit', 'male', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000019', ARRAY['운동·산책', '게임', '영화·드라마']::text[], ARRAY['답변에서 먼저 다가가는 적극적인 경향이 보여요.', '가볍게 웃으며 넘기는 여유가 보여요.']::text[], '유쾌하고 장난스러운 말투를 편하게 느끼는 것 같아요.', ARRAY['유머', '취향 공유', '개인 시간']::text[], '아침에 같이 달리고 오후엔 영화 보는 하루', '달리기랑 수다 떨기를 좋아해요.', '안녕하세요! 산책하기 좋은 코스 알고 있어요? 🌿') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000020', '옥단춘', 'cat', 'female', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000020', ARRAY['음악 감상', '전시·공연', '카페 탐방']::text[], ARRAY['답변에서 먼저 다가가는 적극적인 경향이 보여요.', '상대 이야기를 먼저 들어 보려는 모습이 보여요.']::text[], '다정하고 부드러운 말투를 편하게 느끼는 것 같아요.', ARRAY['대화', '배려', '솔직함']::text[], '공연 보고 노래 이야기를 나누는 하루', '노래 부르고 공연 보는 걸 좋아해요.', '반가워요! 요즘 자주 듣는 노래 있어요? 🎧') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000021', '숙영', 'dog', 'female', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000021', ARRAY['카페 탐방', '요리·베이킹', '독서']::text[], ARRAY['답변에서 천천히 친해지는 차분한 경향이 보여요.', '상대 이야기를 먼저 들어 보려는 모습이 보여요.']::text[], '예의 바르고 정중한 말투를 편하게 느끼는 것 같아요.', ARRAY['안정감', '배려', '개인 시간']::text[], '차를 마시며 천천히 이야기 나누는 하루', '꽃꽂이하고 차 마시는 걸 좋아해요.', '안녕하세요, 만나서 반가워요! 요즘 자주 가는 카페 있어요? 분위기 좋은 곳 추천받고 싶어요 ☕') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000022', '백선군', 'fox', 'male', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000022', ARRAY['독서', '운동·산책', '음악 감상']::text[], ARRAY['답변에서 말을 걸어 주면 반갑게 받는 경향이 보여요.', '생각을 정리한 뒤 이야기하는 편으로 보여요.']::text[], '차분하고 담백한 말투를 편하게 느끼는 것 같아요.', ARRAY['성장', '대화', '솔직함']::text[], '도서관에 갔다가 저녁에 산책하는 하루', '공부하다 쉬는 시간에 산책하는 걸 좋아해요.', '안녕하세요! 최근에 재밌게 읽은 책 있어요? 📚') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000023', '채봉', 'hamster', 'female', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000023', ARRAY['전시·공연', '카페 탐방', '영화·드라마']::text[], ARRAY['답변에서 상황에 따라 유연하게 맞추는 경향이 보여요.', '생각을 바로 나누는 걸 편하게 여기는 것 같아요.']::text[], '다정하고 부드러운 말투를 편하게 느끼는 것 같아요.', ARRAY['취향 공유', '솔직함', '유머']::text[], '미술관에 갔다가 그림 이야기를 나누는 하루', '그림 그리고 전시 보러 다니는 걸 좋아해요.', '반가워요! 최근에 본 전시나 공연 중에 기억에 남는 거 있어요?') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000024', '운영', 'otter', 'female', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000024', ARRAY['음악 감상', '독서', '여행']::text[], ARRAY['답변에서 천천히 친해지는 차분한 경향이 보여요.', '생각을 정리한 뒤 이야기하는 편으로 보여요.']::text[], '차분하고 담백한 말투를 편하게 느끼는 것 같아요.', ARRAY['개인 시간', '대화', '배려']::text[], '조용한 곳에서 음악을 들으며 쉬는 하루', '시 쓰고 음악 듣는 걸 좋아해요.', '안녕하세요, 만나서 반가워요! 요즘 자주 듣는 노래 있어요? 🎧') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000025', '양소유', 'dog', 'male', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000025', ARRAY['여행', '요리·베이킹', '음악 감상']::text[], ARRAY['답변에서 먼저 다가가는 적극적인 경향이 보여요.', '생각을 바로 나누는 걸 편하게 여기는 것 같아요.']::text[], '유쾌하고 장난스러운 말투를 편하게 느끼는 것 같아요.', ARRAY['유머', '성장', '대화']::text[], '새로운 도시에서 맛집을 찾아다니는 하루', '여행 다니고 맛집 찾는 걸 좋아해요.', '안녕하세요! 최근에 만들어 본 것 중에 제일 맛있었던 건 뭐예요? 🍳') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000026', '정경패', 'cat', 'female', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000026', ARRAY['음악 감상', '전시·공연', '독서']::text[], ARRAY['답변에서 상황에 따라 유연하게 맞추는 경향이 보여요.', '생각을 정리한 뒤 이야기하는 편으로 보여요.']::text[], '예의 바르고 정중한 말투를 편하게 느끼는 것 같아요.', ARRAY['솔직함', '성장', '취향 공유']::text[], '공연을 보고 악기 이야기를 나누는 하루', '악기 연주하고 공연 보는 걸 좋아해요.', '반가워요! 요즘 자주 듣는 노래 있어요? 🎧') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000027', '이춘풍', 'fox', 'male', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000027', ARRAY['게임', '음악 감상', '영화·드라마']::text[], ARRAY['답변에서 말을 걸어 주면 반갑게 받는 경향이 보여요.', '가볍게 웃으며 넘기는 여유가 보여요.']::text[], '유쾌하고 장난스러운 말투를 편하게 느끼는 것 같아요.', ARRAY['유머', '개인 시간', '취향 공유']::text[], '게임하고 노래방에서 신나게 노는 하루', '게임하고 노래방 가는 걸 좋아해요.', '안녕하세요, 만나서 반가워요! 요즘 빠져 있는 게임 있어요? 🎮') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000028', '배비장', 'bear', 'male', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000028', ARRAY['운동·산책', '요리·베이킹', '여행']::text[], ARRAY['답변에서 먼저 다가가는 적극적인 경향이 보여요.', '생각을 바로 나누는 걸 편하게 여기는 것 같아요.']::text[], '차분하고 담백한 말투를 편하게 느끼는 것 같아요.', ARRAY['안정감', '솔직함', '유머']::text[], '산에 올랐다가 내려와서 같이 요리하는 하루', '등산하고 요리하는 걸 좋아해요.', '안녕하세요! 산책하기 좋은 코스 알고 있어요? 🌿') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000029', '향단', 'hamster', 'female', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000029', ARRAY['카페 탐방', '요리·베이킹', '게임']::text[], ARRAY['답변에서 말을 걸어 주면 반갑게 받는 경향이 보여요.', '상대 이야기를 먼저 들어 보려는 모습이 보여요.']::text[], '다정하고 부드러운 말투를 편하게 느끼는 것 같아요.', ARRAY['배려', '유머', '대화']::text[], '집에서 커피를 내리고 쿠키를 굽는 하루', '커피 내리고 베이킹하는 걸 좋아해요.', '반가워요! 요즘 자주 가는 카페 있어요? 분위기 좋은 곳 추천받고 싶어요 ☕') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
INSERT INTO public.users (id, nickname, animal, gender, is_mock) VALUES ('00000000-0000-4000-8000-000000000030', '방자', 'penguin', 'male', true) ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender, is_mock = true, deleted_at = NULL;
INSERT INTO public.personas (user_id, hobbies, personality, tone, "values", ideal, intro, opener) VALUES ('00000000-0000-4000-8000-000000000030', ARRAY['운동·산책', '영화·드라마', '게임']::text[], ARRAY['답변에서 먼저 다가가는 적극적인 경향이 보여요.', '가볍게 웃으며 넘기는 여유가 보여요.']::text[], '유쾌하고 장난스러운 말투를 편하게 느끼는 것 같아요.', ARRAY['유머', '솔직함', '개인 시간']::text[], '농구 한 판 하고 영화 보러 가는 하루', '농구하고 영화 보는 걸 좋아해요.', '안녕하세요, 만나서 반가워요! 요즘 보는 영화나 드라마 있어요? 🎬') ON CONFLICT (user_id) DO UPDATE SET hobbies = EXCLUDED.hobbies, personality = EXCLUDED.personality, tone = EXCLUDED.tone, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal, intro = EXCLUDED.intro, opener = EXCLUDED.opener;
