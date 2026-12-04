import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { TokenSigner } from '../src/auth.js';
import { loadConfig } from '../src/config.js';
import { MockPersonaEngine } from '../src/persona/engine.js';
import { BFiveService } from '../src/service.js';
import { MemoryStore } from '../src/store/memoryStore.js';
import { makeCardWriter } from './helpers.js';

describe('서버 설정', () => {
  it('기본값: CORS 모두 허용, 하루 10명', () => {
    expect(loadConfig({})).toEqual({ port: 8787, corsOrigins: ['*'], dailySwipeLimit: 10, mockReplyDelayMs: 1200 });
  });

  it('프론트엔드 주소는 쉼표로 여러 개 쓸 수 있다', () => {
    expect(loadConfig({ CORS_ORIGIN: 'https://a.example/, https://b.example' }).corsOrigins).toEqual(['https://a.example', 'https://b.example']);
  });
});

describe('CORS', () => {
  const service = () => new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter());

  it('허용한 주소에만 그 주소를 돌려준다', async () => {
    const app = createApp(service(), new TokenSigner('t'), { corsOrigins: ['https://a.example'] });
    const ok = await request(app).get('/api/health').set('Origin', 'https://a.example');
    expect(ok.headers['access-control-allow-origin']).toBe('https://a.example');
    const other = await request(app).get('/api/health').set('Origin', 'https://evil.example');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('개발용 *는 모두 허용한다', async () => {
    const app = createApp(service(), new TokenSigner('t'), { corsOrigins: ['*'] });
    const res = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
    expect(res.headers['access-control-allow-origin']).toBe('*');
  });
});
