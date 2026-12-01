import type { Answer, FollowUpQuestion, Question } from '../types';

/** 꼬리 질문은 전체 흐름에서 최대 2개까지만 */
export const MAX_FOLLOW_UPS = 2;

/** 꼬리 질문을 던질 만큼 답변이 짧다고 보는 기준 (공백 제외 글자 수) — 백엔드 목업 카드 작성기와 같음 */
const SHORT_ANSWER = 6;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

/** 답변이 아주 짧으면 꼬리 질문을 한 번 던진다 (backend/src/persona/cardWriter.ts의 MockCardWriter와 같은 규칙) */
function followUpFor(id: string) {
  return (a: Answer): FollowUpQuestion | null =>
    a.text.replace(/\s/g, '').length < SHORT_ANSWER
      ? {
          id: `${id}_more`,
          parentId: id,
          title: `"${clip(a.text.trim(), 20)}"에 대해 조금만 더 자세히 알려 줄래요?`,
          textPlaceholder: '조금만 더 자세히 알려 주세요',
        }
      : null;
}

/**
 * 가입 질문 (서버 backend/src/domain/questions.ts와 같은 질문·순서).
 * 메인 질문은 정해져 있고, 답변은 사용자가 직접 입력한 자연어로만 받는다.
 */
export const QUESTIONS: Question[] = (
  [
    {
      id: 'weekend',
      title: '쉬는 날엔 주로 어떻게 보내요?',
      textPlaceholder: '예: 요즘은 주말에 집에서 영화를 몰아 봐요',
    },
    {
      id: 'social',
      title: '처음 만난 사람과는 어떤 편이에요?',
      textPlaceholder: '예: 말을 걸어 주면 잘 받는 편이에요',
    },
    {
      id: 'tone',
      title: '대화할 때 어떤 말투가 편해요?',
      helper: '내 AI 페르소나가 이 말투로 대화해요.',
      textPlaceholder: '예: 다정하고 부드러운 말투가 편해요',
    },
    {
      id: 'values',
      title: '관계에서 소중하게 생각하는 건 뭐예요?',
      textPlaceholder: '예: 솔직함과 배려를 소중하게 생각해요',
    },
    {
      id: 'conflict',
      title: '의견이 다를 때 나는 보통…',
      textPlaceholder: '예: 생각을 정리한 뒤 이야기하는 편이에요',
    },
    {
      id: 'ideal',
      title: '마음이 맞는 사람과 보내고 싶은 하루를 자유롭게 적어 주세요.',
      textPlaceholder: '예: 오후에 전시 보고, 조용한 카페에서 이야기 나누기',
    },
  ] as const
).map((q) => ({
  ...q,
  select: 'none' as const,
  choices: [],
  textRequired: true,
  followUp: followUpFor(q.id),
}));
