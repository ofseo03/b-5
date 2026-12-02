import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/types';
import { LocalApi } from '../../api/local';
import type { Answer } from '../../types';

const t = (questionId: string, text: string): Answer => ({ questionId, choiceIds: [], text });
const ANSWERS: Answer[] = [
  t('weekend', '주말엔 카페에서 책을 읽고, 가끔 전시를 보러 가요'),
  t('social', '천천히 친해지는 편이에요'),
  t('tone', '다정하고 부드러운 말투가 편해요'),
  t('values', '배려와 대화, 취향 공유를 소중하게 생각해요'),
  t('conflict', '생각을 정리한 뒤 이야기하는 편이에요'),
  t('ideal', '전시 보고 카페에서 천천히 이야기 나누기'),
];

async function ready() {
  const api = new LocalApi({ persona: 0, partner: 0 });
  await api.deleteAll();
  await api.signUp('산책하는 수달', 'otter');
  await api.savePersona(ANSWERS);
  return api;
}

describe('LocalApi (데모 모드) — 백엔드와 같은 규칙', () => {
  it('가입 질문을 마치기 전에는 세션이 저장되지 않는다', async () => {
    const api = new LocalApi();
    await api.deleteAll();
    await api.signUp('산책하는 수달', 'otter');
    expect(await api.restore()).toBeNull();
    await api.savePersona(ANSWERS);
    const persona = (await api.restore())?.persona;
    expect(persona?.tone).toContain('다정하고 부드러운');
    expect(persona?.ideal).toBe('전시 보고 카페에서 천천히 이야기 나누기');
  });

  it('온보딩은 한 질문씩 진행하고, 꼬리 질문은 최대 2개까지만 나온다', async () => {
    const api = new LocalApi({ persona: 0, partner: 0 });
    await api.deleteAll();
    await api.signUp('산책하는 수달', 'otter');
    let step = await api.startOnboarding();
    const seen: string[] = [];
    let followUps = 0;
    // 아주 짧은 답 세 개(카페, 다정, 산책)를 일부러 준다 → 꼬리 질문은 앞의 두 개까지만
    const reply: Record<string, Answer> = {
      weekend: t('weekend', '카페'),
      social: t('social', '천천히 친해지는 편이에요'),
      tone: t('tone', '다정'),
      values: t('values', '배려와 대화를 소중하게 생각해요'),
      conflict: t('conflict', '생각을 정리한 뒤 이야기해요'),
      ideal: t('ideal', '산책'),
    };
    await expect(api.answerOnboarding(reply.social)).rejects.toMatchObject({ code: 'invalid_answer' });
    while (step.step !== 'done') {
      const id = step.question.id;
      seen.push(id);
      if (step.step === 'followUp') {
        expect(step.followUpsUsed).toBe(followUps);
        followUps += 1;
        step = await api.answerOnboarding({ questionId: id, choiceIds: [], text: '조금 더 이야기하면 이래요' });
      } else {
        step = await api.answerOnboarding(reply[id]);
      }
    }
    expect(seen).toEqual(['weekend', 'weekend_more', 'social', 'tone', 'tone_more', 'values', 'conflict', 'ideal']);
    expect(followUps).toBe(2);
    expect(step.persona.hobbies).toContain('카페 탐방');
    expect((await api.restore())?.persona).toEqual(step.persona);
  });

  it('차단하면 방이 사라지고, 추천·스와이프에서 빠진다', async () => {
    const api = await ready();
    const room = (await api.swipe('mock-hong', true))!;
    await api.block('mock-hong');
    expect((await api.listRooms()).some((r) => r.id === room.id)).toBe(false);
    expect((await api.recommendations()).items.some((r) => r.profile.id === 'mock-hong')).toBe(false);
    await api.resetPassed();
    expect((await api.recommendations()).items.some((r) => r.profile.id === 'mock-hong')).toBe(false);
    await expect(api.swipe('mock-hong', true)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('차단 목록을 보고 풀 수 있다', async () => {
    const api = await ready();
    await api.block('mock-hong');
    await api.block('mock-younghee');
    expect((await api.listBlocks()).map((b) => b.profile.nickname)).toEqual(['이영희', '홍길동']);
    await api.unblock('mock-hong');
    expect((await api.listBlocks()).map((b) => b.profile.id)).toEqual(['mock-younghee']);
    await expect(api.swipe('mock-hong', false)).resolves.toBeNull();
  });

  it('신고는 사유를 검사하고, 신고하면 차단도 된다', async () => {
    const api = await ready();
    const room = (await api.swipe('mock-hong', true))!;
    await expect(api.report({ targetId: 'mock-hong', reason: 'weird' as never })).rejects.toMatchObject({ code: 'invalid_reason' });
    await api.report({ targetId: 'mock-hong', roomId: room.id, reason: 'abuse', detail: '불쾌한 말' });
    expect((await api.listRooms()).length).toBe(0);
    expect((await api.recommendations()).items.some((r) => r.profile.id === 'mock-hong')).toBe(false);
  });

  it('카드를 직접 고치면 저장되고, 개인정보·단정 표현은 거절한다', async () => {
    const api = await ready();
    const before = (await api.restore())!.persona!;
    const saved = await api.updatePersona({ ...before, intro: ' 주말엔 카페에서 책 읽어요 ', hobbies: ['보드게임', '보드게임'] });
    expect(saved).toMatchObject({ intro: '주말엔 카페에서 책 읽어요', hobbies: ['보드게임'] });
    expect((await api.restore())!.persona).toEqual(saved);
    await expect(api.updatePersona({ ...saved, intro: '010-1234-5678로 연락 주세요' })).rejects.toMatchObject({
      code: 'personal_info',
      details: { field: 'intro' },
    });
    await expect(api.updatePersona({ ...saved, personality: ['당신은 외향형입니다'] })).rejects.toMatchObject({
      code: 'invalid_card',
      details: { reason: 'assertive_label' },
    });
    await expect(api.updatePersona({ ...saved, personality: [] })).rejects.toMatchObject({ details: { reason: 'too_few' } });
    expect((await api.restore())!.persona).toEqual(saved);
  });

  it('첫 마디 추천은 서버와 같은 규칙으로 3개, 겹치는 취미부터', async () => {
    const api = await ready();
    const room = (await api.swipe('mock-younghee', true))!;
    const items = await api.icebreakers(room.id);
    expect(items).toHaveLength(3);
    expect(items[0]).toMatch(/^저도 /);
  });

  it('하루 프로필 제한: 10명까지, 다시 보기로 늘지 않는다', async () => {
    const api = await ready();
    const first = await api.recommendations();
    expect(first.daily).toEqual({ limit: 10, used: 0, remaining: 10 });
    expect(first.items).toHaveLength(10);
    for (const r of first.items) await api.swipe(r.profile.id, false);
    const done = await api.recommendations();
    expect(done).toEqual({ items: [], daily: { limit: 10, used: 10, remaining: 0 } });
    await api.resetPassed();
    expect((await api.recommendations()).daily?.remaining).toBe(0);
    await expect(api.swipe('mock-hong', true)).rejects.toMatchObject({ code: 'daily_limit' });
  });

  it('데모 모드는 비밀번호·로그인을 쓰지 않는다', async () => {
    const api = new LocalApi();
    expect(api.accounts).toBe(false);
    await expect(api.login()).rejects.toMatchObject({ code: 'not_supported' });
  });

  it('추천은 일치도 순, Yes는 같은 방을 돌려주고 추천에서 빠진다', async () => {
    const api = await ready();
    const recs = (await api.recommendations()).items;
    expect(recs[0].profile.nickname).toBe('이영희');
    const room = await api.swipe(recs[0].profile.id, true);
    expect(room).toMatchObject({ mode: 'persona', role: 'initiator', maxPersonaTurns: 5 });
    expect((await api.recommendations()).items.some((r) => r.profile.id === recs[0].profile.id)).toBe(false);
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
    // 데모 상대는 가상 프로필이라 요청하면 바로 수락된다
    expect(sw.room).toMatchObject({ id: room.id, mode: 'real' });
    expect(sw.room.realRequestedAt).toEqual(expect.any(Number));
    await expect(api.acceptReal()).rejects.toMatchObject({ code: 'not_found' });
    const { messages } = await api.getRoom(room.id);
    expect(messages.some((m) => m.kind === 'transition')).toBe(true);
    expect(messages.at(-1)?.sender).toBe('partner');
    await expect(api.send(room.id, '제 번호 010-2222-3333')).rejects.toMatchObject({ code: 'personal_info_confirm' });
    await expect(api.send(room.id, '제 번호 010-2222-3333', true)).resolves.toBeTruthy();
  });
});
