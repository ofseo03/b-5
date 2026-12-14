import type Anthropic from '@anthropic-ai/sdk';
import pg from 'pg';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { TokenSigner } from '../src/auth.js';
import { REFINE_LIMITS, appendAllToCard, isCardFull } from '../src/domain/refine.js';
import { ClaudeCardWriter, buildChatLearnPrompt, chatLearnSystemPrompt, sectionSystemPrompt } from '../src/persona/cardWriter.js';
import { MockPersonaEngine } from '../src/persona/engine.js';
import { BFiveService } from '../src/service.js';
import { MemoryStore } from '../src/store/memoryStore.js';
import { PgStore } from '../src/store/pgStore.js';
import type { Store } from '../src/store/store.js';
import { CARD, HONG, REFINE_QUESTION, makeCardWriter, onboard } from './helpers.js';

/** 메모리 저장소와 (TEST_DATABASE_URL이 있으면) PostgreSQL 저장소에서 같은 시나리오를 돌린다 */
const stores: [string, () => Promise<Store>][] = [['memory', async () => new MemoryStore()]];
const pgUrl = process.env.TEST_DATABASE_URL;
if (pgUrl) {
  stores.push([
    'postgres',
    async () => {
      const c = new pg.Client({ connectionString: pgUrl });
      await c.connect();
      await c.query('DELETE FROM moderation_flags; DELETE FROM chat_rooms; DELETE FROM swipes; DELETE FROM users WHERE NOT is_mock;');
      await c.end();
      return new PgStore(pgUrl);
    },
  ]);
}

type Req = { system: string; messages: { content: string }[] };
const isChatLearn = (req: Req) => req.system.includes('대화 한 토막을 읽고');

/**
 * 토키 대화에서 배우기 요청에는 learn(메시지)로 답하고, 나머지(가입·구체화)는 테스트 카드 작성기에 넘긴다.
 * gate가 있으면 배우기 응답을 gate가 풀릴 때까지 붙잡아 둔다.
 */
let makeStore: () => Promise<Store>;
const opened: Store[] = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((s) => s.close()));
});

async function setup(learn: (message: string) => Record<string, unknown> | Error, gate?: Promise<void>) {
  const requests: Req[] = [];
  const base = makeCardWriter() as unknown as { client: { beta: { messages: { create: (req: Req) => Promise<unknown> } } } };
  const create = async (req: Req) => {
    requests.push(req);
    if (!isChatLearn(req)) return base.client.beta.messages.create(req);
    await gate;
    const message = /## 사용자의 메시지\n(.*)/.exec(req.messages[0].content)?.[1] ?? '';
    const result = learn(message);
    if (result instanceof Error) throw result;
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(result) }] };
  };
  const store = await makeStore();
  opened.push(store);
  const writer = new ClaudeCardWriter({ beta: { messages: { create } } } as unknown as Anthropic);
  const service = new BFiveService(store, new MockPersonaEngine(), writer, { mockReplyDelayMs: 0 });
  const app = createApp(service, new TokenSigner('t'));
  return { store, service, app, requests };
}

async function openRoom(app: ReturnType<typeof createApp>) {
  const me = await onboard(app);
  const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true }).expect(201);
  const say = (text: string) => request(app).post(`/api/rooms/${body.room.id}/messages`).set(me.auth).send({ text });
  return { me, roomId: body.room.id as string, say };
}

