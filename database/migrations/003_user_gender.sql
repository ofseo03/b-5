-- 003: 회원가입 성별
--
-- 소개팅 상대를 추천할 때 쓰기 위해 가입할 때 성별(남성/여성)을 받는다.
--  * 기존 사용자와 가상 프로필(is_mock)은 NULL로 남는다.
--  * 새로 가입하는 사용자는 백엔드(service.createUser)에서 필수로 검사한다.
ALTER TABLE users ADD COLUMN gender text CHECK (gender IN ('male', 'female'));
