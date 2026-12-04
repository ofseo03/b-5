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
  /** 연결마다 토큰의 세션 버전 */
  const versions = new WeakMap<WebSocket, number>();

  wss.on('connection', async (ws, req) => {
    const token = signer.verify(new URL(req.url ?? '', 'http://localhost').searchParams.get('token'));
    const user = token ? await service.requireUser(token.userId).catch(() => null) : null;
    if (!token || !user || user.sessionVersion !== token.version) {
      ws.close(4401, 'unauthorized');
      return;
    }
    const userId = token.userId;
    versions.set(ws, token.version);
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
    if (e.type === 'session') {
      // 비밀번호가 바뀌기 전 토큰으로 연결된 기기를 끊는다
      for (const ws of targets) if ((versions.get(ws) ?? 0) < e.version) ws.close(4401, 'session_expired');
      return;
    }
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
