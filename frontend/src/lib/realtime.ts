// 서버에서 밀어 주는 실시간 이벤트. b-5 백엔드의 WebSocket(`/ws?token=`)에 연결한다.
// 서버 → 클라이언트 이벤트만 있다 (메시지 전송은 REST). backend/src/realtime.ts 참고.
//   { type: 'ready' }
//   { type: 'message', roomId, message }   ← 공개 규칙을 적용해 받는 사람별로 보낸 메시지
//   { type: 'room', roomId, mode, personaTurns }
// 로그인하면 연결하고, 로그아웃하면 끊는다.
import { useEffect, useRef } from "react";
import { API_BASE, getToken, type RawMessage } from "./api";

export type RealtimeEvent = "ready" | "message" | "room";

/** 이벤트별로 화면에 넘기는 값 */
export interface RealtimePayload {
  /** 끊겼다가 다시 연결된 경우 true (빠진 메시지를 다시 불러올 때 쓴다) */
  ready: { reconnected: boolean };
  /** message는 백엔드 모양 그대로다. 보는 사람의 role을 아는 화면에서 toMessage로 바꾼다 */
  message: { room_id: string; message: RawMessage };
  room: { room_id: string; mode: "persona" | "real" };
}

type Listener<E extends RealtimeEvent> = (data: RealtimePayload[E]) => void;

/** 서버가 토큰을 거절할 때 쓰는 닫힘 코드 (backend/src/realtime.ts) */
const CLOSE_UNAUTHORIZED = 4401;
const MAX_RETRY_DELAY = 30_000;

function socketUrl(token: string): string {
  const url = new URL(`${API_BASE || window.location.origin}/ws`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("token", token);
  return url.toString();
}

class Realtime {
  private socket: WebSocket | null = null;
  private listeners = new Map<RealtimeEvent, Set<(data: never) => void>>();
  private connectedOnce = false;
  private retry = 0;
  private retryTimer: number | undefined;
  /** connect()를 부른 뒤 disconnect() 전까지 true. 끊겼을 때 다시 연결할지 정한다 */
  private wanted = false;

  connect(): void {
    this.wanted = true;
    if (this.socket || typeof WebSocket === "undefined") return;
    const token = getToken();
    if (!token) return;
    const socket = new WebSocket(socketUrl(token));
    this.socket = socket;

    socket.onmessage = (event) => {
      try {
        const data = JSON.parse(String(event.data)) as { type?: string; roomId?: string; message?: RawMessage; mode?: "persona" | "real" };
        if (data.type === "ready") {
          this.emit("ready", { reconnected: this.connectedOnce });
          this.connectedOnce = true;
          this.retry = 0;
        } else if (data.type === "message" && data.roomId && data.message) {
          this.emit("message", { room_id: data.roomId, message: data.message });
        } else if (data.type === "room" && data.roomId && data.mode) {
          this.emit("room", { room_id: data.roomId, mode: data.mode });
        }
      } catch {
        /* 잘못된 이벤트는 무시 */
      }
    };

    socket.onclose = (event) => {
      this.socket = null;
      // 로그아웃했거나 토큰이 거절되면 다시 연결하지 않는다
      if (!this.wanted || event.code === CLOSE_UNAUTHORIZED) return;
      // 서버가 잠깐 내려간 경우: 1초, 2초, 4초 … 최대 30초 간격으로 다시 연결
      const delay = Math.min(MAX_RETRY_DELAY, 1000 * 2 ** this.retry);
      this.retry += 1;
      this.retryTimer = window.setTimeout(() => this.connect(), delay);
    };
  }

  disconnect(): void {
    this.wanted = false;
    window.clearTimeout(this.retryTimer);
    this.socket?.close();
    this.socket = null;
    this.connectedOnce = false;
    this.retry = 0;
  }

  on<E extends RealtimeEvent>(type: E, listener: Listener<E>): () => void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener as (data: never) => void);
    return () => {
      this.listeners.get(type)?.delete(listener as (data: never) => void);
    };
  }

  private emit<E extends RealtimeEvent>(type: E, data: RealtimePayload[E]): void {
    this.listeners.get(type)?.forEach((fn) => (fn as Listener<E>)(data));
  }
}

export const realtime = new Realtime();

/** 컴포넌트에서 실시간 이벤트를 구독한다. handler는 매번 바뀌어도 된다. */
export function useRealtime<E extends RealtimeEvent>(type: E, handler: Listener<E>): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => realtime.on(type, (data) => ref.current(data)), [type]);
}
