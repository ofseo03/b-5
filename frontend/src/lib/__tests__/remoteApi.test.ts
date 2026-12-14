import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NETWORK_ERROR_MESSAGE, RemoteApi } from '../../api/remote';

/** 백엔드(backend/src/app.ts)로 보내는 요청 모양을 검사한다 */
type Call = { method: string; path: string; body: unknown };

function fakeServer(routes: Record<string, (body: unknown) => unknown>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const path = new URL(url).pathname;
      const method = init.method ?? 'GET';
      calls.push({ method, path, body: init.body ? JSON.parse(String(init.body)) : undefined });
      const handler = routes[`${method} ${path}`];
      if (!handler) return new Response(JSON.stringify({ error: { code: 'not_found', message: '없는 경로예요.' } }), { status: 404 });
      return new Response(JSON.stringify(handler(undefined) ?? {}), { status: 200 });
    }),
  );
  return calls;
}

describe('RemoteApi — 백엔드 API 모양', () => {
  beforeEach(() => {
    vi.stubGlobal('WebSocket', class {
      close() {}
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('실제 대화 요청은 /switch, 수락·거절은 /accept·/decline', async () => {
    const calls = fakeServer({
      'POST /api/rooms/r1/switch': () => ({ room: { id: 'r1', mode: 'persona', realRequestedAt: 1 }, messages: [] }),
      'POST /api/rooms/r1/accept': () => ({ room: { id: 'r1', mode: 'real' }, messages: [] }),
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

  it('상태 메시지 경로: 읽기·AI 추천·저장', async () => {
    const calls = fakeServer({
      'GET /api/me/intro': () => ({ intro: '카페를 좋아해요.', saved: true }),
      'POST /api/me/intro/suggestions': () => ({ suggestions: ['하나', '둘'] }),
      'PUT /api/me/intro': () => ({ intro: '직접 쓴 글' }),
    });
    const api = new RemoteApi('http://api.test');
    expect(await api.getIntro()).toEqual({ intro: '카페를 좋아해요.', saved: true });
    expect(await api.suggestIntros()).toEqual(['하나', '둘']);
    expect(await api.setIntro('직접 쓴 글')).toBe('직접 쓴 글');
    expect(calls).toEqual([
      { method: 'GET', path: '/api/me/intro', body: undefined },
      { method: 'POST', path: '/api/me/intro/suggestions', body: undefined },
      { method: 'PUT', path: '/api/me/intro', body: { text: '직접 쓴 글' } },
    ]);
  });

  it('구체화 대화 경로: 상태·다음 질문·답변', async () => {
    const calls = fakeServer({
      'GET /api/me/refine': () => ({ turns: 0, maxTurns: 5, question: null }),
      'POST /api/me/refine/question': () => ({ turns: 0, maxTurns: 5, question: { text: '요즘 뭐에 빠져 있나요?' } }),
      'POST /api/me/refine/answer': () => ({ turns: 1, maxTurns: 5, question: null }),
    });
    const api = new RemoteApi('http://api.test');
    expect((await api.getRefine()).turns).toBe(0);
    expect((await api.nextRefineQuestion()).question?.text).toBe('요즘 뭐에 빠져 있나요?');
    expect((await api.answerRefine('등산을 시작했어요')).turns).toBe(1);
    expect(calls).toEqual([
      { method: 'GET', path: '/api/me/refine', body: undefined },
      { method: 'POST', path: '/api/me/refine/question', body: undefined },
      { method: 'POST', path: '/api/me/refine/answer', body: { text: '등산을 시작했어요' } },
    ]);
  });

  it('차단·신고·차단 목록·풀기 경로', async () => {
    const calls = fakeServer({
      'POST /api/blocks': () => ({}),
      'POST /api/reports': () => ({ blocked: true }),
      'GET /api/blocks': () => ({ items: [] }),
      'DELETE /api/blocks/u2': () => ({}),
    });
    const api = new RemoteApi('http://api.test');
    await api.block('u2');
    await api.report({ targetId: 'u2', roomId: 'r1', reason: 'money', detail: '송금 요구' });
    expect(await api.listBlocks()).toEqual([]);
    await api.unblock('u2');
    expect(calls).toMatchObject([
      { method: 'POST', path: '/api/blocks', body: { targetId: 'u2' } },
      { method: 'POST', path: '/api/reports', body: { targetId: 'u2', roomId: 'r1', reason: 'money', detail: '송금 요구' } },
      { method: 'GET', path: '/api/blocks' },
      { method: 'DELETE', path: '/api/blocks/u2' },
    ]);
  });

  it('비밀번호를 바꾸면 새 토큰으로 이어간다', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        seen.push(String((init.headers as Record<string, string> | undefined)?.Authorization ?? ''));
        const path = new URL(url).pathname;
        if (path === '/api/me/password') return new Response(JSON.stringify({ token: 'new-token' }), { status: 200 });
        return new Response(JSON.stringify({ user: { id: 'u1' }, persona: null }), { status: 200 });
      }),
    );
    const api = new RemoteApi('http://api.test');
    await api.changePassword('123456', '24681357');
    await api.restore();
    expect(seen.at(-1)).toBe('Bearer new-token');
  });

  it('관리자 설문 집계는 기간과 역할(요청한 사람·요청을 받은 사람)을 같이 보낸다', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url.replace('http://api.test', ''));
        return new Response('{}', { status: 200 });
      }),
    );
    const api = new RemoteApi('http://api.test');
    await api.surveySummary('7d', '0000');
    await api.surveySummary('all', '0000', 'partner');
    expect(urls).toEqual(['/api/admin/survey/summary?range=7d&role=initiator', '/api/admin/survey/summary?range=all&role=partner']);
  });

  it('서버에 닿지 못하면 브라우저의 영어 오류 대신 우리 말 오류(network)로 알린다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const api = new RemoteApi('http://api.test');
    await expect(api.listRooms()).rejects.toMatchObject({ status: 0, code: 'network', message: NETWORK_ERROR_MESSAGE });
    expect(NETWORK_ERROR_MESSAGE).toMatch(/연결/);
  });

  it('메시지를 보낼 때 보고 있던 단계(phase)를 같이 보낸다', async () => {
    const calls = fakeServer({
      'POST /api/rooms/r1/messages': () => ({ room: { id: 'r1', mode: 'persona' }, messages: [] }),
    });
    const api = new RemoteApi('http://api.test');
    await api.send('r1', '안녕하세요', 'persona');
    await api.send('r1', '안녕하세요');
    expect(calls.map((c) => c.body)).toEqual([{ text: '안녕하세요', phase: 'persona' }, { text: '안녕하세요' }]);
  });

  it('실시간 연결이 끊겼다가 다시 이어지면 화면이 다시 불러오도록 sync를 알린다', async () => {
    vi.useFakeTimers();
    try {
      const sockets: Array<{ onopen?: () => void; onclose?: (ev: { code: number }) => void; close: () => void }> = [];
      vi.stubGlobal(
        'WebSocket',
        class {
          onopen?: () => void;
          onclose?: (ev: { code: number }) => void;
          constructor() {
            sockets.push(this);
          }
          close() {}
        },
      );
      fakeServer({ 'POST /api/auth/login': () => ({ token: 't1' }), 'GET /api/me': () => ({ user: { id: 'u1' }, hasPersona: true, hasOpener: true }) });
      const api = new RemoteApi('http://api.test');
      const events: string[] = [];
      api.subscribe((e) => events.push(e.type));
      await api.login('산책하는 수달', '123456');
      sockets[0].onopen?.();
      expect(events).toEqual([]); // 처음 이어질 때는 알리지 않는다
      sockets[0].onclose?.({ code: 1006 });
      await vi.advanceTimersByTimeAsync(1100);
      expect(sockets).toHaveLength(2);
      sockets[1].onopen?.();
      expect(events).toEqual(['sync']);
      api.logout();
    } finally {
      vi.useRealTimers();
    }
  });
});
