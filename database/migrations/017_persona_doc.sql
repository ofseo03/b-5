-- 017: 가상 프로필의 페르소나 문서 원문
--
--  * 카드(성격·말투·취미·가치관·하루)는 섹션마다 글자 수 한도가 있어, 길게 쓴 페르소나 문서는 줄여서 담는다.
--    줄이기 전 원문을 persona_doc에 따로 두면, 상대 AI 토키의 대화 프롬프트에 카드와 함께 통째로 싣는다.
--  * 시드(seeds/mock_profiles.json)의 "doc"만 이 컬럼을 채운다. 가입한 사람의 카드는 지금처럼 NULL이다.
--  * 카드와 마찬가지로 화면·API 응답에 담지 않는다.
ALTER TABLE personas ADD COLUMN persona_doc text
  CHECK (persona_doc IS NULL OR char_length(btrim(persona_doc)) BETWEEN 1 AND 8000);
