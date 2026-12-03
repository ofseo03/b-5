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

});
