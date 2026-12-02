import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RemoteApi, toPersonaView } from '../../api/remote';

/** 백엔드(backend/src/app.ts)와 주고받는 요청 모양을 검사한다 */
type Call = { method: string; path: string; body: unknown; auth: string | null };

function fakeServer(routes: Record<string, (body: unknown) => unknown>) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname;
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ method, path, body, auth: headers.Authorization ?? null });
    const handler = routes[`${method} ${path}`];
    if (!handler) {
      return new Response(JSON.stringify({ error: { code: 'not_found', message: '없는 경로예요.' } }), { status: 404 });
    }
    return new Response(JSON.stringify(handler(body)), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

const META = {
  questions: [
    { id: 'weekend', title: '쉬는 날엔 주로 어떻게 보내요?' },
    { id: 'ideal', title: '보내고 싶은 하루' },
  ],
  maxFollowUps: 2,
  maxPersonaTurns: 5,
};

describe('RemoteApi — 백엔드 API 모양', () => {
  beforeEach(() => {
    // 실제 WebSocket 연결은 열지 않는다
    vi.stubGlobal(
      'WebSocket',
      class {
        close() {}
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('가입은 비밀번호를 함께 보내고, 로그인은 /api/auth/login을 쓴다', async () => {
    const calls = fakeServer({
      'POST /api/users': () => ({ user: { id: 'u1', nickname: '홍길동', animal: 'cat' }, token: 't1' }),
      'POST /api/auth/login': () => ({ user: { id: 'u1', nickname: '홍길동', animal: 'cat' }, token: 't2' }),
      'GET /api/me': () => ({ user: { id: 'u1', nickname: '홍길동', animal: 'cat' }, persona: null }),
    });
    const api = new RemoteApi('http://api.test');
    expect(api.accounts).toBe(true);
    await api.signUp('홍길동', 'cat', '123456');
    expect(calls[0]).toMatchObject({
      method: 'POST',
      path: '/api/users',
      body: { nickname: '홍길동', animal: 'cat', password: '123456' },
    });

    const session = await api.login('홍길동', '123456');
    expect(calls[1]).toMatchObject({ path: '/api/auth/login', body: { nickname: '홍길동', password: '123456' } });
    expect(calls[2]).toMatchObject({ method: 'GET', path: '/api/me', auth: 'Bearer t2' });
    expect(session.persona).toBeNull();
  });

  it('온보딩은 답변을 하나씩 보내고, 꼬리 질문·완성 카드를 화면용으로 바꾼다', async () => {
    const replies = [
      { step: 'followUp', followUp: { questionId: 'weekend_more', text: '조금 더 알려 줄래요?' } },
      { step: 'question', nextQuestion: META.questions[1] },
      {
        step: 'done',
        // 카드 작성 에이전트는 성격을 문자열 하나로 줄 수 있다
        persona: {
          hobbies: ['산책'],
          personality: '천천히 친해지는 편이에요',
          tone: '다정한 말투',
          values: ['배려'],
          ideal: '전시 보고 카페',
        },
      },
    ];
    const calls = fakeServer({
      'GET /api/meta': () => META,
      'GET /api/me/onboarding': () => ({ draft: null, nextQuestion: META.questions[0] }),
      'POST /api/me/onboarding/answer': () => replies.shift(),
    });
    const api = new RemoteApi('http://api.test');

    const first = await api.startOnboarding();
    expect(first).toMatchObject({ step: 'question', index: 0, total: 2, followUpsUsed: 0 });

    const fu = await api.answerOnboarding({ questionId: 'weekend', choiceIds: [], text: '산책해요' });
    expect(calls.at(-1)).toMatchObject({
      path: '/api/me/onboarding/answer',
      body: { answer: { questionId: 'weekend', text: '산책해요' } },
    });
    expect(fu).toMatchObject({
      step: 'followUp',
      index: 0,
      followUpsUsed: 0,
      question: { id: 'weekend_more', title: '조금 더 알려 줄래요?' },
    });

    const next = await api.answerOnboarding({ questionId: 'weekend_more', choiceIds: [], text: '한강 산책' });
    expect(next).toMatchObject({ step: 'question', index: 1, followUpsUsed: 1 });

    const done = await api.answerOnboarding({ questionId: 'ideal', choiceIds: [], text: '전시 보고 카페' });
    expect(done).toEqual({
      step: 'done',
      persona: {
        hobbies: ['산책'],
        personality: ['천천히 친해지는 편이에요'],
        tone: '다정한 말투',
        values: ['배려'],
        ideal: '전시 보고 카페',
        intro: '',
      },
    });
    expect(calls.some((c) => c.path === '/api/me/persona')).toBe(false);
  });

  it('진행 중인 꼬리 질문이 있으면 그 질문부터 이어서 한다', async () => {
    fakeServer({
      'GET /api/meta': () => META,
      'GET /api/me/onboarding': () => ({
        draft: { card: {}, answered: ['weekend'], followUpsUsed: 1 },
        followUp: { questionId: 'weekend_more', text: '조금 더?' },
      }),
    });
    const step = await new RemoteApi('http://api.test').startOnboarding();
    expect(step).toMatchObject({ step: 'followUp', followUpsUsed: 0, question: { id: 'weekend_more' } });
  });

  it('차단·신고는 /api/blocks, /api/reports로 보낸다', async () => {
    const calls = fakeServer({
      'POST /api/blocks': () => ({}),
      'POST /api/reports': () => ({ blocked: true }),
    });
    const api = new RemoteApi('http://api.test');
    await api.block('u2');
    await api.report({ targetId: 'u2', roomId: 'r1', reason: 'money', detail: '송금 요구' });
    expect(calls).toMatchObject([
      { method: 'POST', path: '/api/blocks', body: { targetId: 'u2' } },
      { method: 'POST', path: '/api/reports', body: { targetId: 'u2', roomId: 'r1', reason: 'money', detail: '송금 요구' } },
    ]);
  });

  it('실제 대화 요청은 /switch, 수락·거절은 /accept·/decline으로 보낸다', async () => {
    const room = { id: 'r1', mode: 'real', realRequestedAt: 1 };
    const calls = fakeServer({
      'POST /api/rooms/r1/switch': () => ({ room: { ...room, mode: 'persona' }, messages: [] }),
      'POST /api/rooms/r1/accept': () => ({ room, messages: [] }),
      'POST /api/rooms/r1/decline': () => ({}),
    });
    const api = new RemoteApi('http://api.test');
    expect((await api.switchToReal('r1')).room.mode).toBe('persona');
    expect((await api.acceptReal('r1')).room.mode).toBe('real');
    await api.declineReal('r1');
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /api/rooms/r1/switch',
      'POST /api/rooms/r1/accept',
      'POST /api/rooms/r1/decline',
    ]);
  });

  it('카드 고치기는 PUT /api/me/persona로 보내고, 한 줄 소개를 받는다', async () => {
    const card = { hobbies: ['독서'], personality: ['천천히 친해져요'], tone: '다정한 말투', values: [], ideal: '', intro: '안녕하세요' };
    const calls = fakeServer({ 'PUT /api/me/persona': (body) => ({ persona: body }) });
    const saved = await new RemoteApi('http://api.test').updatePersona(card);
    expect(calls[0]).toMatchObject({ method: 'PUT', path: '/api/me/persona', body: card });
    expect(saved).toEqual(card);
  });

  it('첫 마디 추천은 GET /api/rooms/:id/icebreakers', async () => {
    const calls = fakeServer({ 'GET /api/rooms/r1/icebreakers': () => ({ items: ['요즘 보는 영화 있어요?'] }) });
    expect(await new RemoteApi('http://api.test').icebreakers('r1')).toEqual(['요즘 보는 영화 있어요?']);
    expect(calls[0]).toMatchObject({ method: 'GET', path: '/api/rooms/r1/icebreakers' });
  });

  it('비밀번호 바꾸기는 PUT /api/me/password', async () => {
    const calls = fakeServer({ 'PUT /api/me/password': () => ({}) });
    await new RemoteApi('http://api.test').changePassword('123456', '24681357');
    expect(calls[0]).toMatchObject({
      method: 'PUT',
      path: '/api/me/password',
      body: { currentPassword: '123456', newPassword: '24681357' },
    });
  });

  it('차단 목록은 GET /api/blocks, 풀기는 DELETE /api/blocks/:id', async () => {
    const item = { profile: { id: 'u2', nickname: '홍길동', animal: 'fox', intro: '' }, blockedAt: 1 };
    const calls = fakeServer({ 'GET /api/blocks': () => ({ items: [item] }), 'DELETE /api/blocks/u2': () => ({}) });
    const api = new RemoteApi('http://api.test');
    expect(await api.listBlocks()).toEqual([item]);
    await api.unblock('u2');
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /api/blocks', 'DELETE /api/blocks/u2']);
  });

  it('비어 있는 페르소나는 null', () => {
    expect(toPersonaView(null)).toBeNull();
  });
});
