import { createServer } from 'node:http';
import { createApp } from './app.js';
import { TokenSigner } from './auth.js';
import { loadConfig } from './config.js';
import { createModerator } from './moderation.js';
import { createCardWriter } from './persona/cardWriter.js';
import { createPersonaEngine } from './persona/engine.js';
import { attachRealtime } from './realtime.js';
import { BFiveService } from './service.js';
import { MemoryStore } from './store/memoryStore.js';
import { PgStore } from './store/pgStore.js';
import type { Store } from './store/store.js';

const config = loadConfig();
const port = config.port;
const store: Store = process.env.DATABASE_URL ? new PgStore(process.env.DATABASE_URL) : new MemoryStore();
const engine = createPersonaEngine();
const cardWriter = createCardWriter();
const moderator = createModerator();
const signer = new TokenSigner();
const service = new BFiveService(store, engine, cardWriter, {
  mockReplyDelayMs: config.mockReplyDelayMs,
  dailySwipeLimit: config.dailySwipeLimit,
  moderator,
});

const server = createServer(createApp(service, signer, { corsOrigins: config.corsOrigins, adminPassword: config.adminPassword, trustProxy: config.trustProxy }));
const realtime = attachRealtime(server, service, signer);

server.listen(port, () => {
  console.log(
    `똑똑 API on http://localhost:${port} (store: ${process.env.DATABASE_URL ? 'postgres' : 'memory'}, persona: ${engine.name}, card writer: ${cardWriter.name}, moderation: ${moderator.name})`,
  );
});

const shutdown = async () => {
  await realtime.close();
  server.close();
  // 아직 끝나지 않은 위험·욕설 검사(플래그)와 토키 대화에서 배우기(카드 덧붙이기)가 끝나길 기다린 뒤 저장소를 닫는다
  await service.backgroundIdle();
  await store.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
