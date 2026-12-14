import request from 'supertest';
import type { Express } from 'express';
import { vi } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { ClaudeCardWriter } from '../src/persona/cardWriter.js';

/** 가입 질문 답변 (온보딩은 이 순서대로 하나씩 제출된다) */
export const ANSWERS = [
  { questionId: 'weekend', text: '주말엔 카페에서 책을 읽고, 가끔 전시를 보러 가요' },
  { questionId: 'social', text: '천천히 친해지는 편이에요' },
  { questionId: 'newhobby', text: '도자기 공방에 가 보고 싶어요. 손으로 뭘 만드는 게 재밌어 보여서요' },
  { questionId: 'values', text: '배려와 대화, 취향 공유를 소중하게 생각해요' },
  { questionId: 'conflict', text: '생각을 정리한 뒤 이야기하는 편이에요' },
  { questionId: 'ideal', text: '전시 보고 카페에서 천천히 이야기 나누기' },
];

export const HONG = '00000000-0000-4000-8000-000000000001';
/** 페르소나 문서 원문(doc)이 있는 가상 프로필 */
export const SEONDAL = '00000000-0000-4000-8000-000000000031';
export const GYEWOL = '00000000-0000-4000-8000-000000000032';
export const YOUNGHEE = '00000000-0000-4000-8000-000000000003';

/** 가입: 사진을 주지 않으면 성별에 맞는 첫 번째 사람 캐릭터(M01·F01)를 고른다 */
export async function signUp(app: Express, nickname = '산책하는 수달', photo?: string, password = '123456', gender = 'female') {
  const pick = photo ?? (gender === 'male' ? '/profiles/M01.webp' : '/profiles/F01.webp');
  const res = await request(app).post('/api/users').send({ nickname, photo: pick, password, gender }).expect(201);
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

/** 테스트 카드 작성기가 쓰는 카드 문장 (카드는 라벨이 아니라 문장으로 쓴다) */
export const CARD = {
  hobbies: ['조용한 카페를 찾아다니는 걸 좋아해요.', '카페에서 책 읽는 시간을 즐겨요.', '가끔 전시를 보러 가요.'],
  personality: '천천히 다가가는 신중한 편이에요.',
  tone: '다정하고 부드러운 말투를 편하게 느껴요.',
  values: ['서로를 배려하는 마음을 소중히 여겨요.', '대화가 잘 통하는 걸 중요하게 생각해요.', '취향을 나누는 즐거움을 아껴요.'],
  ideal: '오후에 전시를 보고 카페에서 천천히 이야기 나누는 하루',
};

/** 섹션별 고정 응답 */
function sectionResponseOf(section: string | undefined) {
  switch (section) {
    case 'hobbies':
      return { content: CARD.hobbies };
    case 'personality':
      return { content: CARD.personality };
    case 'tone':
      return { content: CARD.tone };
    case 'values':
      return { content: CARD.values };
    default:
      return { content: CARD.ideal };
  }
}

/** 구체화 대화의 추가 질문 (취미 섹션을 채우는 질문 고정) */
export const REFINE_QUESTION = { section: 'hobbies', text: '요즘 새로 해 보고 싶은 게 있나요?' };

/** 상태 메시지 추천 고정 응답 (AI 기본값은 첫 번째 문장) */
export const INTRO_SUGGESTIONS = ['카페에서 책 읽는 주말을 좋아해요.', '천천히 친해지는 편이에요.', '전시 보고 이야기 나누는 하루가 좋아요.'];

/** 구체화 대화 요청에 대한 고정 응답: 추가 질문 요청이면 질문, 덧붙일 내용 요청이면 답변 문장 그대로 */
function refineResponseOf(req: { system?: string; messages?: Array<{ content: string }> }) {
  if (req.system?.includes('상태 메시지 추천 에이전트')) return { suggestions: INTRO_SUGGESTIONS };
  if (req.system?.includes('추가 질문 하나를 만든다')) return REFINE_QUESTION;
  if (!req.system?.includes('새로 드러난 내용만 쓴다')) return null;
  const answer = /## 사용자의 답변\n(.*)/.exec(req.messages?.[0]?.content ?? '')?.[1] ?? '';
  return { content: [answer] };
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
export function makeCardWriterWithFollowUp(
  requests?: Array<{ system?: string; messages?: Array<{ content: string }> }>,
  /** 작성기가 돌려주는 꼬리 질문 id (서버는 이 값을 믿지 않고 "<질문 id>_more"로 정한다) */
  followUpId = 'weekend_more',
) {
  const create = vi.fn().mockImplementation((req: { system?: string; messages?: Array<{ content: string }> }) => {
    requests?.push(req);
    const isWeekend = req.messages?.[0]?.content?.includes('(weekend)') ?? false;
    if (isWeekend) {
      return Promise.resolve({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: JSON.stringify({ followUp: { questionId: followUpId, text: '그중 요즘 가장 빠져 있는 건 뭐예요?' } }) }],
      });
    }
    return Promise.resolve({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: JSON.stringify(sectionResponseOf(sectionOfRequest(req))) }],
    });
  });
  return new ClaudeCardWriter({ beta: { messages: { create } } } as unknown as Anthropic);
}

/** 꼬리 질문이 허용될 때마다 꼬리 질문을 반환하는 카드 작성기 (테스트용: 질문마다 1개 한도 확인) */
export function makeCardWriterAlwaysFollowUp() {
  const create = vi.fn().mockImplementation((req: { system?: string; messages?: Array<{ content: string }> }) => {
    const id = req.messages?.[0]?.content?.match(/## 질문 \((\w+)\)/)?.[1];
    if (id && req.system?.includes('꼬리 질문을 수행')) {
      return Promise.resolve({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: JSON.stringify({ followUp: { questionId: `${id}_more`, text: '조금 더 들려줄래요?' } }) }],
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

/** 온보딩 전체를 순서대로 진행하고 토키를 만든다 */
export async function onboard(app: Express, nickname?: string, gender = 'male') {
  const s = await signUp(app, nickname, undefined, undefined, gender);
  for (const answer of ANSWERS) {
    await answerOnboarding(app, s.auth, answer).expect(200);
  }
  return s;
}
