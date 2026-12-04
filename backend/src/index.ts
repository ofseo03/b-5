import { createServer } from 'node:http';
import { createApp } from './app.js';
import { TokenSigner } from './auth.js';
import { ConfigError, loadConfig } from './config.js';
import { createCardWriter } from './persona/cardWriter.js';
import { createPersonaEngine } from './persona/engine.js';
import { attachRealtime } from './realtime.js';
import { BFiveService } from './service.js';
import { MemoryStore } from './store/memoryStore.js';
import { PgStore } from './store/pgStore.js';
import type { Store } from './store/store.js';

let config: ReturnType<typeof loadConfig>;
try {
  config = loadConfig();
} catch (err) {
  // 운영에서 위험한 설정이면 서버를 띄우지 않는다
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}
const port = config.port;
const store: Store = process.env.DATABASE_URL ? new PgStore(process.env.DATABASE_URL) : new MemoryStore();
const engine = createPersonaEngine();
const cardWriter = createCardWriter();
const signer = new TokenSigner();
const service = new BFiveService(store, engine, cardWriter, {
  mockReplyDelayMs: config.mockReplyDelayMs,
  showMockProfiles: config.showMockProfiles,
});

const server = createServer(createApp(service, signer, { corsOrigins: config.corsOrigins }));
const realtime = attachRealtime(server, service, signer);

server.listen(port, () => {
  console.log(
    `B-Five API on http://localhost:${port} (store: ${process.env.DATABASE_URL ? 'postgres' : 'memory'}, persona: ${engine.name}, card writer: ${cardWriter.name}, mock profiles: ${config.showMockProfiles ? 'on' : 'off'})`,
  );
  // 추천 일치도 색인을 미리 채운다. 끝나기 전에 온 추천 요청은 이 작업이 끝날 때까지 기다린다
  const started = Date.now();
  store
    .warmUp?.()
    .then(() => console.log(`match index ready in ${Date.now() - started}ms`))
    .catch((err) => console.error('match index warm-up failed (will retry on first recommend):', err));
});

const shutdown = async () => {
  await realtime.close();
  server.close();
  await store.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
