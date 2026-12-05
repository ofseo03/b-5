-- 007: 세션 버전
--
--  * users.session_version: 비밀번호를 바꿀 때 1씩 올린다. 토큰에 담긴 버전과 다르면 로그아웃된 것으로 본다
--    (다른 기기 로그아웃). 서버에 세션 테이블을 두지 않는 방식은 그대로다.

ALTER TABLE users ADD COLUMN session_version integer NOT NULL DEFAULT 0 CHECK (session_version >= 0);
