-- 015: 프로필 사진 (사람 캐릭터 일러스트)
--
-- 동물 캐릭터 대신 사람 캐릭터 이미지를 쓰기 위한 칸. 값은 프론트엔드 정적 파일 경로 (예: /profiles/M01.webp).
-- 비어 있으면(NULL) 지금처럼 동물 캐릭터를 보여 준다.
-- 가상 프로필의 값은 시드(seeds/mock_profiles.json, npm run seed)가 채운다.
ALTER TABLE users ADD COLUMN IF NOT EXISTS photo text;
