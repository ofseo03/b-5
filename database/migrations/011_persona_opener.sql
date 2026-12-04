-- 011: 페르소나 첫마디
--
--  사용자가 페르소나를 만들 때 "내 페르소나가 상대에게 건넬 첫마디"를 직접 쓴다.
--  상대가 내 프로필에 Yes를 눌러 방이 열리면, 내 AI 페르소나가 이 말로 대화를 시작한다 (백엔드 swipe).
--  첫마디는 모의 대화 횟수(5회)에 들어가지 않는다 (persona_turns는 사용자가 보낸 메시지만 센다).
--  아직 쓰지 않은 사람(NULL)은 백엔드가 기본 인사로 대신한다.
ALTER TABLE personas ADD COLUMN opener varchar(80)
  CHECK (opener IS NULL OR char_length(btrim(opener)) BETWEEN 1 AND 80);
