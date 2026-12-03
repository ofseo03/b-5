-- 006: 하루 프로필 제한
--
--  "하루 10~20분" 목표에 맞춰 하루에 넘길 수 있는 프로필 수(Yes·No 모두)를 센다.
--  swipes 테이블은 '넘긴 프로필 다시 보기'로 지워질 수 있어서, 날짜별 횟수를 따로 둔다.
--  날짜는 백엔드가 한국 시간(KST) 기준으로 정해 넣는다. 제한 값(기본 10)은 백엔드 설정이다.

CREATE TABLE daily_swipes (
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day      date NOT NULL,
  count    integer NOT NULL DEFAULT 0 CHECK (count >= 0),
  PRIMARY KEY (user_id, day)
);
