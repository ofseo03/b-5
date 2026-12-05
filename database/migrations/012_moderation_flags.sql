-- 012: 위험·욕설 표현 플래그
--
--  정규식으로 개인정보·상담성 질문을 막던 방식은 없앴다. 대신 사용자가 쓴 글(대화 메시지, 페르소나 첫마디)을
--  백엔드가 조정(moderation) API로 검사하고, 위험·욕설 표현으로 판정되면 여기에 기록한다.
--  메시지를 막지는 않는다. 기록이 생기면 그 사람의 페르소나에 표시가 남는다 (flag_count, flagged_at).
CREATE TABLE moderation_flags (
  id          bigserial PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id     uuid REFERENCES chat_rooms(id) ON DELETE SET NULL,
  message_id  bigint REFERENCES messages(id) ON DELETE SET NULL,
  -- 무엇을 검사했는지: 대화 메시지 / 페르소나 첫마디
  source      text NOT NULL CHECK (source IN ('message', 'opener')),
  -- 조정 API가 돌려준 분류 (예: harassment, hate, violence, self-harm)
  categories  text[] NOT NULL CHECK (cardinality(categories) >= 1),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX moderation_flags_user ON moderation_flags (user_id, created_at DESC);

ALTER TABLE personas ADD COLUMN flag_count integer NOT NULL DEFAULT 0 CHECK (flag_count >= 0);
ALTER TABLE personas ADD COLUMN flagged_at timestamptz;

-- 플래그가 기록되면 페르소나에 표시한다
CREATE FUNCTION mark_persona_flagged() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE personas SET flag_count = flag_count + 1, flagged_at = NEW.created_at WHERE user_id = NEW.user_id;
  RETURN NEW;
END $$;

CREATE TRIGGER moderation_flags_mark_persona
  AFTER INSERT ON moderation_flags
  FOR EACH ROW EXECUTE FUNCTION mark_persona_flagged();
