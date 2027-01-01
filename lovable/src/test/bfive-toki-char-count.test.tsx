import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Api, RoomView } from '@/bfive/api';
import { PERSONA_MESSAGE_MAX } from '@/bfive/lib/personaChat';
import { ChatRoomScreen } from '@/bfive/screens/ChatRoomScreen';
import type { ChatMessage } from '@/bfive/types';

const tokiRoom = {
  id: 'room-1',
  partner: { id: 'p1', nickname: '홍계월', animal: null, photo: null, age: 25, isMock: true, hobbies: [], intro: '' },
  role: 'initiator',
  mode: 'persona',
  personaTurns: 0,
  maxPersonaTurns: 8,
  createdAt: 1,
  realStartedAt: null,
} as unknown as RoomView;
const realRoom = { ...tokiRoom, mode: 'real', realStartedAt: 1 } as RoomView;

async function open(view: RoomView, send: Api['send'] = vi.fn(() => new Promise<never>(() => {}))) {
  Element.prototype.scrollTo = () => {};
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  localStorage.setItem('b-five:tour-v1:chat-persona', '1');
  localStorage.setItem('b-five:tour-v1:chat-real', '1');
  const api = {
    mode: 'remote',
    getRoom: vi.fn(async () => ({ room: view, messages: [] as ChatMessage[] })),
    subscribe: vi.fn(() => () => {}),
    getSurvey: vi.fn(async () => ({ due: [] })),
    send,
  } as unknown as Api;
  render(<ChatRoomScreen api={api} roomId="room-1" myNickname="나" onBack={() => {}} onLeave={() => {}} onClosed={() => {}} />);
  return (await screen.findByLabelText('메시지 입력')) as HTMLTextAreaElement;
}
const count = () => document.querySelector('.composer__count')?.textContent;

afterEach(cleanup);

describe('토키 대화의 남은 글자 수', () => {
  it('아무것도 쓰지 않았으면 100/100이다', async () => {
    await open(tokiRoom);
    expect(PERSONA_MESSAGE_MAX).toBe(100);
    expect(count()).toBe('100/100');
  });

  it('글자를 쓰거나 지울 때마다 바로 바뀌고 0보다 작아지지 않는다', async () => {
    const input = await open(tokiRoom);
    fireEvent.change(input, { target: { value: '가'.repeat(75) } });
    expect(count()).toBe('25/100');
    fireEvent.change(input, { target: { value: '가'.repeat(10) } });
    expect(count()).toBe('90/100');
    fireEvent.change(input, { target: { value: '가'.repeat(130) } });
    expect(count()).toBe('0/100');
  });

  it('전송하면 다시 100/100이 된다', async () => {
    const input = await open(tokiRoom);
    fireEvent.change(input, { target: { value: '안녕하세요' } });
    expect(count()).toBe('95/100');
    fireEvent.click(screen.getByRole('button', { name: '전송' }));
    await waitFor(() => expect(input.value).toBe(''));
    expect(count()).toBe('100/100');
  });

  it('실제 대화에서는 보이지 않는다', async () => {
    const input = await open(realRoom);
    fireEvent.change(input, { target: { value: '안녕하세요' } });
    expect(document.querySelector('.composer__count')).toBeNull();
  });
});
