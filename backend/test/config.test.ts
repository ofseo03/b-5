import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { TokenSigner } from '../src/auth.js';
import { ConfigError, loadConfig } from '../src/config.js';
import { MockPersonaEngine } from '../src/persona/engine.js';
import { BFiveService } from '../src/service.js';
import { MemoryStore } from '../src/store/memoryStore.js';
import { HONG, makeCardWriter, onboard } from './helpers.js';

const SECRET = 'x'.repeat(32);

describe('서버 설정', () => {
  it('개발 기본값: CORS 모두 허용, 가상 프로필 켜짐, 하루 10명', () => {
    expect(loadConfig({})).toMatchObject({ production: false, corsOrigins: ['*'], showMockProfiles: true, dailySwipeLimit: 10 });
  });

  it('운영에서는 SESSION_SECRET(32자 이상)과 CORS_ORIGIN이 필요하고, *는 안 된다', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(ConfigError);
    expect(() => loadConfig({ NODE_ENV: 'production', SESSION_SECRET: 'short', CORS_ORIGIN: 'https://a.example' })).toThrow(/32자/);
    expect(() => loadConfig({ NODE_ENV: 'production', SESSION_SECRET: SECRET })).toThrow(/CORS_ORIGIN/);
    expect(() => loadConfig({ NODE_ENV: 'production', SESSION_SECRET: SECRET, CORS_ORIGIN: '*' })).toThrow(/\*/);
  });

  it('운영 기본은 가상 프로필 꺼짐, 주소는 여러 개 쓸 수 있다', () => {
    const c = loadConfig({ NODE_ENV: 'production', SESSION_SECRET: SECRET, CORS_ORIGIN: 'https://a.example/, https://b.example' });
    expect(c).toMatchObject({ showMockProfiles: false, corsOrigins: ['https://a.example', 'https://b.example'] });
    expect(loadConfig({ NODE_ENV: 'production', SESSION_SECRET: SECRET, CORS_ORIGIN: 'https://a.example', MOCK_PROFILES: 'on' }).showMockProfiles).toBe(true);
    expect(() => loadConfig({ MOCK_PROFILES: 'maybe' })).toThrow(/MOCK_PROFILES/);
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

describe('가상 프로필 끄기', () => {
  it('끄면 추천에 나오지 않고, 스와이프도 할 수 없다', async () => {
    const app = createApp(
      new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter(), { showMockProfiles: false }),
      new TokenSigner('t'),
    );
    const me = await onboard(app, '실제만수달');
    const other = await onboard(app, '실제만곰', 'female');
    const { body } = await request(app).get('/api/recommendations').set(me.auth).expect(200);
    expect(body.items.map((x: { profile: { id: string } }) => x.profile.id)).toEqual([other.user.id]);
    await request(app).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true }).expect(404);
  });
});
