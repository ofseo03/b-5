-- 003: 온보딩 진행 상태
--
--  * onboarding_drafts: 가입 질문에 하나씩 답하는 동안의 진행 상태(답변, 카드 초안, 꼬리 질문).
--    지금까지는 서버 메모리에만 있어서, 서버가 다시 시작되면 처음부터 다시 답해야 했다.
--    페르소나 카드가 완성되면 지운다.

CREATE TABLE onboarding_drafts (
  user_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  -- { answers: [{questionId, text}], card: {...}, pendingFollowUp: {questionId, text} | null, followUpsUsed }
  draft       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
