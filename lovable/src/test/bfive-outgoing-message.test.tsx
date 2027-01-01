import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Api, RoomView } from '@/bfive/api';
import { ChatRoomScreen } from '@/bfive/screens/ChatRoomScreen';
import type { ChatMessage } from '@/bfive/types';

const room = {
  id: 'room-1',
  partner: { id: 'p1', nickname: '홍계월', animal: null, photo: null, age: 25, isMock: true, hobbies: [], intro: '' },
  role: 'initiator',
  mode: 'persona',
  personaTurns: 0,
  maxPersonaTurns: 8,
  createdAt: 1,
  realStartedAt: null,
} as unknown as RoomView;

const opener: ChatMessage = { id: '1', sender: 'persona', personaOf: 'partner', text: '안녕하세요.', createdAt: 1, phase: 'persona' };

function fakeApi(send: Api['send'], view: RoomView = room, emit?: { current: ((e: unknown) => void) | null }) {
  return {
    mode: 'remote',
    getRoom: vi.fn(async () => ({ room: view, messages: [opener] })),
    subscribe: vi.fn((listener: (e: unknown) => void) => {
      if (emit) emit.current = listener;
      return () => {};
    }),
    getSurvey: vi.fn(async () => ({ due: [] })),
    send,
  } as unknown as Api;
}

function renderRoom(api: Api) {
  // jsdom에는 scrollTo가 없다
  Element.prototype.scrollTo = () => {};
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  localStorage.setItem('b-five:tour-v1:chat-persona', '1');
  localStorage.setItem('b-five:tour-v1:chat-real', '1');
  render(<ChatRoomScreen api={api} roomId="room-1" myNickname="나" onBack={() => {}} onLeave={() => {}} onClosed={() => {}} />);
}

