-- 017: 꼬리 질문 한도를 "사용자당 전체 2개"에서 "가입 질문마다 1개"로 바꾼다
--
--  * 전체 개수는 제한하지 않는다. 대신 같은 원 질문(parent_id)에는 꼬리 질문이 하나만 붙는다.
--  * 트리거 이름(persona_answers_follow_up_limit)은 그대로 두고 함수만 바꾼다.
CREATE OR REPLACE FUNCTION enforce_follow_up_limit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM persona_answers
    WHERE user_id = NEW.user_id AND parent_id = NEW.parent_id AND question_id <> NEW.question_id
  ) THEN
    RAISE EXCEPTION 'follow-up questions are limited to 1 per question' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
