-- 024: 가입할 때 받은 만 나이 (Lovable 버전 lovable/ 의 0004_user_age와 같은 규칙)
--
--  * 성인만 가입한다: 19~99. 그 밖의 값은 DB가 막는다 (서버도 먼저 검사한다).
--  * 이전 가입자와 가상 프로필은 NULL로 둔다. 이전 가입자는 앱에서 한 번 입력하면 채워진다.
--  * 나이는 프로필에 공개되고 비슷한 연령대 추천에만 쓴다. 생년월일은 받지 않는다 (필요 없는 개인정보).
ALTER TABLE users ADD COLUMN age smallint;
ALTER TABLE users ADD CONSTRAINT users_age_adult CHECK (age IS NULL OR (age >= 19 AND age <= 99));
COMMENT ON COLUMN users.age IS '가입할 때 받은 만 나이 (성인만, 19~99). 이전 가입자·가상 프로필은 NULL';
