/**
 * 실시간 알림 받는 쪽 (Supabase Realtime 채널 구독의 자리).
 *
 * 흐름:
 *  1. 서버가 sendRings()로 PostgreSQL NOTIFY(bfive_ring)를 보낸다 (realtime.ts).
 *  2. 서버 프로세스마다 LISTEN 연결 하나가 그 알림을 받는다 (여러 서버를 띄워도 모두 같은 알림을 받는다).
 *  3. 브라우저는 GET /api/bfive/events?topic=... 로 SSE(EventSource)를 열어 두고,
 *     자기 topic의 신호만 받는다. 신호에는 방 id·메시지 id만 있고, 내용은 공개 규칙이 걸린 서버 함수로 다시 읽는다.
 *
 * topic은 로그인한 사람만 서버 함수(realtimeChannel)로 받을 수 있는 서명값이다 (crypto.ts realtimeTopic).
 * 비밀번호를 바꾸거나 탈퇴하면 세션 버전이 바뀌어 예전 topic으로는 더 이상 신호가 오지 않는다.
 */
import { getSql } from "./db/pg";
import { RING_CHANNEL, type RingNotice } from "./realtime";

/** SSE 경로. src/server.ts가 이 경로를 먼저 가로챈다 */
export const EVENTS_PATH = "/api/bfive/events";

/** 연결이 끊긴 것으로 보지 않도록 주기적으로 보내는 빈 주석 (프록시의 유휴 연결 끊김 방지) */
const KEEPALIVE_MS = 25_000;

/** topic → 그 topic을 듣고 있는 브라우저 연결들 */
const listeners = new Map<string, Set<(payload: RingNotice["payload"]) => void>>();

let listening: Promise<void> | null = null;

/** 이 서버 프로세스에서 LISTEN을 한 번만 시작한다 */
function ensureListening(): Promise<void> {
  if (!listening) {
    listening = getSql()
      .listen(RING_CHANNEL, (raw) => {
        let notice: RingNotice;
        try {
          notice = JSON.parse(raw) as RingNotice;
        } catch {
          return;
        }
        const set = listeners.get(notice.topic);
        if (set) for (const send of set) send(notice.payload);
      })
      .then(() => undefined)
      .catch((err: unknown) => {
        listening = null; // 다음 연결 때 다시 시도한다
        throw err;
      });
  }
  return listening;
}

/** topic 형식: realtimeTopic()이 만드는 "bfive-" + base64url 서명 */
const TOPIC_RE = /^bfive-[A-Za-z0-9_-]{20,100}$/;

/** GET /api/bfive/events?topic=... 에 SSE 응답을 돌려준다 */
export async function handleEventsRequest(request: Request): Promise<Response> {
  if (request.method !== "GET") return new Response("Method Not Allowed", { status: 405 });
  const topic = new URL(request.url).searchParams.get("topic") ?? "";
  if (!TOPIC_RE.test(topic)) return new Response("Bad Request", { status: 400 });

  try {
    await ensureListening();
  } catch (err) {
    console.warn("[realtime] LISTEN failed:", err instanceof Error ? err.message : err);
    return new Response("Service Unavailable", { status: 503 });
  }

  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };
      const send = (payload: RingNotice["payload"]) => write(`event: ring\ndata: ${JSON.stringify(payload)}\n\n`);
      let set = listeners.get(topic);
      if (!set) listeners.set(topic, (set = new Set()));
      set.add(send);
      const timer = setInterval(() => write(": keepalive\n\n"), KEEPALIVE_MS);
      cleanup = () => {
        clearInterval(timer);
        const s = listeners.get(topic);
        s?.delete(send);
        if (s && s.size === 0) listeners.delete(topic);
      };
      // 연결됐다는 첫 신호 (브라우저가 재연결 뒤 놓친 것을 다시 읽는 기준)
      write(`event: ready\ndata: {}\n\n`);
      request.signal?.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {
          /* 이미 닫힘 */
        }
      });
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      // 프록시(nginx 등)가 응답을 모아 두지 않게 한다
      "x-accel-buffering": "no",
    },
  });
}
