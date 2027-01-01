import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  userId: 'me',
  drafts: {} as Record<string, unknown>,
  write: vi.fn(),
}));
vi.mock('@/server/bfive/helpers', async (original) => {
  const actual = await original<typeof import('@/server/bfive/helpers')>();
  return {
    ...actual,
    requireUser: async () => ({ id: state.userId, nickname: '검사', age: 25, is_mock: false, session_version: 0 }),
    getDb: async () => ({
      from: (table: string) => {
        const query: Record<string, unknown> = {};
        let userId: string | null = null;
        query['select'] = () => query;
        query['eq'] = (column: string, value: string) => {
          if (column === 'user_id') userId = value;
          return query;
        };
        query['maybeSingle'] = async () => ({
          data: table === 'onboarding_drafts' && userId && state.drafts[userId] ? { draft: state.drafts[userId] } : null,
          error: null,
        });
        query['upsert'] = async (row: { user_id: string; draft: unknown }) => {
          if (table === 'onboarding_drafts') state.drafts[row.user_id] = JSON.parse(JSON.stringify(row.draft));
          return { error: null };
        };
        return query;
      },
    }),
  };
});
vi.mock('@/server/bfive/ai', async (original) => ({
  ...(await original<typeof import('@/server/bfive/ai')>()),
  writePersonaSection: state.write,
}));

import type { Api, OnboardingState } from '@/bfive/api/types';
import { QUESTIONS } from '@/bfive/data/questions';
import { Questionnaire } from '@/bfive/screens/Questionnaire';
import { answerOnboarding, getOnboarding, onboardingStateOf } from '@/server/bfive/service';

const [q1, q2] = [QUESTIONS[0]!, QUESTIONS[1]!];
const card = { hobbies: ['비밀 카드 내용'], personality: [], tone: '', values: [], ideal: '' };
const FOLLOW = '산책은 주로 어디로 가세요?';

beforeEach(() => {
  vi.clearAllMocks();
  state.userId = 'me';
  state.drafts = {};
});
afterEach(cleanup);

describe('토키 만들기: 이전 질문·답변 돌려주기 (서버)', () => {
  it('기본 질문에 답하면 그때 물어본 문장과 답변을 초안에 남기고, 다음 질문과 함께 돌려준다', async () => {
    state.write.mockResolvedValue({ kind: 'section', content: ['산책을 좋아해요.'] });
    const res = await answerOnboarding('t', { questionId: q1.id, text: '산책이요.' });
    expect(res).toMatchObject({ step: 'question', nextQuestion: { id: q2.id } });

    const got = await getOnboarding('t');
    expect(got.history).toEqual([{ questionId: q1.id, question: q1.title, answer: '산책이요.' }]);
    expect(got.nextQuestion?.id).toBe(q2.id);
    expect(got.draft).toEqual({ answered: [q1.id], followUpsUsed: 0 });
  });

  it('꼬리 질문을 기다리는 중에는 지나간 답변 뒤에 그 꼬리 질문을 돌려준다', async () => {
    state.write.mockResolvedValue({ kind: 'followUp', followUp: { text: FOLLOW } });
    await answerOnboarding('t', { questionId: q1.id, text: '산책이요.' });

    const got = await getOnboarding('t');
    expect(got.history).toEqual([{ questionId: q1.id, question: q1.title, answer: '산책이요.' }]);
    expect(got.followUp).toEqual({ questionId: `${q1.id}_more`, text: FOLLOW });
    expect(got.nextQuestion).toBeUndefined();
  });

  it('꼬리 질문에 답한 뒤에도 AI가 만든 꼬리 질문 문장이 남고, 카드 작성에 넘기는 내용은 그대로다', async () => {
    state.write.mockResolvedValueOnce({ kind: 'followUp', followUp: { text: FOLLOW } });
    await answerOnboarding('t', { questionId: q1.id, text: '산책이요.' });
    state.write.mockResolvedValueOnce({ kind: 'section', content: ['한강 산책을 좋아해요.'] });
    await answerOnboarding('t', { questionId: `${q1.id}_more`, text: '한강이요.' });

    const got = await getOnboarding('t');
    expect(got.history).toEqual([
      { questionId: q1.id, question: q1.title, answer: '산책이요.' },
      { questionId: `${q1.id}_more`, question: FOLLOW, answer: '한강이요.' },
    ]);
    expect(got.followUp).toBeUndefined();
    expect(got.nextQuestion?.id).toBe(q2.id);
    expect(got.draft).toEqual({ answered: [q1.id, `${q1.id}_more`], followUpsUsed: 1 });
    // 카드 작성에는 전과 같이 질문 id·답변 글과 원래 답변만 넘긴다
    expect(state.write.mock.calls[1]![0]).toMatchObject({
      question: { id: `${q1.id}_more`, title: FOLLOW },
      answer: { questionId: `${q1.id}_more`, text: '한강이요.' },
      previous: { title: q1.title, answer: '산책이요.' },
      allowFollowUp: false,
    });
  });

  it('질문 문장이 없는 기존 초안: 기본 질문은 제목으로 채우고, 꼬리 질문은 지어내지 않고 답변만 돌려준다', () => {
    const got = onboardingStateOf({
      answers: [
        { questionId: q1.id, text: '산책이요.' },
        { questionId: `${q1.id}_more`, text: '한강이요.' },
      ],
      card,
      pendingFollowUp: null,
      followUpsUsed: 1,
    });
    expect(got.history).toEqual([
      { questionId: q1.id, question: q1.title, answer: '산책이요.' },
      { questionId: `${q1.id}_more`, question: null, answer: '한강이요.' },
    ]);
    expect(got.nextQuestion?.id).toBe(q2.id);
  });

  it('작성 중인 토키 카드 내용은 응답에 담지 않는다', async () => {
    state.drafts['me'] = {
      answers: [{ questionId: q1.id, text: '산책이요.', question: q1.title }],
      card,
      pendingFollowUp: null,
      followUpsUsed: 0,
    };
    const got = await getOnboarding('t');
    expect(JSON.stringify(got)).not.toContain('비밀 카드 내용');
    expect(Object.keys(got).sort()).toEqual(['draft', 'history', 'nextQuestion']);
  });

  it('다른 계정의 대화는 돌려주지 않는다', async () => {
    state.drafts['other'] = {
      answers: [{ questionId: q1.id, text: '남의 답변', question: q1.title }],
      card,
      pendingFollowUp: null,
      followUpsUsed: 0,
    };
    const got = await getOnboarding('t');
    expect(got.history).toEqual([]);
    expect(got.draft).toBeNull();
    expect(got.nextQuestion?.id).toBe(q1.id);
  });
});

