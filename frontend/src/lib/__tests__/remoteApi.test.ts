import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RemoteApi } from '../../api/remote';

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

  it('상태 메시지는 카드의 한 줄 소개로 저장한다 (GET /api/me → PUT /api/me/persona)', async () => {
    const card = { hobbies: ['독서'], personality: ['천천히 친해져요'], tone: '다정한 말투', values: [], ideal: '' };
    const calls = fakeServer({
      'GET /api/me': () => ({ user: { id: 'u1', nickname: '홍길동', animal: 'cat' }, persona: { ...card, intro: '예전 소개' } }),
      'PUT /api/me/persona': () => ({ persona: { ...card, intro: '새 소개' } }),
    });
    const api = new RemoteApi('http://api.test');
    expect(await api.getStatus()).toBe('예전 소개');
    await api.setStatus('새 소개');
    expect(calls.at(-1)).toMatchObject({ method: 'PUT', path: '/api/me/persona', body: { ...card, intro: '새 소개' } });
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
});
