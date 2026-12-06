-- 페르소나 카드를 문장으로 쓴다.
-- 취미·성격·가치관은 라벨이 아니라 문장 목록이다 (컬럼 형식은 그대로 text[]).
-- 섹션 한도는 문장 수가 아니라 글자 수로 세고, 서버가 지킨다 (backend/src/domain/refine.ts):
--   가입 질문: 취미 320, 성격 320, 가치관 240자까지
--   구체화 대화를 마친 뒤: 취미 480, 성격 480, 가치관 400, 말투 200, 하루 300자까지
-- 그래서 성격은 "5개까지"라는 개수 제약을 풀고, 한 문장 이상이라는 것만 DB에서 확인한다.
ALTER TABLE personas DROP CONSTRAINT personas_personality_check;
ALTER TABLE personas ADD CONSTRAINT personas_personality_check CHECK (cardinality(personality) >= 1);