function show(stateNow: OnboardingState) {
  Element.prototype.scrollTo = () => {};
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  const api = { getOnboarding: vi.fn(async () => stateNow) } as unknown as Api;
  render(<Questionnaire api={api} onDone={() => {}} onBack={() => {}} onContinue={() => {}} animal={null} nickname="나" />);
}
/** 화면의 말풍선을 위에서부터: [보낸 쪽, 글] */
const bubbles = () =>
  [...document.querySelectorAll('.bubble-row')].map((row) => [
    row.classList.contains('bubble-row--me') ? 'me' : 'bot',
    row.querySelector('.bubble')?.textContent,
  ]);

describe('토키 만들기: 다시 들어왔을 때 화면', () => {
  it('기본 질문: 이전 질문·답변 뒤에 현재 질문이 한 번만 보인다', async () => {
    show(onboardingStateOf({ answers: [{ questionId: q1.id, text: '산책이요.', question: q1.title }], card, pendingFollowUp: null, followUpsUsed: 0 }));
    await screen.findByText(q2.title);
    expect(bubbles()).toEqual([
      ['bot', q1.title],
      ['me', '산책이요.'],
      ['bot', q2.title],
    ]);
  });

  it('꼬리 질문 대기 중: 이전 대화 뒤에 꼬리 질문이 한 번만 보인다', async () => {
    show(
      onboardingStateOf({
        answers: [{ questionId: q1.id, text: '산책이요.', question: q1.title }],
        card,
        pendingFollowUp: { questionId: `${q1.id}_more`, text: FOLLOW },
        followUpsUsed: 1,
      }),
    );
    await screen.findByText(FOLLOW);
    expect(bubbles()).toEqual([
      ['bot', q1.title],
      ['me', '산책이요.'],
      ['bot', FOLLOW],
    ]);
  });

  it('꼬리 질문에 답한 뒤: 꼬리 질문 문장과 답변이 남아 있다', async () => {
    show(
      onboardingStateOf({
        answers: [
          { questionId: q1.id, text: '산책이요.', question: q1.title },
          { questionId: `${q1.id}_more`, text: '한강이요.', question: FOLLOW },
        ],
        card,
        pendingFollowUp: null,
        followUpsUsed: 1,
      }),
    );
    await screen.findByText(q2.title);
    expect(bubbles()).toEqual([
      ['bot', q1.title],
      ['me', '산책이요.'],
      ['bot', FOLLOW],
      ['me', '한강이요.'],
      ['bot', q2.title],
    ]);
    // 진행률은 기본 질문 기준 그대로 (6개 중 1개)
    expect(screen.getByLabelText(/학습 정도/)).toBeTruthy();
  });

  it('기존 초안: 오류 없이 열리고, 문장을 알 수 없는 꼬리 질문은 답변만 보인다', async () => {
    show(
      onboardingStateOf({
        answers: [
          { questionId: q1.id, text: '산책이요.' },
          { questionId: `${q1.id}_more`, text: '한강이요.' },
        ],
        card,
        pendingFollowUp: null,
        followUpsUsed: 1,
      }),
    );
    await screen.findByText(q2.title);
    expect(bubbles()).toEqual([
      ['bot', q1.title],
      ['me', '산책이요.'],
      ['me', '한강이요.'],
      ['bot', q2.title],
    ]);
  });

  it('history가 없는 응답(이전 서버)도 현재 질문만으로 열린다', async () => {
    show({ draft: null, nextQuestion: { id: q1.id, title: q1.title } });
    await screen.findByText(q1.title);
    expect(bubbles()).toEqual([['bot', q1.title]]);
  });
});
