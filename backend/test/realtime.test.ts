import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { TokenSigner } from '../src/auth.js';

import { MockPersonaEngine } from '../src/persona/engine.js';
import { attachRealtime } from '../src/realtime.js';
import { BFiveService } from '../src/service.js';
import { MemoryStore } from '../src/store/memoryStore.js';
import { makeCardWriter, onboard } from './helpers.js';

let server: Server;
let rt: ReturnType<typeof attachRealtime>;

afterEach(async () => {
  await rt?.close();
  await new Promise((r) => server?.close(r));
});

function connect(port: number, token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
  const events: { type: string; message?: { text: string; sender: string } }[] = [];
  ws.on('message', (d) => events.push(JSON.parse(String(d))));
  return new Promise<{ ws: WebSocket; events: typeof events }>((resolve) =>
    ws.on('message', function first() {
      ws.off('message', first);
      resolve({ ws, events });
    }),
  );
}

const tick = () => new Promise((r) => setTimeout(r, 50));

describe('실시간 전달 (WebSocket)', () => {
  it('토키 단계 메시지는 요청 전에는 본인에게만, 요청 뒤에는 상대에게도 간다. 실제 대화 메시지는 두 사람 모두에게 간다', async () => {
    const signer = new TokenSigner('test');
    const service = new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter(), { mockReplyDelayMs: 0 });
    const app = createApp(service, signer);
    server = createServer(app);
    rt = attachRealtime(server, service, signer);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;

    const me = await onboard(app, '산책하는 수달');
    const other = await onboard(app, '책 읽는 곰');
    const a = await connect(port, me.token);
    const b = await connect(port, other.token);

    const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: other.user.id, liked: true });
    await request(app).post(`/api/rooms/${body.room.id}/messages`).set(me.auth).send({ text: '안녕하세요' });
    await tick();
    expect(a.events.filter((e) => e.type === 'message').length).toBe(2);
    expect(b.events.filter((e) => e.type === 'message')).toEqual([]);

    // 요청하면 상대에게 방 알림만 가고(메시지는 아직), 수락하면 실제 대화가 시작된다
    await request(app).post(`/api/rooms/${body.room.id}/switch`).set(me.auth);
    await tick();
    expect(b.events.some((e) => e.type === 'room')).toBe(true);
    expect(b.events.filter((e) => e.type === 'message')).toEqual([]);

    // 요청한 뒤에 이어지는 토키 대화는 상대에게도 실시간으로 간다 (내 말, 상대 토키의 답)
    await request(app).post(`/api/rooms/${body.room.id}/messages`).set(me.auth).send({ text: '주말엔 뭐 하세요?' });
    await tick();
    expect(b.events.filter((e) => e.type === 'message').map((e) => e.message?.sender)).toEqual(['partner', 'persona']);
    expect(b.events.find((e) => e.type === 'message')?.message?.text).toBe('주말엔 뭐 하세요?');

    // 요청을 받은 사람이 요청한 사람의 토키와 나누는 대화는 수락하기 전까지 본인에게만 간다
    const sentBefore = a.events.filter((e) => e.type === 'message').length;
    const gotBefore = b.events.filter((e) => e.type === 'message').length;
    await request(app).post(`/api/rooms/${body.room.id}/messages`).set(other.auth).send({ text: '저도 궁금했어요' }).expect(201);
    await tick();
    expect(a.events.filter((e) => e.type === 'message').length).toBe(sentBefore);
    expect(b.events.filter((e) => e.type === 'message').slice(gotBefore).map((e) => e.message?.sender)).toEqual(['me', 'persona']);

    await request(app).post(`/api/rooms/${body.room.id}/accept`).set(other.auth).expect(200);
    await request(app).post(`/api/rooms/${body.room.id}/messages`).set(other.auth).send({ text: '반가워요' });
    await tick();
    expect(a.events.at(-1)).toMatchObject({ type: 'message', message: { text: '반가워요', sender: 'partner' } });
    expect(b.events.at(-1)).toMatchObject({ type: 'message', message: { text: '반가워요', sender: 'me' } });
    expect(b.events.some((e) => e.type === 'room')).toBe(true);

    a.ws.close();
    b.ws.close();
  });

  it('방이 닫히면(나가기·차단·거절) 그 방을 볼 수 있던 상대에게 방 알림이 간다', async () => {
    const signer = new TokenSigner('test');
    const service = new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter(), { mockReplyDelayMs: 0 });
    const app = createApp(service, signer);
    server = createServer(app);
    rt = attachRealtime(server, service, signer);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;

    // 한 번 Yes 했던 사람에게는 방이 닫힌 뒤 다시 방을 열 수 없으므로, 장면마다 다른 사람이 방을 연다
    const me = await onboard(app, '산책하는 수달');
    const me2 = await onboard(app, '달리는 여우');
    const me3 = await onboard(app, '노래하는 새');
    const other = await onboard(app, '책 읽는 곰');
    const a = await connect(port, me.token);
    const a2 = await connect(port, me2.token);
    const a3 = await connect(port, me3.token);
    const b = await connect(port, other.token);
    const roomEvents = (c: typeof a) => c.events.filter((e) => e.type === 'room').length;
    const open = async (who: typeof me) =>
      (await request(app).post('/api/swipes').set(who.auth).send({ targetId: other.user.id, liked: true }).expect(201)).body.room.id as string;

    // 요청 전에 나가면: 상대는 그 방이 있는 줄도 모르므로 알리지 않는다
    let roomId = await open(me);
    await request(app).post(`/api/rooms/${roomId}/leave`).set(me.auth).expect(204);
    await tick();
    expect(roomEvents(b)).toBe(0);

    // 요청을 받은 사람이 나가면: 기다리던 요청자에게 알린다
    roomId = await open(me2);
    await request(app).post(`/api/rooms/${roomId}/switch`).set(me2.auth).expect(200);
    await tick();
    const before = roomEvents(a2);
    await request(app).post(`/api/rooms/${roomId}/leave`).set(other.auth).expect(204);
    await tick();
    expect(roomEvents(a2)).toBe(before + 1);
    await request(app).get(`/api/rooms/${roomId}`).set(me2.auth).expect(410);

    // 요청을 받은 사람이 차단하면: 방이 닫히고 요청자에게 알린다
    roomId = await open(me3);
    await request(app).post(`/api/rooms/${roomId}/switch`).set(me3.auth).expect(200);
    await tick();
    const beforeBlock = roomEvents(a3);
    await request(app).post('/api/blocks').set(other.auth).send({ targetId: me3.user.id }).expect(204);
    await tick();
    expect(roomEvents(a3)).toBe(beforeBlock + 1);

    a2.ws.close();
    a3.ws.close();
    a.ws.close();
    b.ws.close();
  });

  it('탈퇴하면 대화 중이던 상대에게 방이 닫혔다고 알리고, 탈퇴한 계정의 연결은 끊는다', async () => {
    const signer = new TokenSigner('test');
    const service = new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter(), { mockReplyDelayMs: 0 });
    const app = createApp(service, signer);
    server = createServer(app);
    rt = attachRealtime(server, service, signer);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;

    const me = await onboard(app, '산책하는 수달');
    const other = await onboard(app, '책 읽는 곰');
    const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: other.user.id, liked: true }).expect(201);
    await request(app).post(`/api/rooms/${body.room.id}/switch`).set(me.auth).expect(200);
    await request(app).post(`/api/rooms/${body.room.id}/accept`).set(other.auth).expect(200);

    const a = await connect(port, me.token);
    const b = await connect(port, other.token);
    const closedA = new Promise<number>((resolve) => a.ws.on('close', (code) => resolve(code)));
    await request(app).delete('/api/me').set(me.auth).expect(204);
    await tick();
    // 상대: 방 알림을 받고, 그 방은 닫힌 방(410)으로 보인다
    expect(b.events.filter((e) => e.type === 'room').length).toBe(1);
    await request(app).get(`/api/rooms/${body.room.id}`).set(other.auth).expect(410);
    expect(await closedA).toBe(4401);
    b.ws.close();
  });

  it('비밀번호를 바꾸면 예전 토큰으로 연결된 기기는 끊긴다', async () => {
    const signer = new TokenSigner('test');
    const service = new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter());
    const app = createApp(service, signer);
    server = createServer(app);
    rt = attachRealtime(server, service, signer);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;

    const me = await onboard(app, '두기기수달');
    const other = await connect(port, me.token);
    const closed = new Promise((r) => other.ws.on('close', (c) => r(c)));
    const res = await request(app).put('/api/me/password').set(me.auth).send({ currentPassword: '123456', newPassword: '24681357' });
    expect(res.status).toBe(200);
    expect(await closed).toBe(4401);
    // 새 토큰으로는 다시 연결된다
    const fresh = await connect(port, res.body.token);
    expect(fresh.ws.readyState).toBe(fresh.ws.OPEN);
    fresh.ws.close();
  });

  it('토큰이 없으면 연결을 끊는다', async () => {
    const signer = new TokenSigner('test');
    const service = new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter());
    server = createServer(createApp(service, signer));
    rt = attachRealtime(server, service, signer);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=nope`);
    const code = await new Promise((r) => ws.on('close', (c) => r(c)));
    expect(code).toBe(4401);
  });
});
