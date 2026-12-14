import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { TokenSigner } from '../src/auth.js';
import { loadConfig } from '../src/config.js';
import { MockPersonaEngine } from '../src/persona/engine.js';
import { BFiveService } from '../src/service.js';
import { MemoryStore } from '../src/store/memoryStore.js';
import { makeCardWriter } from './helpers.js';

/** 기존 흐름(토키 먼저) 테스트는 설문 실험 A그룹으로 고정한다. B그룹은 survey.test.ts에서 따로 확인한다 */
const GROUP_A = { assignGroup: () => 'A' as const };

describe('서버 설정', () => {
  it('기본값: CORS 모두 허용, 하루 10명', () => {
    expect(loadConfig({})).toEqual({ port: 8787, corsOrigins: ['*'], dailySwipeLimit: 10, mockReplyDelayMs: 1200, adminPassword: null, trustProxy: 0 });
  });

  it('TRUST_PROXY: 앞에 둔 프록시 수 (숫자가 아니거나 음수면 0)', () => {
    expect(loadConfig({ TRUST_PROXY: '1' }).trustProxy).toBe(1);
    expect(loadConfig({ TRUST_PROXY: 'yes' }).trustProxy).toBe(0);
    expect(loadConfig({ TRUST_PROXY: '-2' }).trustProxy).toBe(0);
  });

  it('관리자 비밀번호: ADMIN_PASSWORD에서만 읽고, 없거나 4자보다 짧으면 null (관리자 모드 닫힘)', () => {
    expect(loadConfig({ ADMIN_PASSWORD: ' 4321 ' }).adminPassword).toBe('4321');
    expect(loadConfig({ ADMIN_PASSWORD: '12' }).adminPassword).toBeNull();
  });

  it('숫자가 아닌 값이 들어오면 기본값을 쓴다 (추천이 빈 목록이 되지 않게)', () => {
    expect(loadConfig({ DAILY_SWIPE_LIMIT: 'ten', MOCK_REPLY_DELAY_MS: '' })).toMatchObject({ dailySwipeLimit: 10, mockReplyDelayMs: 1200 });
    expect(loadConfig({ DAILY_SWIPE_LIMIT: '0' }).dailySwipeLimit).toBe(0);
    expect(loadConfig({ DAILY_SWIPE_LIMIT: ' 3 ' }).dailySwipeLimit).toBe(3);
  });

  it('프론트엔드 주소는 쉼표로 여러 개 쓸 수 있다', () => {
    expect(loadConfig({ CORS_ORIGIN: 'https://a.example/, https://b.example' }).corsOrigins).toEqual(['https://a.example', 'https://b.example']);
  });
});

describe('CORS', () => {
  const service = () => new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter(), GROUP_A);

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
