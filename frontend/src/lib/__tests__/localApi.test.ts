import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/types';
import { LocalApi } from '../../api/local';
import type { Answer } from '../../types';

const ANSWERS: Answer[] = [
  { questionId: 'weekend', choiceIds: [], text: '주말엔 카페에서 책을 읽고, 가끔 전시를 보러 가요' },
  { questionId: 'social', choiceIds: [], text: '천천히 친해지는 편이에요' },
  { questionId: 'tone', choiceIds: [], text: '다정하고 부드러운 말투가 편해요' },
  { questionId: 'values', choiceIds: [], text: '배려와 대화, 취향 공유를 소중하게 생각해요' },
  { questionId: 'conflict', choiceIds: [], text: '생각을 정리한 뒤 이야기하는 편이에요' },
  { questionId: 'ideal', choiceIds: [], text: '전시 보고 카페에서 천천히 이야기 나누기' },
];

async function ready() {
  const api = new LocalApi({ persona: 0, partner: 0 });
  await api.deleteAll();
  await api.signUp('산책하는 수달', 'otter', '123456');
  await api.savePersona(ANSWERS);
  return api;
}

describe('LocalApi (데모 모드) — 백엔드와 같은 규칙', () => {
  it('가입 질문을 마치기 전에는 세션이 저장되지 않는다', async () => {
    const api = new LocalApi();
    await api.deleteAll();
    await api.signUp('산책하는 수달', 'otter', '123456');
    expect(await api.restore()).toBeNull();
    await api.savePersona(ANSWERS);
    expect((await api.restore())?.persona?.toneStyle).toBe('warm');
  });

  it('추천은 일치도 순, Yes는 같은 방을 돌려주고 추천에서 빠진다', async () => {
    const api = await ready();
    const recs = await api.recommendations();
    expect(recs[0].profile.nickname).toBe('이영희');
    const room = await api.swipe(recs[0].profile.id, true);
    expect(room).toMatchObject({ mode: 'persona', role: 'initiator', maxPersonaTurns: 5 });
    expect((await api.recommendations()).some((r) => r.profile.id === recs[0].profile.id)).toBe(false);
  });

  it('모의 대화 5회, 상담성 질문 역할 안내, 개인정보 차단', async () => {
    const api = await ready();
    const room = (await api.swipe('mock-hong', true))!;
    const res = await api.send(room.id, '이 사람과 잘될 확률은 어느 정도야?');
    expect(res.messages.some((m) => m.kind === 'role' && m.ownerOnly)).toBe(true);
    await expect(api.send(room.id, '010-1234-5678')).rejects.toMatchObject({ code: 'personal_info' });
    for (let i = 0; i < 4; i++) await api.send(room.id, `안녕 ${i}`);
    const err = await api.send(room.id, '여섯 번째').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('persona_turn_limit');
  });

  it('같은 방에서 실제 대화로 전환하고, 연락처는 확인을 거친다', async () => {
    const api = await ready();
    const room = (await api.swipe('mock-hong', true))!;
    await api.send(room.id, '안녕하세요');
    const sw = await api.switchToReal(room.id);
    expect(sw.room).toMatchObject({ id: room.id, mode: 'real' });
    const { messages } = await api.getRoom(room.id);
    expect(messages.some((m) => m.kind === 'transition')).toBe(true);
    expect(messages.at(-1)?.sender).toBe('partner');
    await expect(api.send(room.id, '제 번호 010-2222-3333')).rejects.toMatchObject({ code: 'personal_info_confirm' });
    await expect(api.send(room.id, '제 번호 010-2222-3333', true)).resolves.toBeTruthy();
  });
});
