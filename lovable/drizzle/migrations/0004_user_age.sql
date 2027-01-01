ALTER TABLE public.users ADD COLUMN age smallint;
ALTER TABLE public.users ADD CONSTRAINT users_age_adult CHECK (age IS NULL OR (age >= 19 AND age <= 99));
COMMENT ON COLUMN public.users.age IS '가입할 때 받은 만 나이 (성인만, 19~99). 이전 가입자·가상 프로필은 null';