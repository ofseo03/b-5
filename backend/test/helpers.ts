import request from 'supertest';
import type { Express } from 'express';
import { vi } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { ClaudeCardWriter } from '../src/persona/cardWriter.js';

/** 가입 질문 답변 (온보딩은 이 순서대로 하나씩 제출된다) */
export const ANSWERS = [
  { questionId: 'weekend', text: '주말엔 카페에서 책을 읽고, 가끔 전시를 보러 가요' },
  { questionId: 'social', text: '천천히 친해지는 편이에요' },
  { questionId: 'tone', text: '다정하고 부드러운 말투가 편해요' },
  { questionId: 'values', text: '배려와 대화, 취향 공유를 소중하게 생각해요' },
  { questionId: 'conflict', text: '생각을 정리한 뒤 이야기하는 편이에요' },
  { questionId: 'ideal', text: '전시 보고 카페에서 천천히 이야기 나누기' },
];

export const HONG = '00000000-0000-4000-8000-000000000001';
export const YOUNGHEE = '00000000-0000-4000-8000-000000000003';

export async function signUp(app: Express, nickname = '산책하는 수달', animal = 'otter', password = '123456', gender = 'female') {
  const res = await request(app).post('/api/users').send({ nickname, animal, password, gender }).expect(201);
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

/** 구체화 대화의 추가 질문 (취미 섹션을 채우는 질문 고정) */
export const REFINE_QUESTION = { section: 'hobbies', text: '요즘 새로 해 보고 싶은 게 있나요?' };

/** 구체화 대화 요청에 대한 고정 응답: 추가 질문 요청이면 질문, 덧붙일 내용 요청이면 답변의 첫 낱말 */
function refineResponseOf(req: { system?: string; messages?: Array<{ content: string }> }) {
  if (req.system?.includes('추가 질문 하나를 만든다')) return REFINE_QUESTION;
  if (!req.system?.includes('새로 드러난 내용만 쓴다')) return null;
  const answer = /## 사용자의 답변\n(.*)/.exec(req.messages?.[0]?.content ?? '')?.[1] ?? '';
  return { content: [answer.split(' ')[0]] };
}

/** 가짜 Claude 클라이언트로 섹션별 고정 응답을 주는 카드 작성기 (테스트용) */
export function makeCardWriter(requests?: unknown[]) {
  const create = vi.fn().mockImplementation((req: { system?: string; messages?: Array<{ content: string }> }) => {
    requests?.push(req);
    return Promise.resolve({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: JSON.stringify(refineResponseOf(req) ?? sectionResponseOf(sectionOfRequest(req))) }],
    });
  });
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
export function answerOnboarding(app: Express, auth: Record<string, string>, answer: { questionId: string; text: string }) {
  return request(app).post('/api/me/onboarding/answer').set(auth).send({ answer });
}

/** 온보딩 전체를 순서대로 진행하고 페르소나를 만든다 */
export async function onboard(app: Express, nickname?: string, gender = 'male') {
  const s = await signUp(app, nickname, undefined, undefined, gender);
  for (const answer of ANSWERS) {
    await answerOnboarding(app, s.auth, answer).expect(200);
  }
  return s;
}
