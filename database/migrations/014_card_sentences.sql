-- 페르소나 카드를 문장으로 쓴다.
-- 취미·성격·가치관은 라벨이 아니라 문장 목록이고(컬럼 형식은 그대로 text[]), 성격은 6문장까지 담는다.
--   가입 질문: 취미 4, 성격 4(질문 두 개가 1~2문장씩), 가치관 3문장까지
--   구체화 대화를 마친 뒤: 취미 6, 성격 6, 가치관 5문장까지 (backend/src/domain/refine.ts의 REFINE_LIMITS)
-- 취미·가치관 개수는 DB에서 막지 않는다: 예전 카드에는 라벨이 8개까지 들어 있다.
ALTER TABLE personas DROP CONSTRAINT personas_personality_check;
ALTER TABLE personas ADD CONSTRAINT personas_personality_check CHECK (cardinality(personality) BETWEEN 1 AND 6);