describe.each(stores)('토키 대화에서 배우기 (%s store)', (_name, make) => {
  beforeEach(() => {
    makeStore = make;
  });
  it('상대 토키와 나눈 대화에서 내가 쓴 내용을 내 토키 카드에 덧붙인다 (기존 내용은 그대로)', async () => {
    const { app, store, service } = await setup((message) =>
      message.includes('등산') ? { hobbies: ['주말 아침마다 가까운 산에 오르는 걸 즐겨요.'], tone: '' } : {},
    );
    const { me, say } = await openRoom(app);
    const before = (await store.getPersona(me.user.id))!;
    await say('안녕하세요!').expect(201);
    await say('요즘은 주말 아침마다 등산 다녀요').expect(201);
    await service.backgroundIdle();

    const after = (await store.getPersona(me.user.id))!;
    expect(after.hobbies).toEqual([...before.hobbies, '주말 아침마다 가까운 산에 오르는 걸 즐겨요.']);
    expect(after.personality).toEqual(before.personality);
    expect(after.tone).toBe(before.tone);
    expect(after.values).toEqual(before.values);
    expect(after.ideal).toBe(before.ideal);
    // 카드는 본인에게 보여 주지 않는다
    expect(JSON.stringify((await request(app).get('/api/me').set(me.auth)).body)).not.toContain('산에 오르는');
  });

  it('답장을 기다리게 하지 않는다: 카드 작성기가 느리거나 실패해도 채팅은 그대로 이어진다', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { app, store, service } = await setup((message) => (message.includes('고장') ? new Error('down') : { values: ['약속을 잘 지키는 걸 중요하게 여겨요.'] }), gate);
    const { me, say } = await openRoom(app);

    // 배우기 응답이 붙잡혀 있어도 메시지와 토키 답장은 바로 온다
    const res = await say('약속은 꼭 지키는 편이에요').expect(201);
    expect(res.body.messages.map((m: { sender: string }) => m.sender)).toEqual(['me', 'persona']);
    await say('검사 고장').expect(201);
    expect((await store.getPersona(me.user.id))!.values).toEqual(CARD.values);

    release();
    await service.backgroundIdle();
    expect((await store.getPersona(me.user.id))!.values).toEqual([...CARD.values, '약속을 잘 지키는 걸 중요하게 여겨요.']);
  });

  it('카드 작성기에는 상대 토키의 말·내 메시지·앞서 쓴 메시지와 카드만 넘긴다 (첫마디·플래그는 넘기지 않는다)', async () => {
    const { app, service, requests } = await setup(() => ({}));
    const { me, say } = await openRoom(app);
    await request(app).put('/api/me/opener').set(me.auth).send({ text: '반가워요 첫마디' }).expect(200);
    await say('첫 메시지예요').expect(201);
    await say('두 번째 메시지예요').expect(201);
    await service.backgroundIdle();

    const learns = requests.filter(isChatLearn);
    expect(learns).toHaveLength(2);
    const prompt = learns[1].messages[0].content;
    expect(prompt).toContain('## 사용자의 메시지\n두 번째 메시지예요');
    expect(prompt).toContain('- 첫 메시지예요');
    expect(prompt).toMatch(/## 상대 토키의 말\n.+/);
    expect(prompt).not.toContain('(없음)');
    expect(JSON.stringify(learns)).not.toMatch(/flagCount|opener|반가워요 첫마디/);
  });

  it('구체화 대화의 답변과 배우기가 겹쳐도 서로 덧붙인 내용을 덮어쓰지 않는다', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { app, store, service } = await setup(() => ({ personality: ['처음 만난 사람에게도 먼저 웃어 주는 편이에요.'] }), gate);
    const { me, say } = await openRoom(app);
    await say('처음 보는 사람한테도 먼저 웃어 줘요').expect(201);
    // 배우기가 진행 중일 때 구체화 대화에 답한다
    await request(app).post('/api/me/refine/question').set(me.auth).expect(200);
    await request(app).post('/api/me/refine/answer').set(me.auth).send({ text: '요즘 클라이밍을 시작했어요.' }).expect(200);
    release();
    await service.backgroundIdle();

    const card = (await store.getPersona(me.user.id))!;
    expect(REFINE_QUESTION.section).toBe('hobbies');
    expect(card.hobbies).toContain('요즘 클라이밍을 시작했어요.');
    expect(card.personality).toContain('처음 만난 사람에게도 먼저 웃어 주는 편이에요.');
  });

  it('섹션 한도를 넘기지 않는다', async () => {
    const long = '가'.repeat(79) + '.';
    const { app, store, service } = await setup(() => ({
      hobbies: Array.from({ length: 10 }, (_, i) => `${i}${long}`),
    }));
    const { me, say } = await openRoom(app);
    await say('이것저것 많이 해요').expect(201);
    await service.backgroundIdle();
    const card = (await store.getPersona(me.user.id))!;
    expect(card.hobbies.join('').length).toBeLessThanOrEqual(REFINE_LIMITS.hobbies);
  });

  it('요청을 받은 사람이 요청한 사람의 토키와 나눈 대화에서도, 쓴 사람의 카드에만 덧붙인다', async () => {
    const { app, store, service, requests } = await setup((message) =>
      message.includes('등산') ? { hobbies: ['주말 아침마다 가까운 산에 오르는 걸 즐겨요.'] } : {},
    );
    const me = await onboard(app, '산책하는 수달');
    const other = await onboard(app, '책 읽는 곰');
    const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: other.user.id, liked: true }).expect(201);
    await request(app).post(`/api/rooms/${body.room.id}/switch`).set(me.auth).expect(200);
    const mineBefore = (await store.getPersona(me.user.id))!;
    const otherBefore = (await store.getPersona(other.user.id))!;

    await request(app).post(`/api/rooms/${body.room.id}/messages`).set(other.auth).send({ text: '요즘은 주말 아침마다 등산 다녀요' }).expect(201);
    await service.backgroundIdle();

    // 요청을 받은 사람(쓴 사람)의 카드에만 덧붙는다. 토키 주인(요청한 사람)의 카드는 그대로다
    expect((await store.getPersona(other.user.id))!.hobbies).toEqual([...otherBefore.hobbies, '주말 아침마다 가까운 산에 오르는 걸 즐겨요.']);
    expect(await store.getPersona(me.user.id)).toEqual(mineBefore);
    // 카드 작성기에는 그 대화(요청한 사람의 토키가 건넨 첫마디)만 넘긴다
    const learns = requests.filter(isChatLearn);
    expect(learns).toHaveLength(1);
    expect(learns[0].messages[0].content).toMatch(/## 상대 토키의 말\n.+/);
  });

  it('실제 대화로 넘어간 뒤의 메시지는 카드에 반영하지 않는다', async () => {
    const { app, service, requests } = await setup(() => ({}));
    const { me, roomId, say } = await openRoom(app);
    await request(app).post(`/api/rooms/${roomId}/switch`).set(me.auth).expect(200);
    await say('실제 대화 메시지').expect(201);
    await service.backgroundIdle();
    expect(requests.filter(isChatLearn)).toHaveLength(0);
  });

  it('가득 찬 카드는 카드 작성기를 부르지 않는다', () => {
    const full = appendAllToCard(
      { hobbies: [], personality: [], values: [], tone: '', ideal: '' },
      {
        hobbies: Array.from({ length: 6 }, (_, i) => `${i}${'가'.repeat(79)}`),
        personality: Array.from({ length: 6 }, (_, i) => `${i}${'나'.repeat(79)}`),
        values: Array.from({ length: 5 }, (_, i) => `${i}${'다'.repeat(79)}`),
        tone: '라'.repeat(200),
        ideal: '마'.repeat(300),
      },
    );
    expect(isCardFull(full)).toBe(true);
    expect(isCardFull({ ...full, ideal: '마'.repeat(200) })).toBe(false);
  });

  it('프롬프트: 내 이야기만 덧붙이고, 상대 이야기·개인정보는 쓰지 않는다', () => {
    const system = chatLearnSystemPrompt();
    expect(system).toContain('상대에 대한 내용을 사용자의 카드에 쓰지 않는다');
    expect(system).toContain('기존 문장을 다시 쓰거나 고치지 않는다');
    expect(system).toContain('사람을 특정할 수 있는 정보는 카드에 옮기지 않는다');
    // 가입 질문용 문구('답변', 선택지)를 쓰지 않고 대화 메시지 기준으로 쓴다
    expect(system).not.toContain('답변');
    expect(system).not.toContain('북적이는');
    expect(system).toContain('메시지를 분석해 이 사람이 어떤 사람인지 서술한다');
    expect(system).toContain('드러난 만큼만');
    expect(buildChatLearnPrompt({ card: CARD, partnerLine: null, message: '안녕', earlier: [] })).toContain('## 상대 토키의 말\n(없음)');
  });

  it('구체화 대화의 하루(ideal)는 가입 질문의 선택지를 전제하지 않고 답변에 드러난 만큼만 쓴다 (가입 질문은 그대로)', () => {
    const base = { question: { id: 'q', title: '질문' }, answer: { questionId: 'q', text: '답' }, section: 'ideal' as const, draft: CARD, allowFollowUp: false };
    const refine = sectionSystemPrompt({ ...base, mode: 'refine' });
    expect(refine).not.toContain('북적이는');
    expect(refine).toContain('답변에서 좋아하는 데이트의 장소·분위기·할 일이 드러났을 때, 드러난 만큼만');
    expect(sectionSystemPrompt(base)).toContain('북적이는 곳과 조용한 곳 중 어느 쪽을 좋아하는지');
    // 다른 섹션은 가입 질문과 같은 설명을 쓴다
    const hobbies = { ...base, section: 'hobbies' as const };
    expect(sectionSystemPrompt({ ...hobbies, mode: 'refine' })).toContain('답변에서 드러난 취미마다 한 문장씩 쓴다');
  });
});
