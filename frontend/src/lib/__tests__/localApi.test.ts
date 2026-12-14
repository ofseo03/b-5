import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/types';
import { DEFAULT_OPENER, LocalApi, OPENER_MAX } from '../../api/local';
import { MOCK_PROFILES } from '../../data/mockProfiles';
import type { AppState } from '../storage';
import { DEMO_REFINE_QUESTIONS } from '../refine';

/** PR6 백엔드와 같은 순서로 온보딩 답변을 하나씩 제출한다 */
const ANSWER_TEXTS: Record<string, string> = {
  weekend: '주말엔 카페에서 책을 읽고, 가끔 전시를 보러 가요',
  social: '천천히 친해지는 편이에요',
  newhobby: '도자기 공방에 가 보고 싶어요. 손으로 뭘 만드는 게 재밌어 보여서요',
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

/** 데모 모드가 기기에 저장해 둔 내 카드 (화면으로는 내려오지 않는다) */
const cardOf = (api: LocalApi) => (api as unknown as { state: AppState }).state.user!.persona;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function ready(delays: { persona: number; partner: number; accept?: number } = { persona: 0, partner: 0 }) {
  const api = new LocalApi(delays);
  await api.deleteAll();
  await api.signUp('산책하는 수달', '/profiles/M01.webp', '123456', 'male');
  await answerAll(api);
  return api;
}

describe('LocalApi (데모 모드) — 백엔드와 같은 규칙', () => {
  it('회원가입 뒤에는 로그아웃하고, 로그인하면 토키 없이(토키 만들기부터) 시작한다', async () => {
    const api = new LocalApi({ persona: 0, partner: 0 });
    await api.deleteAll();
    await api.signUp('가입하는 수달', '/profiles/M01.webp', '123456', 'male');
    api.logout();
    // 비밀번호가 틀리면 들어갈 수 없다
    await expect(api.login('가입하는 수달', '000000')).rejects.toMatchObject({ code: 'invalid_credentials' });
    // 로그아웃한 뒤에도 가입한 계정으로 로그인할 수 있다 (계정은 기기에 저장돼 있다)
    const again = api;
    const s = await again.login('가입하는 수달', '123456');
    expect(s).toMatchObject({ hasPersona: false, hasOpener: false, user: { nickname: '가입하는 수달', photo: '/profiles/M01.webp' } });
    // 로그인 뒤 가입 질문을 마치면 토키가 생기고, 같은 계정으로 다시 로그인하면 토키가 있다
    const done = await answerAll(again);
    expect(done.step).toBe('done');
    again.logout();
    expect(await again.login('가입하는 수달', '123456')).toMatchObject({ hasPersona: true });
  });

  it('가입할 때는 설문 실험 그룹을 정하지 않는다 (매칭마다 행동으로 정해진다)', async () => {
    const api = new LocalApi({ persona: 0, partner: 0 });
    await api.deleteAll();
    const me = await api.signUp('실험하는 수달', '/profiles/M01.webp', '123456', 'male');
    expect(me).not.toHaveProperty('group');
    api.logout();
    const s = await api.login('실험하는 수달', '123456');
    expect(s.user).not.toHaveProperty('group');
  });

  it('남성에게는 여성, 여성에게는 남성 가상 프로필만 추천한다', async () => {
    const genderOf = (id: string) => MOCK_PROFILES.find((p) => p.id === id)?.gender;
    const forMale = (await (await ready()).recommendations()).items;
    expect(forMale.length).toBeGreaterThan(0);
    expect(forMale.map((r) => r.profile.nickname)).toContain('이영희');
    expect(new Set(forMale.map((r) => genderOf(r.profile.id)))).toEqual(new Set(['female']));

    const api = new LocalApi({ persona: 0, partner: 0 });
    await api.deleteAll();
    await api.signUp('여성수달', '/profiles/F01.webp', '123456', 'female');
    await answerAll(api);
    const forFemale = (await api.recommendations()).items;
    expect(forFemale.length).toBeGreaterThan(0);
    expect(new Set(forFemale.map((r) => genderOf(r.profile.id)))).toEqual(new Set(['male']));
  });

  it('온보딩은 질문 순서대로 하나씩만 받고, 완료 전에는 세션이 저장되지 않는다', async () => {
    const api = new LocalApi();
    await api.deleteAll();
    await api.signUp('산책하는 수달', '/profiles/F01.webp', '123456', 'female');
    expect(await api.restore()).toBeNull();

    // 빈 답변·순서 위반·중복 답변은 백엔드와 같은 오류 코드로 거부
    await expect(api.answerOnboarding({ questionId: 'weekend', text: '' })).rejects.toMatchObject({ code: 'invalid_answer' });
    await expect(api.answerOnboarding({ questionId: 'newhobby', text: '도자기 공방' })).rejects.toMatchObject({ code: 'invalid_answer' });
    await api.answerOnboarding({ questionId: 'weekend', text: ANSWER_TEXTS.weekend });
    await expect(api.answerOnboarding({ questionId: 'weekend', text: '다시 답하기' })).rejects.toMatchObject({ code: 'invalid_answer' });

    const last = await answerAll(api, ['weekend']);
    expect(last.step).toBe('done');
  });

  it('온보딩 완료 시 5섹션 토키 카드가 확정된다', async () => {
    const api = new LocalApi();
    await api.deleteAll();
    await api.signUp('산책하는 수달', '/profiles/F01.webp', '123456', 'female');
    const state = await api.getOnboarding();
    expect(state.draft?.answered).toEqual([]);
    expect(state.nextQuestion?.id).toBe('weekend');

    const last = await answerAll(api);
    expect(last.step).toBe('done');

    // 카드 내용은 화면(Api)으로 내려오지 않고, 만들었는지만 알린다
    expect(await api.restore()).toEqual({
      user: expect.objectContaining({ nickname: '산책하는 수달' }),
      hasPersona: true,
      hasOpener: false,
    });
    const persona = cardOf(api);
    expect(persona?.hobbies).toEqual(expect.arrayContaining(['카페 탐방', '독서', '전시·공연']));
    expect(persona?.ideal).toBe(ANSWER_TEXTS.ideal);
  });

  it('구체화 대화: 5번까지, 답변 내용은 카드에 덧붙고, 응답에는 카드가 없다', async () => {
    const api = await ready();
    const before = cardOf(api);
    expect(await api.getRefine()).toEqual({ turns: 0, maxTurns: 5, question: null });
    await expect(api.answerRefine('등산을 시작했어요')).rejects.toMatchObject({ code: 'refine_no_question' });

    const asked = await api.nextRefineQuestion();
    expect(asked).toEqual({ turns: 0, maxTurns: 5, question: { text: DEMO_REFINE_QUESTIONS[0].text } });
    // 답하지 않은 질문이 있으면 같은 질문을 다시 준다
    expect(await api.nextRefineQuestion()).toEqual(asked);

    expect(await api.answerRefine('요즘 등산이랑 요리에 빠졌어요')).toEqual({ turns: 1, maxTurns: 5, question: null });
    const after = cardOf(api);
    // 기존 취미는 그대로 앞에 남고, 새 취미가 뒤에 붙는다. 다른 섹션은 바뀌지 않는다
    expect(after.hobbies).toEqual([...before.hobbies, '운동·산책', '요리·베이킹']);
    expect({ ...after, hobbies: before.hobbies }).toEqual(before);

    for (const text of ['먼저 다가가는 편이에요', '솔직함이 중요해요', '유쾌한 분위기가 좋아요', '같이 바다 보러 가기']) {
      await api.nextRefineQuestion();
      await api.answerRefine(text);
    }
    expect(await api.getRefine()).toEqual({ turns: 5, maxTurns: 5, question: null });
    await expect(api.nextRefineQuestion()).rejects.toMatchObject({ code: 'refine_limit' });
    const done = cardOf(api);
    expect(done.values).toEqual([...before.values, '솔직함']);
    expect(done.ideal).toBe(`${before.ideal} 같이 바다 보러 가기`);
  });

  it('추천은 일치도 순, Yes는 같은 방을 돌려주고 추천에서 빠진다', async () => {
    const api = await ready();
    const recs = (await api.recommendations()).items;
    expect(recs[0].profile.nickname).toBe('이영희');
    const room = await api.swipe(recs[0].profile.id, true);
    expect(room).toMatchObject({ mode: 'persona', role: 'initiator', maxPersonaTurns: 8 });
    expect((await api.recommendations()).items.some((r) => r.profile.id === recs[0].profile.id)).toBe(false);
  });

  it('방이 열리면 상대의 AI 토키가 상대가 써 둔 첫마디로 먼저 말을 건다 (횟수에 들어가지 않는다)', async () => {
    const api = await ready();
    const hong = MOCK_PROFILES.find((p) => p.id === 'mock-hong')!;
    const room = (await api.swipe('mock-hong', true))!;
    expect(room.personaTurns).toBe(0);
    const { messages } = await api.getRoom(room.id);
    expect(messages.map((m) => [m.sender, m.kind ?? null])).toEqual([
      ['system', 'notice'],
      ['persona', null],
    ]);
    expect(messages[1].text).toBe(hong.opener);
    // 가상 프로필은 모두 첫마디를 갖고 있다
    for (const p of MOCK_PROFILES) {
      expect(p.opener.trim().length).toBeGreaterThan(0);
      expect(p.opener.length).toBeLessThanOrEqual(OPENER_MAX);
    }
  });

  it('내 토키 첫마디: 1~80자, 저장 여부만 알려 준다', async () => {
    const api = await ready();
    await expect(api.setOpener('   ')).rejects.toMatchObject({ code: 'invalid_opener' });
    await expect(api.setOpener('가'.repeat(OPENER_MAX + 1))).rejects.toMatchObject({ code: 'invalid_opener' });
    await api.setOpener('  안녕하세요! 요즘 어떤 영화 보셨어요?  ');
    expect(await api.restore()).toMatchObject({ hasPersona: true, hasOpener: true });
    expect((api as unknown as { state: AppState }).state.user!.opener).toBe('안녕하세요! 요즘 어떤 영화 보셨어요?');
    expect(DEFAULT_OPENER.length).toBeLessThanOrEqual(OPENER_MAX);
  });

  it('모의 대화 8회. 개인정보·상담성 질문을 막거나 안내를 끼워 넣지 않는다', async () => {
    const api = await ready();
    const room = (await api.swipe('mock-hong', true))!;
    const res = await api.send(room.id, '이 사람과 잘될 확률은 어느 정도야?');
    // 내 말만 바로 돌려주고(토키 답은 조금 뒤에 온다), 역할 안내 같은 건 끼지 않는다
    expect(res.messages.map((m) => m.sender)).toEqual(['me']);
    expect((await api.getRoom(room.id)).messages.filter((m) => m.sender === 'system')).toHaveLength(1);
    await expect(api.send(room.id, '010-1234-5678')).resolves.toMatchObject({ room: { personaTurns: 2 } });
    for (let i = 0; i < 6; i++) await api.send(room.id, `안녕 ${i}`);
    const err = await api.send(room.id, '아홉 번째').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('persona_turn_limit');
  });

  it('여성 가입자는 김선달(문장 형식 카드)에게 Yes를 눌러 AI 토키 대화방을 열 수 있다', async () => {
    const api = new LocalApi({ persona: 0, partner: 0 });
    await api.deleteAll();
    await api.signUp('여성수달', '/profiles/F01.webp', '123456', 'female');
    await answerAll(api);
    await api.setOpener('안녕하세요! 반가워요');
    // 데모 요청은 목록 맨 뒤 가상 프로필이 보낸다. 김선달은 그 앞에 있어 둘러보기에 남는다
    expect((await api.listRooms()).map((r) => r.partner.id)).toEqual(['mock-bangja']);

    const seondal = MOCK_PROFILES.find((p) => p.id === 'mock-seondal')!;
    const room = (await api.swipe('mock-seondal', true))!;
    expect(room).toMatchObject({ mode: 'persona', role: 'initiator', personaTurns: 0 });
    expect((await api.getRoom(room.id)).messages.at(-1)).toMatchObject({ sender: 'persona', text: seondal.opener });

    await api.send(room.id, '안녕하세요! 요즘 뭐 하면서 지내요?');
    const { messages } = await api.getRoom(room.id);
    expect(messages.at(-1)?.sender).toBe('persona');
    expect(messages.at(-1)?.text.trim().length).toBeGreaterThan(0);
  });

  it('남성 가입자는 홍계월(문장 형식 카드)에게 Yes를 눌러 AI 토키 대화방을 열 수 있다', async () => {
    const api = await ready();
    await api.setOpener('안녕하세요! 반가워요');
    // 데모 요청은 목록 맨 뒤 여성 가상 프로필이 보낸다. 홍계월은 그 앞에 있어 둘러보기에 남는다
    expect((await api.listRooms()).map((r) => r.partner.id)).toEqual(['mock-hyangdan']);

    const gyewol = MOCK_PROFILES.find((p) => p.id === 'mock-gyewol')!;
    const room = (await api.swipe('mock-gyewol', true))!;
    expect(room).toMatchObject({ mode: 'persona', role: 'initiator', personaTurns: 0 });
    expect((await api.getRoom(room.id)).messages.at(-1)).toMatchObject({ sender: 'persona', text: gyewol.opener });
  });

  it('토키 대화에서 배우기: 내가 쓴 메시지의 내 이야기를 카드에 덧붙이고, 화면으로는 내려오지 않는다', async () => {
    const api = await ready();
    const before = cardOf(api);
    const room = (await api.swipe('mock-hong', true))!;
    const res = await api.send(room.id, '요즘 등산이랑 요리에 빠졌어요');
    expect(JSON.stringify(res)).not.toContain('운동·산책');
    const after = cardOf(api);
    // 기존 내용은 그대로 앞에 남고, 새 취미만 뒤에 붙는다
    expect(after.hobbies).toEqual([...before.hobbies, '운동·산책', '요리·베이킹']);
    expect({ ...after, hobbies: before.hobbies }).toEqual(before);
    // 실제 대화로 넘어간 뒤의 메시지는 반영하지 않는다
    await api.switchToReal(room.id);
    await api.send(room.id, '솔직함이 중요해요');
    expect(cardOf(api).values).toEqual(before.values);
  });

  it('데모: 받은 요청은 대화를 먼저 보고, 수락하면 같은 방에서 실제 대화가 시작된다', async () => {
    const api = await ready();
    await api.setOpener('안녕하세요! 저는 산책을 좋아해요');
    const rooms = await api.listRooms();
    expect(rooms).toHaveLength(1);
    const request = rooms[0];
    expect(request).toMatchObject({ mode: 'persona', role: 'partner' });
    expect(request.realRequestedAt).toBeTruthy();
    // 남성 가입자에게는 여성 가상 프로필이 요청한다
    expect(MOCK_PROFILES.find((p) => p.id === request.partner.id)?.gender).toBe('female');

    // 수락하기 전에도 상대와 내 토키가 나눈 대화가 보인다. 첫 줄은 내가 쓴 첫마디
    const before = (await api.getRoom(request.id)).messages;
    expect(before[0]).toMatchObject({ sender: 'persona', text: '안녕하세요! 저는 산책을 좋아해요' });
    // 그 뒤에는 나에게만 띄운 안내와, 요청한 사람의 AI 토키가 건넨 첫마디가 온다
    expect(before.map((m) => [m.sender, m.personaOf])).toEqual([
      ['persona', 'me'],
      ['partner', undefined],
      ['persona', 'me'],
      ['partner', undefined],
      ['persona', 'me'],
      ['system', undefined],
      ['persona', 'partner'],
    ]);
    expect(before.at(-1)!.text).toBe(MOCK_PROFILES.find((p) => p.id === request.partner.id)!.opener);

    const accepted = await api.acceptReal(request.id);
    expect(accepted.room).toMatchObject({ id: request.id, mode: 'real' });
    const after = (await api.getRoom(request.id)).messages;
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.some((m) => m.kind === 'transition')).toBe(true);
    expect(after.at(-1)).toMatchObject({ sender: 'partner', phase: 'real' });
    await expect(api.send(request.id, '반가워요!')).resolves.toBeTruthy();

    // 첫마디를 다시 저장해도 요청은 한 번만 온다
    await api.setOpener('다른 첫마디');
    expect(await api.listRooms()).toHaveLength(1);
  });

  it('데모: 받은 요청을 정하기 전에 요청한 사람의 AI 토키와 대화할 수 있다 (최대 8회·100자, 횟수는 따로 센다)', async () => {
    const api = await ready();
    await api.setOpener('안녕하세요! 저는 산책을 좋아해요');
    const [request] = await api.listRooms();
    // 가상 프로필이 내 토키에게 보낸 횟수(personaTurns)와 내가 그 사람의 토키에게 보낸 횟수는 따로다
    expect(request).toMatchObject({ role: 'partner', personaTurns: 2, partnerPersonaTurns: 0, maxPersonaTurns: 8 });
    await expect(api.send(request.id, '가'.repeat(101))).rejects.toMatchObject({ status: 422, code: 'invalid_message' });

    const before = cardOf(api);
    const sent = await api.send(request.id, '저는 요리하는 걸 좋아해요', 'persona');
    expect(sent.room).toMatchObject({ mode: 'persona', personaTurns: 2, partnerPersonaTurns: 1 });
    expect(sent.messages.map((m) => m.sender)).toEqual(['me']);
    // 요청한 사람의 토키가 답한다 (내 토키가 아니다)
    const afterFirst = (await api.getRoom(request.id)).messages;
    expect(afterFirst.at(-1)).toMatchObject({ sender: 'persona', personaOf: 'partner', phase: 'persona' });
    // 토키 대화에서 배우기: 요청을 받은 사람이 쓴 말도 그 사람의 토키가 배운다
    expect(cardOf(api).hobbies).toEqual([...before.hobbies, '요리·베이킹']);

    for (let i = 1; i < 8; i++) await api.send(request.id, `안녕하세요 ${i}`);
    const full = await api.getRoom(request.id);
    expect(full.room).toMatchObject({ personaTurns: 2, partnerPersonaTurns: 8 });
    expect(full.messages.at(-1)).toMatchObject({ sender: 'system', ownerOnly: true });
    expect(full.messages.at(-1)!.text).toContain('수락하면 실제 상대와 이어가고');
    await expect(api.send(request.id, '아홉 번째')).rejects.toMatchObject({ status: 409, code: 'persona_turn_limit' });

    // 다 쓴 뒤에도 수락할 수 있고, 나눈 대화는 그대로 남는다
    const accepted = await api.acceptReal(request.id);
    expect(accepted.room).toMatchObject({ mode: 'real', partnerPersonaTurns: 8 });
    expect(accepted.messages.filter((m) => m.sender === 'me' && m.phase === 'persona')).toHaveLength(8);
    // 받은 사람의 설문 그룹은 본인 행동으로: 요청한 사람의 토키와 대화했으니 B (설문 흐름은 survey.test.ts)
    expect(await api.getSurvey(request.id)).toMatchObject({ role: 'partner', group: 'B', eligible: true });
  });

  it('데모: 토키의 답을 기다리는 중에 수락해도 그 답이 전환 알림 앞에 온다', async () => {
    const api = await ready({ persona: 50, partner: 0 });
    await api.setOpener('안녕하세요!');
    const [request] = await api.listRooms();
    await api.send(request.id, '주말엔 뭐 하세요?');
    const accepted = await api.acceptReal(request.id);
    const senders = accepted.messages.map((m) => (m.kind === 'transition' ? 'transition' : m.sender));
    expect(senders.indexOf('transition')).toBeGreaterThan(senders.lastIndexOf('persona'));
    expect(accepted.messages.filter((m) => m.personaOf === 'partner')).toHaveLength(2);
    await wait(80);
    // 늦게 도착한 답이 또 들어가지 않는다
    expect((await api.getRoom(request.id)).messages.filter((m) => m.personaOf === 'partner')).toHaveLength(2);
  });

  it('데모: 받은 요청을 거절하면 방이 닫힌다. 내가 연 방은 수락·거절할 수 없다', async () => {
    const api = await ready();
    await api.setOpener('안녕하세요!');
    const [request] = await api.listRooms();
    const mine = (await api.swipe('mock-hong', true))!;
    await expect(api.acceptReal(mine.id)).rejects.toMatchObject({ code: 'not_partner' });
    await expect(api.declineReal(mine.id)).rejects.toMatchObject({ code: 'not_partner' });
    await api.declineReal(request.id);
    expect((await api.listRooms()).map((r) => r.id)).toEqual([mine.id]);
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

  it('같은 방에서 실제 대화로 전환하고, 연락처를 적어도 막지 않는다', async () => {
    const api = await ready();
    const room = (await api.swipe('mock-hong', true))!;
    await api.send(room.id, '안녕하세요');
    const sw = await api.switchToReal(room.id);
    expect(sw.room).toMatchObject({ id: room.id, mode: 'real' });
    const { messages } = await api.getRoom(room.id);
    expect(messages.some((m) => m.kind === 'transition')).toBe(true);
    expect(messages.at(-1)?.sender).toBe('partner');
    await expect(api.send(room.id, '제 번호 010-2222-3333')).resolves.toBeTruthy();
  });

  it("AI 페르소나의 답장을 기다리는 중에 '대화하기'를 눌러도, 답장이 전환 알림 앞에 남는다", async () => {
    const api = await ready({ persona: 40, partner: 0 });
    const room = (await api.swipe('mock-hong', true))!;
    await api.send(room.id, '주말엔 뭐 하세요?');
    // 답장(40ms 뒤)이 오기 전에 바로 전환한다
    const sw = await api.switchToReal(room.id);
    const order = (list: { sender: string; kind?: string }[]) => list.map((m) => m.kind ?? m.sender);
    const mine = sw.messages.findIndex((m) => m.text === '주말엔 뭐 하세요?');
    expect(sw.messages[mine + 1]).toMatchObject({ sender: 'persona', phase: 'persona' });
    expect(order(sw.messages).indexOf('transition')).toBeGreaterThan(mine + 1);
    // 늦게 온 타이머가 답장을 한 번 더 붙이지 않는다
    await wait(100);
    const after = (await api.getRoom(room.id)).messages;
    expect(after.filter((m) => m.sender === 'persona')).toHaveLength(sw.messages.filter((m) => m.sender === 'persona').length);
    expect(after.filter((m) => m.phase === 'persona' && m.sender !== 'system').every((m) => after.indexOf(m) < order(after).indexOf('transition'))).toBe(true);
  });

  it('페르소나 답장이 오기 전에 한 번 더 보내도 답장은 둘 다 온다', async () => {
    const api = await ready({ persona: 30, partner: 0 });
    const room = (await api.swipe('mock-hong', true))!;
    await api.send(room.id, '안녕하세요');
    await api.send(room.id, '영화 좋아하세요?');
    await wait(100);
    const { messages } = await api.getRoom(room.id);
    // 첫마디 1 + 답장 2
    expect(messages.filter((m) => m.sender === 'persona')).toHaveLength(3);
  });

  it("'대화하기'는 요청만 보내고, 가상 상대가 수락한 뒤에야 실제 대화가 시작된다", async () => {
    const api = await ready({ persona: 0, partner: 0, accept: 40 });
    const room = (await api.swipe('mock-hong', true))!;
    const sw = await api.switchToReal(room.id);
    // 수락 전: 토키 대화 상태 그대로, 요청 시각만 남는다
    expect(sw.room.mode).toBe('persona');
    expect(sw.room.realRequestedAt).toBeTruthy();
    expect(sw.messages.some((m) => m.kind === 'transition')).toBe(false);
    await wait(100);
    // 수락 후: 같은 방이 실제 대화로 바뀐다
    const after = await api.getRoom(room.id);
    expect(after.room).toMatchObject({ id: room.id, mode: 'real' });
    expect(after.messages.some((m) => m.kind === 'transition')).toBe(true);
  });

  it('수락 전에 방을 나가면, 늦게 온 수락이 실제 대화를 시작하지 않는다', async () => {
    const api = await ready({ persona: 0, partner: 0, accept: 40 });
    const room = (await api.swipe('mock-hong', true))!;
    await api.switchToReal(room.id);
    await api.leave(room.id);
    await wait(100);
    const rooms = (api as unknown as { state: AppState }).state.rooms;
    expect(rooms.find((r) => r.id === room.id && r.mode === 'real')).toBeUndefined();
  });

  it('상대 AI 토키에게는 한 번에 100자까지만 보낼 수 있다 (서버와 같은 규칙)', async () => {
    const api = await ready();
    const room = (await api.swipe('mock-hong', true))!;
    await expect(api.send(room.id, '가'.repeat(101))).rejects.toMatchObject({ code: 'invalid_message' });
    await expect(api.send(room.id, '가'.repeat(100))).resolves.toBeTruthy();
    expect((await api.getRoom(room.id)).room.personaTurns).toBe(1);
  });

  it('가상 프로필의 첫 인사가 나가기 전에 메시지를 보내도 첫 인사는 한 번만 한다', async () => {
    // 수락은 바로(accept: 0), 첫 인사만 40ms 늦게 오게 해서 그 사이에 메시지를 보낸다
    const api = await ready({ persona: 0, partner: 40, accept: 0 });
    const room = (await api.swipe('mock-hong', true))!;
    // 토키와 먼저 이야기한 방(A)이라 첫 인사에서 토키 이야기를 꺼낸다
    await api.send(room.id, '안녕하세요');
    await api.switchToReal(room.id);
    await api.send(room.id, '반가워요');
    await wait(120);
    const replies = (await api.getRoom(room.id)).messages.filter((m) => m.sender === 'partner' && m.phase === 'real').map((m) => m.text);
    expect(replies).toHaveLength(2);
    expect(replies[0]).toContain('제 AI 토키랑 나눈 이야기');
    expect(replies[1]).not.toContain('제 AI 토키랑 나눈 이야기');
  });

  it('이미 Yes를 눌렀던 사람: 방이 열려 있으면 그 방을, 나간 뒤에는 다시 열지 않는다 (하루 횟수도 또 쓰지 않는다)', async () => {
    const api = await ready();
    const room = (await api.swipe('mock-hong', true))!;
    expect((await api.recommendations()).daily?.used).toBe(1);
    // 같은 사람을 다시 밀어도 같은 방이 돌아오고 횟수는 그대로다
    expect((await api.swipe('mock-hong', true))?.id).toBe(room.id);
    expect((await api.recommendations()).daily?.used).toBe(1);
    await api.leave(room.id);
    await expect(api.swipe('mock-hong', true)).rejects.toMatchObject({ status: 409, code: 'already_swiped' });
    expect(await api.listRooms()).toEqual([]);
    expect((await api.recommendations()).daily?.used).toBe(1);
  });

  it('쓰는 사이 실제 대화로 바뀌었으면 보내지 않는다 (phase_changed)', async () => {
    const api = await ready({ persona: 0, partner: 0, accept: 0 });
    const room = (await api.swipe('mock-hong', true))!;
    await api.switchToReal(room.id); // 가상 상대가 바로 수락한다
    expect((await api.getRoom(room.id)).room.mode).toBe('real');
    // 토키에게 쓴다고 생각하고 보낸 글은 실제 상대에게 가지 않는다
    await expect(api.send(room.id, '토키에게 하려던 말', 'persona')).rejects.toMatchObject({ status: 409, code: 'phase_changed' });
    expect((await api.getRoom(room.id)).messages.some((m) => m.text === '토키에게 하려던 말')).toBe(false);
    await expect(api.send(room.id, '반가워요', 'real')).resolves.toBeTruthy();
  });

  it('차단을 풀면 그 사람이 추천에 다시 나온다 (넘김 기록도 함께 지운다)', async () => {
    const api = await ready();
    await api.swipe('mock-hong', true);
    await api.block('mock-hong');
    await api.unblock('mock-hong');
    await api.resetPassed();
    const state = (api as unknown as { state: AppState }).state;
    expect(state.swiped.some((x) => x.profileId === 'mock-hong')).toBe(false);
    // 닫힌 방은 다시 열리지 않지만, 다시 Yes를 누르면 새 방이 열린다
    expect(await api.listRooms()).toEqual([]);
    await expect(api.swipe('mock-hong', true)).resolves.toMatchObject({ partner: { id: 'mock-hong' } });
  });

  it('토키를 만든 뒤에는 가입 질문에 다시 답해 카드를 덮어쓸 수 없다', async () => {
    const api = await ready();
    const before = cardOf(api);
    await expect(api.answerOnboarding({ questionId: 'weekend', text: '다시 만들기' })).rejects.toMatchObject({ status: 409, code: 'persona_exists' });
    expect(cardOf(api)).toEqual(before);
  });

  it('방을 열 때 띄우는 안내는 서버와 같은 문구다: 상대에게 보이지 않는다는 것과 내 토키가 배운다는 것을 알린다', async () => {
    const api = await ready();
    const room = (await api.swipe('mock-hong', true))!;
    const notice = (await api.getRoom(room.id)).messages.find((m) => m.kind === 'notice')!;
    expect(notice.ownerOnly).toBe(true);
    expect(notice.text).toContain('상대에게 보이지 않아요');
    expect(notice.text).toContain('내 토키가 배워요');
    const backend = readFileSync(fileURLToPath(new URL('../../../../backend/src/service.ts', import.meta.url)), 'utf8');
    expect(backend).toContain(notice.text);
  });

  it('요청을 받은 방에 띄우는 안내도 서버와 같은 문구다: 요청한 사람의 토키와 대화할 수 있고, 수락 전까지 상대에게 보이지 않는다', async () => {
    const api = await ready();
    await api.setOpener('안녕하세요!');
    const [request] = await api.listRooms();
    const notices = (await api.getRoom(request.id)).messages.filter((m) => m.kind === 'notice');
    expect(notices).toHaveLength(1);
    expect(notices[0].ownerOnly).toBe(true);
    expect(notices[0].text).toContain('요청한 상대의 AI 토키와 이야기해 볼 수 있어요');
    expect(notices[0].text).toContain('수락하기 전까지 상대에게 보이지 않아요');
    expect(notices[0].text).toContain('내 토키가 배워요');
    const backend = readFileSync(fileURLToPath(new URL('../../../../backend/src/service.ts', import.meta.url)), 'utf8');
    expect(backend).toContain(notices[0].text);
  });
});
