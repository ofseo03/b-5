-- 008: 페르소나 구체화 대화
--
--  * persona_refinements: 페르소나 카드가 완성된 뒤 더 나누는 추가 대화. 질문 하나 + 답변 하나가 1회다.
--    - 사용자당 최대 5회 (turn 1~5)
--    - answer_text가 NULL이면 질문만 던져 놓은 상태이고, 한 사용자에 하나만 둘 수 있다
--    - 답변에서 새로 드러난 내용은 카드(personas)에 덧붙인다 (백엔드가 같은 트랜잭션에서 갱신)
--    - 카드가 없으면 시작할 수 없고, 사용자를 지우면 같이 지워진다

CREATE TABLE persona_refinements (
  user_id      uuid NOT NULL REFERENCES personas(user_id) ON DELETE CASCADE,
  turn         smallint NOT NULL CHECK (turn BETWEEN 1 AND 5),
  section      text NOT NULL CHECK (section IN ('hobbies', 'personality', 'tone', 'values', 'ideal')),
  question     varchar(200) NOT NULL CHECK (btrim(question) <> ''),
  answer_text  varchar(200) CHECK (answer_text IS NULL OR btrim(answer_text) <> ''),
  created_at   timestamptz NOT NULL DEFAULT now(),
  answered_at  timestamptz,
  PRIMARY KEY (user_id, turn)
);

-- 답하지 않은 질문은 한 번에 하나만
CREATE UNIQUE INDEX persona_refinements_one_pending ON persona_refinements (user_id) WHERE answer_text IS NULL;
