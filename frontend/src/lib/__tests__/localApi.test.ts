import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/types';
import { LocalApi } from '../../api/local';

/** PR6 백엔드와 같은 순서로 온보딩 답변을 하나씩 제출한다 */
const ANSWER_TEXTS: Record<string, string> = {
  weekend: '주말엔 카페에서 책을 읽고, 가끔 전시를 보러 가요',
  social: '천천히 친해지는 편이에요',
  tone: '다정하고 부드러운 말투가 편해요',
  values: '배려와 대화, 취향 공유를 소중하게 생각해요',
  conflict: '생각을 정리한 뒤 이야기하는 편이에요',
  ideal: '전시 보고 카페에서 천천히 이야기 나누기',
};

/** PR6 백엔드와 같은 순서로 온보딩 답변을 하나씩 제출한다. 마지막 결과를 돌려준다 */
async function answerAll(api: LocalApi, skip: string[] = []) {
  let last: Awaited<ReturnType<LocalApi['answerOnboarding']>> | undefined;
  for (const [id, text] of Object.entries(ANSWER_TEXTS)) {
    if (skip.includes(id)) continue;
    last = await api.answerOnboarding({ questionId: id, text });
  }
  return last!;
}

async function ready() {
  const api = new LocalApi({ persona: 0, partner: 0 });
  await api.deleteAll();
  await api.signUp('산책하는 수달', 'otter', '123456');
  await answerAll(api);
  return api;
}

describe('LocalApi (데모 모드) — 백엔드와 같은 규칙', () => {
  it('온보딩은 질문 순서대로 하나씩만 받고, 완료 전에는 세션이 저장되지 않는다', async () => {
    const api = new LocalApi();
    await api.deleteAll();
    await api.signUp('산책하는 수달', 'otter', '123456');
    expect(await api.restore()).toBeNull();

    // 빈 답변·순서 위반·중복 답변은 백엔드와 같은 오류 코드로 거부
    await expect(api.answerOnboarding({ questionId: 'weekend', text: '' })).rejects.toMatchObject({ code: 'invalid_answer' });
    await expect(api.answerOnboarding({ questionId: 'tone', text: '다정한 말투' })).rejects.toMatchObject({ code: 'invalid_answer' });
    await api.answerOnboarding({ questionId: 'weekend', text: ANSWER_TEXTS.weekend });
    await expect(api.answerOnboarding({ questionId: 'weekend', text: '다시 답하기' })).rejects.toMatchObject({ code: 'invalid_answer' });

    const last = await answerAll(api, ['weekend']);
    expect(last.step).toBe('done');
  });

  it('온보딩 완료 시 5섹션 페르소나 카드가 확정된다', async () => {
    const api = new LocalApi();
    await api.deleteAll();
    await api.signUp('산책하는 수달', 'otter', '123456');
    const state = await api.getOnboarding();
    expect(state.draft?.answered).toEqual([]);
    expect(state.nextQuestion?.id).toBe('weekend');

    const last = await answerAll(api);
    expect(last.step).toBe('done');

    const persona = (await api.restore())?.persona;
    expect(persona?.hobbies).toEqual(expect.arrayContaining(['카페 탐방', '독서', '전시·공연']));
    expect(persona?.ideal).toBe(ANSWER_TEXTS.ideal);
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

  it('차단하면 방이 사라지고 추천·스와이프에서 빠지며, 목록에서 풀 수 있다', async () => {
    const api = await ready();
    const room = (await api.swipe('mock-hong', true))!;
    await api.block('mock-hong');
    expect((await api.listRooms()).some((r) => r.id === room.id)).toBe(false);
    expect((await api.recommendations()).items.some((r) => r.profile.id === 'mock-hong')).toBe(false);
    await expect(api.swipe('mock-hong', true)).rejects.toMatchObject({ code: 'not_found' });
    expect((await api.listBlocks()).map((b) => b.profile.id)).toEqual(['mock-hong']);
    await api.unblock('mock-hong');
    expect(await api.listBlocks()).toEqual([]);
  });

  it('신고는 사유를 검사하고, 신고하면 차단도 된다', async () => {
    const api = await ready();
    await expect(api.report({ targetId: 'mock-hong', reason: 'weird' as never })).rejects.toMatchObject({ code: 'invalid_reason' });
    await api.report({ targetId: 'mock-hong', reason: 'abuse', detail: '불쾌한 말' });
    expect((await api.listBlocks()).map((b) => b.profile.id)).toEqual(['mock-hong']);
  });

  it('카드를 직접 고치면 저장되고, 한 줄 소개는 상태 메시지가 된다. 개인정보·단정 표현은 거절', async () => {
    const api = await ready();
    const before = (await api.restore())!.persona!;
    const saved = await api.updatePersona({ ...before, intro: ' 주말엔 카페에서 책 읽어요 ', hobbies: ['보드게임', '보드게임'] });
    expect(saved).toMatchObject({ intro: '주말엔 카페에서 책 읽어요', hobbies: ['보드게임'] });
    expect(await api.getStatus()).toBe('주말엔 카페에서 책 읽어요');
    expect((await api.restore())!.persona!.hobbies).toEqual(['보드게임']);
    await expect(api.updatePersona({ ...saved, intro: '010-1234-5678로 연락 주세요' })).rejects.toMatchObject({ code: 'personal_info' });
    await expect(api.updatePersona({ ...saved, personality: ['당신은 외향형입니다'] })).rejects.toMatchObject({
      details: { reason: 'assertive_label' },
    });
  });

  it('비밀번호 바꾸기: 지금 비밀번호가 맞아야 하고, 새 비밀번호로 로그인된다', async () => {
    const api = await ready();
    await expect(api.changePassword('999999', '24681357')).rejects.toMatchObject({ code: 'wrong_password' });
    await expect(api.changePassword('123456', '12ab')).rejects.toMatchObject({ code: 'invalid_password' });
    await api.changePassword('123456', '24681357');
    await expect(api.login('산책하는 수달', '123456')).rejects.toBeTruthy();
    await expect(api.login('산책하는 수달', '24681357')).resolves.toBeTruthy();
  });

  it('하루 프로필 제한: 10명까지, 다시 보기로 늘지 않는다', async () => {
    const api = await ready();
    const first = await api.recommendations();
    expect(first.daily).toEqual({ limit: 10, used: 0, remaining: 10 });
    expect(first.items).toHaveLength(10);
    for (const r of first.items) await api.swipe(r.profile.id, false);
    expect(await api.recommendations()).toEqual({ items: [], daily: { limit: 10, used: 10, remaining: 0 } });
    await api.resetPassed();
    expect((await api.recommendations()).daily?.remaining).toBe(0);
    await expect(api.swipe('mock-hong', true)).rejects.toMatchObject({ code: 'daily_limit' });
  });

  it('첫 마디 추천은 3개, 겹치는 취미부터', async () => {
    const api = await ready();
    const room = (await api.swipe('mock-younghee', true))!;
    const items = await api.icebreakers(room.id);
    expect(items).toHaveLength(3);
    expect(items[0]).toMatch(/^저도 /);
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
