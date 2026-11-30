import request from 'supertest';
import type { Express } from 'express';
import { vi } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { ClaudeCardWriter } from '../src/persona/cardWriter.js';

/** 가입 질문 답변 (온보딩은 이 순서대로 하나씩 제출된다) */
export const ANSWERS = [
  { questionId: 'weekend', choiceIds: ['cafe', 'book', 'exhibit'], text: '' },
  { questionId: 'social', choiceIds: ['slow'], text: '' },
  { questionId: 'tone', choiceIds: ['warm'], text: '' },
  { questionId: 'values', choiceIds: ['care', 'talk', 'taste'], text: '' },
  { questionId: 'conflict', choiceIds: ['think'], text: '' },
  { questionId: 'ideal', choiceIds: [], text: '전시 보고 카페에서 천천히 이야기 나누기' },
];

export const HONG = '00000000-0000-4000-8000-000000000001';
export const YOUNGHEE = '00000000-0000-4000-8000-000000000003';

export async function signUp(app: Express, nickname = '산책하는 수달', animal = 'otter', password = '123456') {
  const res = await request(app).post('/api/users').send({ nickname, animal, password }).expect(201);
  const token = res.body.token as string;
  const auth = { Authorization: `Bearer ${token}` };
  return { token, auth, user: res.body.user as { id: string }, password };
}

/** 로그인 요청 (supertest Test 객체를 반환해 .expect 체이닝 가능) */
export function login(app: Express, nickname: string, password: string) {
  return request(app).post('/api/auth/login').send({ nickname, password });
}

/** Claude 요청(system 프롬프트)에서 섹션을 추출한다 */
function sectionOfRequest(req: { system?: string }): string | undefined {
  return /이번에 작성할 섹션: (\w+)/.exec(req.system ?? '')?.[1];
}

/** 섹션별 고정 응답 */
function sectionResponseOf(section: string | undefined) {
  switch (section) {
    case 'hobbies':
      return { content: ['카페 탐방', '독서', '전시·공연'] };
    case 'personality':
      return { content: '천천히 다가가는 신중한 편' };
    case 'tone':
      return { content: '다정하고 부드러운 말투' };
    case 'values':
      return { content: ['배려', '대화가 잘 통하는 것', '취향 공유'] };
    default:
      return { content: '오후에 전시 보고 카페에서 천천히 이야기 나누기' };
  }
}

/** 가짜 Claude 클라이언트로 섹션별 고정 응답을 주는 카드 작성기 (테스트용) */
export function makeCardWriter() {
  const create = vi.fn().mockImplementation((req: { system?: string }) =>
    Promise.resolve({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: JSON.stringify(sectionResponseOf(sectionOfRequest(req))) }],
    }),
  );
  return new ClaudeCardWriter({ beta: { messages: { create } } } as unknown as Anthropic);
}

/** 주말 질문(weekend)에서만 꼬리 질문을 반환하는 카드 작성기 (테스트용) */
export function makeCardWriterWithFollowUp() {
  const create = vi.fn().mockImplementation((req: { system?: string; messages?: Array<{ content: string }> }) => {
    const isWeekend = req.messages?.[0]?.content?.includes('(weekend)') ?? false;
    if (isWeekend) {
      return Promise.resolve({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: JSON.stringify({ followUp: { questionId: 'weekend_more', text: '그중 요즘 가장 빠져 있는 건 뭐예요?' } }) }],
      });
    }
    return Promise.resolve({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: JSON.stringify(sectionResponseOf(sectionOfRequest(req))) }],
    });
  });
  return new ClaudeCardWriter({ beta: { messages: { create } } } as unknown as Anthropic);
}

/** 온보딩 답변 하나를 제출한다 */
export function answerOnboarding(app: Express, auth: Record<string, string>, answer: { questionId: string; choiceIds: string[]; text?: string }) {
  return request(app).post('/api/me/onboarding/answer').set(auth).send({ answer });
}

/** 온보딩 전체를 순서대로 진행하고 페르소나를 만든다 */
export async function onboard(app: Express, nickname?: string) {
  const s = await signUp(app, nickname);
  for (const answer of ANSWERS) {
    await answerOnboarding(app, s.auth, answer).expect(200);
  }
  return s;
}
