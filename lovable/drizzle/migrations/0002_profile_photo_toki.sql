ALTER TABLE public.users ADD COLUMN IF NOT EXISTS photo text;
ALTER TABLE public.users ALTER COLUMN animal DROP NOT NULL;
UPDATE public.users u SET photo = v.photo FROM (VALUES
('홍길동','/profiles/M01.webp'), ('김철수','/profiles/M02.webp'), ('이영희','/profiles/F01.webp'), ('성춘향','/profiles/F02.webp'), ('이몽룡','/profiles/M09.webp'), ('심청','/profiles/F07.webp'), ('고길동','/profiles/M04.webp'), ('박둘리','/profiles/F24.webp'), ('흥부','/profiles/M18.webp'), ('콩쥐','/profiles/F28.webp'), ('견우','/profiles/M16.webp'), ('직녀','/profiles/F17.webp'), ('전우치','/profiles/M24.webp'), ('장화','/profiles/F19.webp'), ('홍련','/profiles/F13.webp'), ('바리','/profiles/F26.webp'), ('허생','/profiles/M13.webp'), ('별주부','/profiles/M28.webp'), ('토생원','/profiles/M14.webp'), ('옥단춘','/profiles/F25.webp'), ('숙영','/profiles/F05.webp'), ('백선군','/profiles/M12.webp'), ('채봉','/profiles/F14.webp'), ('운영','/profiles/F09.webp'), ('양소유','/profiles/M07.webp'), ('정경패','/profiles/F15.webp'), ('이춘풍','/profiles/M30.webp'), ('배비장','/profiles/M19.webp'), ('향단','/profiles/F20.webp'), ('방자','/profiles/M23.webp')
) AS v(nickname, photo) WHERE u.is_mock AND u.nickname = v.nickname;
ALTER TABLE public.users ADD CONSTRAINT users_photo_check
  CHECK (photo IS NULL OR photo ~ '^/profiles/[MF](0[1-9]|[12][0-9]|30)\.webp$');
ALTER TABLE public.users ADD CONSTRAINT users_photo_gender_check
  CHECK (photo IS NULL OR gender IS NULL OR substr(photo, 11, 1) = CASE gender WHEN 'male' THEN 'M' ELSE 'F' END);
ALTER TABLE public.users ADD CONSTRAINT users_avatar_check
  CHECK (photo IS NOT NULL OR animal IS NOT NULL);
DO $$
DECLARE src text;
BEGIN
  SELECT pg_get_functiondef('public.start_real_chat(uuid, uuid)'::regprocedure) INTO src;
  EXECUTE replace(src, 'AI 페르소나', 'AI 토키');
END $$;