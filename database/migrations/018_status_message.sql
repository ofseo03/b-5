-- 018: 상태 메시지 (한 줄 소개)
--
--  * personas.intro는 다른 사람에게 보이는 프로필에서 사진·닉네임 아래에 한 줄로 보이는 상태 메시지다.
--    토키를 만들면 AI가 카드로 추천한 문장이 기본값으로 들어가고, 본인이 마이 화면에서 직접 고칠 수 있다.
--    아직 비어 있으면(NULL) 서버가 카드의 취미로 만든 문장을 대신 보여 준다.
--  * 길이: 공백을 뺀 1자 이상, 60자 이하 (백엔드 domain/intro.ts, 프론트 lib/intro.ts의 INTRO_MAX와 같은 값).
--    줄바꿈 없이 한 줄로만 저장한다 (서버가 공백 하나로 바꿔 저장).
--  * 카드와 같은 규칙: "당신은 ○○형입니다" 같은 단정 표현은 저장할 수 없다.
--  * 직접 쓴 상태 메시지도 조정(moderation) 검사 대상이므로 moderation_flags.source에 'intro'를 더한다.
ALTER TABLE personas
  ADD CONSTRAINT personas_intro_length CHECK (
    intro IS NULL OR (char_length(btrim(intro)) BETWEEN 1 AND 60 AND intro !~ '[\r\n]')
  ),
  ADD CONSTRAINT personas_intro_no_assertive_label CHECK (
    intro IS NULL OR intro !~ '당신은\s?\S*\s?(형|타입|유형)(입니다|이에요|예요)'
  );

ALTER TABLE moderation_flags DROP CONSTRAINT moderation_flags_source_check;
ALTER TABLE moderation_flags ADD CONSTRAINT moderation_flags_source_check
  CHECK (source IN ('message', 'opener', 'intro'));
