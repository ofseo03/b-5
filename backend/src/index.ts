import { createServer } from 'node:http';
import { createApp } from './app.js';
import { TokenSigner } from './auth.js';
import { createCardWriter } from './persona/cardWriter.js';
import { createPersonaEngine } from './persona/engine.js';
import { attachRealtime } from './realtime.js';
import { BFiveService } from './service.js';
import { MemoryStore } from './store/memoryStore.js';
import { PgStore } from './store/pgStore.js';
import type { Store } from './store/store.js';

const port = Number(process.env.PORT ?? 8787);
const store: Store = process.env.DATABASE_URL ? new PgStore(process.env.DATABASE_URL) : new MemoryStore();
const engine = createPersonaEngine();
const cardWriter = createCardWriter();
const signer = new TokenSigner();
const service = new BFiveService(store, engine, cardWriter, {
  mockReplyDelayMs: Number(process.env.MOCK_REPLY_DELAY_MS ?? 1200),
  dailySwipeLimit: Number(process.env.DAILY_SWIPE_LIMIT ?? 10),
});

const server = createServer(createApp(service, signer));
const realtime = attachRealtime(server, service, signer);

server.listen(port, () => {
  console.log(
    `B-Five API on http://localhost:${port} (store: ${process.env.DATABASE_URL ? 'postgres' : 'memory'}, persona: ${engine.name}, card writer: ${cardWriter.name})`,
  );
});

const shutdown = async () => {
  await realtime.close();
  server.close();
  await store.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
