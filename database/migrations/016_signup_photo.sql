-- 016: 가입할 때 동물 캐릭터 대신 사람 캐릭터 사진을 고른다
--
--  * 새 가입자는 사진(photo)만 고르고 동물 캐릭터(animal)는 비워 둔다(NULL).
--    사진이 없는 이전 가입자는 지금처럼 동물 캐릭터를 보여 준다. 그래서 둘 중 하나는 꼭 있어야 한다.
--  * 사진 값은 프론트엔드 정적 파일 경로다: /profiles/M01.webp ~ /profiles/M30.webp, /profiles/F01.webp ~ /profiles/F30.webp
--  * 성별이 있으면 같은 성별의 사진만 쓴다 (남성 M, 여성 F). 성별 정보가 없는 이전 가입자는 거르지 않는다.
ALTER TABLE users ALTER COLUMN animal DROP NOT NULL;

ALTER TABLE users ADD CONSTRAINT users_photo_check
  CHECK (photo IS NULL OR photo ~ '^/profiles/[MF](0[1-9]|[12][0-9]|30)\.webp$');

ALTER TABLE users ADD CONSTRAINT users_photo_gender_check
  CHECK (photo IS NULL OR gender IS NULL OR substr(photo, 11, 1) = CASE gender WHEN 'male' THEN 'M' ELSE 'F' END);

ALTER TABLE users ADD CONSTRAINT users_avatar_check
  CHECK (photo IS NOT NULL OR animal IS NOT NULL);