describe('상대 토키와 대화할 때 내 메시지', () => {
  it('토키 답을 기다리는 동안에도 바로 보이고 입력창이 비워진다', async () => {
    let finish: (v: { room: RoomView; messages: ChatMessage[] }) => void = () => {};
    const send = vi.fn(() => new Promise<{ room: RoomView; messages: ChatMessage[] }>((r) => (finish = r)));
    renderRoom(fakeApi(send));
    const input = await screen.findByLabelText('메시지 입력');
    fireEvent.change(input, { target: { value: '요즘 뭐 들어요?' } });
    fireEvent.click(screen.getByRole('button', { name: '전송' }));

    // 서버 응답은 아직 오지 않았다
    expect(send).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('요즘 뭐 들어요?')).toBeTruthy();
    expect((input as HTMLTextAreaElement).value).toBe('');

    finish({
      room: { ...room, personaTurns: 1 },
      messages: [
        { id: '2', sender: 'me', text: '요즘 뭐 들어요?', createdAt: 2, phase: 'persona' },
        { id: '3', sender: 'persona', personaOf: 'partner', text: '재즈를 들어요.', createdAt: 3, phase: 'persona' },
      ],
    });
    expect(await screen.findByText('재즈를 들어요.')).toBeTruthy();
    // 응답이 온 뒤에도 내 메시지는 한 번만 보인다
    expect(screen.getAllByText('요즘 뭐 들어요?')).toHaveLength(1);
  });

  it('토키 답을 기다리는 동안에는 다음 메시지를 보내지 못하고 입력 중 표시가 뜬다', async () => {
    const send = vi.fn(() => new Promise<{ room: RoomView; messages: ChatMessage[] }>(() => {}));
    renderRoom(fakeApi(send));
    const input = await screen.findByLabelText('메시지 입력');
    fireEvent.change(input, { target: { value: '첫 번째' } });
    fireEvent.click(screen.getByRole('button', { name: '전송' }));
    await screen.findByText('첫 번째');
    expect(document.querySelectorAll('.typing')).toHaveLength(1);

    fireEvent.change(input, { target: { value: '두 번째' } });
    expect((screen.getByRole('button', { name: '전송' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(input.closest('form')!);
    expect(send).toHaveBeenCalledTimes(1);
    expect((input as HTMLTextAreaElement).value).toBe('두 번째');
  });

  it('보내지 못하면 말풍선을 거두고 쓴 글을 입력창에 되돌린다', async () => {
    const send = vi.fn(async () => {
      throw new Error('보내지 못했어요.');
    });
    renderRoom(fakeApi(send));
    const input = await screen.findByLabelText('메시지 입력');
    fireEvent.change(input, { target: { value: '안녕하세요!' } });
    fireEvent.click(screen.getByRole('button', { name: '전송' }));
    await waitFor(() => expect((input as HTMLTextAreaElement).value).toBe('안녕하세요!'));
    expect(screen.getByText('보내지 못했어요.')).toBeTruthy();
    expect(document.querySelectorAll('.bubble-row--me')).toHaveLength(0);
  });
});

type SendResult = { room: RoomView; messages: ChatMessage[] };
const realRoom = {
  ...room,
  mode: 'real',
  realStartedAt: 1,
  partner: { ...room.partner, nickname: '상대', isMock: false },
} as RoomView;
const mine = (id: string, text: string): ChatMessage => ({ id, sender: 'me', text, createdAt: Number(id), phase: 'real' });
const myBubbles = () => [...document.querySelectorAll('.bubble-row--me')];
const myTexts = () => myBubbles().map((el) => el.querySelector('.bubble')?.textContent);

/** 실제 대화방: 보낸 요청을 하나씩 손으로 끝낼 수 있다 */
async function realChat() {
  const calls: { text: string; resolve: (v: SendResult) => void; reject: (e: Error) => void }[] = [];
  const send = vi.fn(
    (_roomId: string, text: string) =>
      new Promise<SendResult>((resolve, reject) => {
        calls.push({ text, resolve, reject });
      }),
  );
  const emit: { current: ((e: unknown) => void) | null } = { current: null };
  renderRoom(fakeApi(send as unknown as Api['send'], realRoom, emit));
  const input = (await screen.findByLabelText('메시지 입력')) as HTMLTextAreaElement;
  const type = (value: string) => {
    fireEvent.change(input, { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: '전송' }));
  };
  return { calls, send, emit, input, type };
}

describe('실제 대화에서 내 메시지', () => {
  it('앞 메시지의 응답을 기다리는 중에도 이어서 보내고, 서버에는 누른 순서대로 하나씩 보낸다', async () => {
    const { calls, send, input, type } = await realChat();
    type('하나');
    type('둘');
    type('셋');
    // 말풍선은 모두 바로 보이고, 입력 중 표시는 없다
    expect(myTexts()).toEqual(['하나', '둘', '셋']);
    expect(input.value).toBe('');
    expect(document.querySelectorAll('.typing')).toHaveLength(0);
    // 서버에는 한 번에 하나만
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith('room-1', '하나', 'real');

    calls[0]!.resolve({ room: realRoom, messages: [mine('11', '하나')] });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith('room-1', '둘', 'real');
    calls[1]!.resolve({ room: realRoom, messages: [mine('12', '둘')] });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    calls[2]!.resolve({ room: realRoom, messages: [mine('13', '셋')] });
    await waitFor(() => expect(screen.getByRole('log').textContent).toContain('셋'));
    expect(myTexts()).toEqual(['하나', '둘', '셋']);
  });

  it('임시 말풍선이 서버 메시지로 바뀌어도 같은 말풍선으로 남는다', async () => {
    const { calls, send, type } = await realChat();
    type('하나');
    type('둘');
    const before = myBubbles();
    calls[0]!.resolve({ room: realRoom, messages: [mine('11', '하나')] });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    calls[1]!.resolve({ room: realRoom, messages: [mine('12', '둘')] });
    await waitFor(() => expect(calls).toHaveLength(2));
    await screen.findByText('둘');
    const after = myBubbles();
    expect(after).toHaveLength(2);
    // 같은 DOM 요소다: 다시 만들어지지 않았으니 나타나는 애니메이션이 다시 돌지 않는다
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[1]);
  });

  it('같은 글을 연달아 보내도 빠지거나 겹치지 않는다 (실시간 알림이 응답보다 먼저 와도)', async () => {
    const { calls, send, emit, type } = await realChat();
    type('ㅋㅋ');
    type('ㅋㅋ');
    expect(myTexts()).toEqual(['ㅋㅋ', 'ㅋㅋ']);
    const before = myBubbles();

    // 첫 메시지가 실시간 알림으로 먼저 도착한다
    emit.current?.({ type: 'message', roomId: 'room-1', message: mine('11', 'ㅋㅋ') });
    await waitFor(() => expect(myTexts()).toEqual(['ㅋㅋ', 'ㅋㅋ']));
    calls[0]!.resolve({ room: realRoom, messages: [mine('11', 'ㅋㅋ')] });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(myTexts()).toEqual(['ㅋㅋ', 'ㅋㅋ']);
    calls[1]!.resolve({ room: realRoom, messages: [mine('12', 'ㅋㅋ')] });
    await waitFor(() => expect(calls).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 0));
    expect(myTexts()).toEqual(['ㅋㅋ', 'ㅋㅋ']);
    const after = myBubbles();
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[1]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('중간에 실패하면 보낸 것은 남기고, 실패한 글과 아직 안 보낸 글을 입력창에 되돌린다', async () => {
    const { calls, send, input, type } = await realChat();
    type('하나');
    type('둘');
    type('셋');
    calls[0]!.resolve({ room: realRoom, messages: [mine('11', '하나')] });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    fireEvent.change(input, { target: { value: '쓰던 글' } });
    calls[1]!.reject(new Error('보내지 못했어요.'));
    await waitFor(() => expect(input.value).toBe('둘\n셋 쓰던 글'));
    expect(screen.getByText('보내지 못했어요.')).toBeTruthy();
    expect(myTexts()).toEqual(['하나']);
    // 실패한 뒤의 글은 서버로 보내지 않는다
    expect(send).toHaveBeenCalledTimes(2);
  });
});
