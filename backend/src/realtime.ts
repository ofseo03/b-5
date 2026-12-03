import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { TokenSigner } from './auth.js';
import { messageDto } from './serialize.js';
import type { BFiveService, ServiceEvent } from './service.js';

/**
 * 실시간 전달: ws://host/ws?token=...
 * 서버 → 클라이언트 이벤트만 있다 (메시지 전송은 REST로).
 * 이벤트는 서비스가 공개 규칙을 적용한 뒤 받는 사람별로 만든다.
 */
export function attachRealtime(server: Server, service: BFiveService, signer: TokenSigner) {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const sockets = new Map<string, Set<WebSocket>>();

  wss.on('connection', (ws, req) => {
    const token = new URL(req.url ?? '', 'http://localhost').searchParams.get('token');
    const userId = signer.verify(token);
    if (!userId) {
      ws.close(4401, 'unauthorized');
      return;
    }
    const set = sockets.get(userId) ?? new Set();
    set.add(ws);
    sockets.set(userId, set);
    ws.on('close', () => {
      set.delete(ws);
      if (set.size === 0) sockets.delete(userId);
    });
    ws.send(JSON.stringify({ type: 'ready' }));
  });

  const onEvent = (e: ServiceEvent) => {
    const targets = sockets.get(e.userId);
    if (!targets) return;
    const payload =
      e.type === 'message'
        ? { type: 'message', roomId: e.roomId, message: messageDto(e.message, e.userId) }
        : { type: 'room', roomId: e.room.id, mode: e.room.mode, personaTurns: e.room.personaTurns };
    const data = JSON.stringify(payload);
    for (const ws of targets) if (ws.readyState === ws.OPEN) ws.send(data);
  };
  service.events.on('event', onEvent);

  return {
    close: () => {
      service.events.off('event', onEvent);
      for (const ws of wss.clients) ws.terminate();
      return new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}
