import type { Api, RoomView } from '../api';
import type { ChatMessage } from '../types';
import type { Outgoing } from './chatRoom';

/** 줄 선 내 메시지 하나. raw는 실패했을 때 입력창에 되돌릴, 쓴 그대로의 글 */
export type OutboxItem = Outgoing & { raw: string };
export type SendResult = { room: RoomView; messages: ChatMessage[] };

/** 그 방을 보고 있는 화면. 화면을 나가면 없다 */
export interface OutboxListener {
  /** 하나가 서버에 저장됐다. queue는 아직 남은 줄 */
  onSent(item: OutboxItem, res: SendResult, queue: OutboxItem[]): void;
  /** 하나가 실패해 줄을 비웠다. unsent는 실패한 글과 아직 안 보낸 글 */
  onFailed(unsent: string, err: unknown): void;
  /** 하나의 요청이 끝났다 (성공이든 실패든) */
  onSettled(item: OutboxItem): void;
}

interface Box {
  queue: OutboxItem[];
  draining: boolean;
  /** 화면을 나간 사이 보내지 못한 글: 그 방에 다시 들어오면 입력창에 되돌린다 */
  draft: string | null;
  listener: OutboxListener | null;
}

/**
 * 보내는 줄은 화면이 아니라 여기(방마다 하나)에 둔다: 대화방을 나가도 원래 방으로 누른 순서대로 끝까지 보낸다.
 * 계정이 바뀌면(로그아웃 포함) 전부 버린다 — 남은 글이 다른 계정으로 나가거나 다른 계정의 입력창에 뜨지 않는다
 */
let boxes = new WeakMap<Api, Map<string, Box>>();
let owner: string | null = null;
let epoch = 0;
let seq = 0;

function boxOf(api: Api, roomId: string): Box {
  let rooms = boxes.get(api);
  if (!rooms) boxes.set(api, (rooms = new Map()));
  let box = rooms.get(roomId);
  if (!box) rooms.set(roomId, (box = { queue: [], draining: false, draft: null, listener: null }));
  return box;
}

/** 임시 말풍선의 key (화면을 다시 열어도 줄에 남은 것과 겹치지 않는다) */
export function nextLocalKey(): string {
  return `local-${(seq += 1)}`;
}

/** 로그인한 계정이 바뀌었다 (로그아웃이면 null): 이전 계정의 줄과 되돌릴 글을 버리고, 보내던 줄을 멈춘다 */
export function setOutboxOwner(id: string | null): void {
  if (id === owner) return;
  owner = id;
  epoch += 1;
  boxes = new WeakMap();
}

/** 이 방에 아직 줄 서 있는 메시지 (누른 순서) */
export function outboxQueue(api: Api, roomId: string): OutboxItem[] {
  return boxes.get(api)?.get(roomId)?.queue ?? [];
}

/** 화면을 나간 사이 보내지 못한 글을 꺼낸다 (한 번만) */
export function takeOutboxDraft(api: Api, roomId: string): string | null {
  const box = boxes.get(api)?.get(roomId);
  if (!box?.draft) return null;
  const draft = box.draft;
  box.draft = null;
  return draft;
}

/** 이 방을 보는 화면을 잇는다. 돌려주는 함수로 끊는다 (끊어도 줄은 계속 나간다) */
export function watchOutbox(api: Api, roomId: string, listener: OutboxListener): () => void {
  const box = boxOf(api, roomId);
  box.listener = listener;
  return () => {
    if (box.listener === listener) box.listener = null;
  };
}

/** 줄 맨 뒤에 세우고 보내기 시작한다. 새 줄을 돌려준다 */
export function enqueueOutgoing(api: Api, roomId: string, item: OutboxItem): OutboxItem[] {
  const box = boxOf(api, roomId);
  box.queue = [...box.queue, item];
  void drain(api, roomId, box);
  return box.queue;
}

/** 줄 선 메시지를 누른 순서대로 하나씩, 줄을 세운 그 방으로 보낸다 */
async function drain(api: Api, roomId: string, box: Box): Promise<void> {
  if (box.draining) return;
  box.draining = true;
  const mine = epoch;
  try {
    for (let item = box.queue[0]; item; item = box.queue[0]) {
      const current = item;
      try {
        // 내가 보고 있던 단계를 같이 보낸다: 그사이 상대가 수락해 실제 대화로 바뀌었으면 서버가 보내지 않는다
        const res = await api.send(roomId, current.message.text, current.message.phase);
        // 그사이 계정이 바뀌었으면 남은 글은 보내지 않는다
        if (epoch !== mine) return;
        box.queue = box.queue.filter((o) => o !== current);
        box.listener?.onSent(current, res, box.queue);
      } catch (err) {
        if (epoch !== mine) return;
        // 보내지 못하면 그 메시지와 아직 보내지 않은 글을 모두 되돌린다
        const unsent = box.queue.map((o) => o.raw).join('\n');
        box.queue = [];
        if (box.listener) box.listener.onFailed(unsent, err);
        else box.draft = box.draft ? `${box.draft}\n${unsent}` : unsent;
      } finally {
        if (epoch === mine) box.listener?.onSettled(current);
      }
    }
  } finally {
    box.draining = false;
  }
}
