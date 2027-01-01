import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Api, RoomView } from '@/bfive/api';
import { setOutboxOwner } from '@/bfive/lib/outbox';
import { ChatRoomScreen } from '@/bfive/screens/ChatRoomScreen';
import type { ChatMessage } from '@/bfive/types';

type SendResult = { room: RoomView; messages: ChatMessage[] };

const roomOf = (id: string) =>
  ({
    id,
    partner: { id: 'p1', nickname: '상대', animal: null, photo: null, age: 25, isMock: false, hobbies: [], intro: '' },
    role: 'initiator',
    mode: 'real',
    personaTurns: 0,
    maxPersonaTurns: 8,
    createdAt: 1,
    realStartedAt: 1,
  }) as unknown as RoomView;
const mine = (id: string, text: string): ChatMessage => ({ id, sender: 'me', text, createdAt: Number(id), phase: 'real' });
const myTexts = () =>
  [...document.querySelectorAll('.bubble-row--me')].map((el) => el.querySelector('.bubble')?.textContent);

/** 보낸 요청을 하나씩 손으로 끝낼 수 있는 서버 */
function server() {
  const calls: { roomId: string; text: string; resolve: (v: SendResult) => void; reject: (e: Error) => void }[] = [];
  const send = vi.fn(
    (roomId: string, text: string) =>
      new Promise<SendResult>((resolve, reject) => {
        calls.push({ roomId, text, resolve, reject });
      }),
  );
  const api = {
    mode: 'remote',
    getRoom: vi.fn(async (roomId: string) => ({ room: roomOf(roomId), messages: [] })),
    subscribe: vi.fn(() => () => {}),
    getSurvey: vi.fn(async () => ({ due: [] })),
    send,
  } as unknown as Api;
  return { api, calls, send };
}

async function open(api: Api, roomId: string) {
  Element.prototype.scrollTo = () => {};
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  localStorage.setItem('b-five:tour-v1:chat-real', '1');
  const view = render(
    <ChatRoomScreen api={api} roomId={roomId} myNickname="나" onBack={() => {}} onLeave={() => {}} onClosed={() => {}} />,
  );
  const input = (await screen.findByLabelText('메시지 입력')) as HTMLTextAreaElement;
  const type = (value: string) => {
    fireEvent.change(input, { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: '전송' }));
  };
  return { input, type, leave: () => view.unmount() };
}

afterEach(() => {
  cleanup();
  setOutboxOwner(null);
});

describe('연달아 보낸 직후 대화방을 나갔을 때', () => {
  it('줄 선 메시지를 원래 방으로 누른 순서대로 끝까지 보낸다', async () => {
    setOutboxOwner('user-a');
    const { api, calls, send } = server();
    const a = await open(api, 'room-1');
    a.type('하나');
    a.type('둘');
    a.type('셋');
    expect(send).toHaveBeenCalledTimes(1);
    a.leave();

    // 다른 방에 들어가 있어도 원래 방으로 나간다
    const b = await open(api, 'room-2');
    expect(myTexts()).toEqual([]);
    expect(b.input.value).toBe('');
    calls[0]!.resolve({ room: roomOf('room-1'), messages: [mine('11', '하나')] });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    calls[1]!.resolve({ room: roomOf('room-1'), messages: [mine('12', '둘')] });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    calls[2]!.resolve({ room: roomOf('room-1'), messages: [mine('13', '셋')] });
    await Promise.resolve();

    expect(send.mock.calls).toEqual([
      ['room-1', '하나', 'real'],
      ['room-1', '둘', 'real'],
      ['room-1', '셋', 'real'],
    ]);
    // 다른 방의 화면에는 아무것도 남지 않는다
    expect(myTexts()).toEqual([]);
    expect(b.input.value).toBe('');
  });

  it('아직 보내는 중에 그 방에 다시 들어오면 줄 선 말풍선이 그대로 보인다', async () => {
    setOutboxOwner('user-a');
    const { api, calls, send } = server();
    const a = await open(api, 'room-1');
    a.type('하나');
    a.type('둘');
    a.leave();

    const again = await open(api, 'room-1');
    expect(myTexts()).toEqual(['하나', '둘']);
    again.type('셋');
    calls[0]!.resolve({ room: roomOf('room-1'), messages: [mine('11', '하나')] });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    calls[1]!.resolve({ room: roomOf('room-1'), messages: [mine('12', '둘')] });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    calls[2]!.resolve({ room: roomOf('room-1'), messages: [mine('13', '셋')] });
    await waitFor(() => expect(document.querySelectorAll('.bubble-row--me')).toHaveLength(3));
    expect(send.mock.calls.map((c) => c[1])).toEqual(['하나', '둘', '셋']);
    expect(myTexts()).toEqual(['하나', '둘', '셋']);
  });

  it('나간 뒤 전송에 실패하면 그 방에 다시 들어왔을 때만 안 보낸 글을 입력창에 되돌린다', async () => {
    setOutboxOwner('user-a');
    const { api, calls, send } = server();
    const a = await open(api, 'room-1');
    a.type('하나');
    a.type('둘');
    a.type('셋');
    a.leave();
    calls[0]!.resolve({ room: roomOf('room-1'), messages: [mine('11', '하나')] });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    calls[1]!.reject(new Error('보내지 못했어요.'));
    await new Promise((r) => setTimeout(r, 0));
    // 실패한 뒤의 글은 서버로 보내지 않는다
    expect(send).toHaveBeenCalledTimes(2);

    // 다른 방의 입력창에는 뜨지 않는다
    const other = await open(api, 'room-2');
    expect(other.input.value).toBe('');
    other.leave();

    const again = await open(api, 'room-1');
    await waitFor(() => expect(again.input.value).toBe('둘\n셋'));
    expect(myTexts()).toEqual([]);
    again.leave();

    // 한 번 되돌린 글은 다시 들어와도 또 붙지 않는다
    const third = await open(api, 'room-1');
    expect(third.input.value).toBe('');
    expect(send.mock.calls.every((c) => c[0] === 'room-1')).toBe(true);
  });

  it('로그아웃하면 남은 글을 보내지 않고, 다른 계정의 입력창에도 남지 않는다', async () => {
    setOutboxOwner('user-a');
    const { api, calls, send } = server();
    const a = await open(api, 'room-1');
    a.type('하나');
    a.type('둘');
    a.leave();
    // 로그아웃한 뒤 다른 계정으로 로그인
    setOutboxOwner(null);
    setOutboxOwner('user-b');
    calls[0]!.resolve({ room: roomOf('room-1'), messages: [mine('11', '하나')] });
    await new Promise((r) => setTimeout(r, 0));
    expect(send).toHaveBeenCalledTimes(1);

    const b = await open(api, 'room-1');
    expect(b.input.value).toBe('');
    expect(myTexts()).toEqual([]);
  });

  it('나간 뒤 실패해 되돌려 둔 글도 로그아웃하면 사라진다', async () => {
    setOutboxOwner('user-a');
    const { api, calls } = server();
    const a = await open(api, 'room-1');
    a.type('하나');
    a.leave();
    calls[0]!.reject(new Error('보내지 못했어요.'));
    await new Promise((r) => setTimeout(r, 0));
    setOutboxOwner(null);
    setOutboxOwner('user-b');

    const b = await open(api, 'room-1');
    expect(b.input.value).toBe('');
  });
});
