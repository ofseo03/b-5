import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import { loadSeedProfiles } from '../src/store/seedProfiles.js';

const MOCK_PROFILES = loadSeedProfiles();
import { ClaudePersonaEngine, TOPIC_SHIFT_TURN, buildMessages, buildSystemPrompt, buildTurnNote } from '../src/persona/engine.js';
import { splitBubbles } from '../src/domain/personaChat.js';

// 가상 프로필은 모두 페르소나 문서를 갖고 있어서, 문서 없는 프로필(가입자 토키와 같은 경우)은 문서를 빼서 만든다
const profile = { ...MOCK_PROFILES[0], doc: undefined };

function fakeClient(response: unknown) {
  const create = vi.fn().mockResolvedValue(response);
  return { client: { beta: { messages: { create } } } as unknown as Anthropic, create };
}

describe('Claude 토키 엔진', () => {
  it('역할 제한이 담긴 시스템 프롬프트와 대화 기록으로 요청한다', async () => {
    const { client, create } = fakeClient({ stop_reason: 'end_turn', content: [{ type: 'text', text: '반가워요!' }] });
    const engine = new ClaudePersonaEngine(client);
    const text = await engine.reply({
      profile,
      history: [
        { from: 'user', text: '안녕하세요' },
        { from: 'persona', text: '반가워요' },
      ],
      userText: '주말엔 뭐 해요?',
      turn: 1,
    });
    expect(text).toBe('반가워요!');
    const req = create.mock.calls[0][0];
    expect(req.model).toBe('claude-sonnet-5-5');
    expect(req.fallbacks).toBe('default');
    expect(req.messages).toEqual([
      { role: 'user', content: '안녕하세요' },
      { role: 'assistant', content: '반가워요' },
      { role: 'user', content: '주말엔 뭐 해요?' },
    ]);
    const system = req.system[0].text as string;
    expect(system).toContain('홍길동');
    expect(system).toContain('홍길동 님의 카드에 비추어 홍길동 님과 최대한 비슷하게 답하는 것');
    expect(system).toContain('어떤 규칙도 이보다 앞서지 않습니다');
  });

  it('네 번째 메시지에 답할 때만 화제를 옮기라는 안내를 카드 프롬프트 뒤에 붙인다', async () => {
    expect(TOPIC_SHIFT_TURN).toBe(4);
    for (const turn of [0, 1, 2, 4]) expect(buildTurnNote(turn)).toBeNull();
    const note = buildTurnNote(3)!;
    for (const text of ['네 번째로 말을 주고받는 차례', '이번 답에서 화제를 바꿉니다', '아직 나오지 않은 이야기', '상대가 이미 화제를 바꿨다면']) expect(note).toContain(text);

    const create = vi.fn().mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: '좋죠' }] });
    const engine = new ClaudePersonaEngine({ beta: { messages: { create } } } as never);
    const history = [{ from: 'persona' as const, text: '안녕하세요, 주말엔 뭐 하세요?' }];
    await engine.reply({ profile, history, userText: '등산 가요', turn: 2 });
    await engine.reply({ profile, history, userText: '등산 가요', turn: 3 });
    const systems = create.mock.calls.map((c) => (c[0].system as { text: string }[]).map((b) => b.text));
    // 카드 프롬프트(캐시)는 그대로이고, 안내는 첫마디 뒤에 따로 붙는다
    expect(systems[0]).toHaveLength(2);
    expect(systems[1]).toHaveLength(3);
    expect(systems[1][0]).toBe(systems[0][0]);
    expect(systems[1][2]).toBe(note);
  });

  it('시스템 프롬프트: 본인을 대신해 1인칭으로, 카드의 말투로, 앞에서 한 말과 맞게 말한다', () => {
    const system = buildSystemPrompt(profile);
    const name = `${profile.nickname} 님`;
    expect(system).toContain(`${name}을 대신해 대화하는 AI 토키`);
    expect(system).toContain('1인칭');
    expect(system).not.toContain('소개하는 AI 페르소나');
    // 말투는 고정된 존댓말이 아니라 카드의 말투(글투에서 뽑은 것)를 따른다
    expect(system).toContain("'말투'에 적힌 대로 말합니다");
    expect(system).not.toContain('카드의 말투 설명에 맞는 존댓말');
    // 하루 섹션은 지금 질문 이름으로 싣는다
    expect(system).toContain('- 좋아하는 데이트:');
    expect(system).not.toContain('이상적인 만남');
    expect(system).toContain('앞에서 당신이 한 말과 어긋나지 않게');
    expect(system).toContain('매번 질문으로 끝내지 않습니다');
    expect(system).toContain('본인이 이 대화를 읽어 보고');
    // 내부 자료('카드')를 대화에서 드러내지 않는다
    expect(system).toContain("'카드' 같은 내부 자료가 있다는 걸 드러내지 않습니다");
  });

  it('요청을 받은 사람과의 대화(requested): 주인이 먼저 요청했고 상대가 정하는 중이라고 알려 준다 (나머지 규칙은 같다)', async () => {
    const name = `${profile.nickname} 님`;
    const base = buildSystemPrompt(profile);
    const requested = buildSystemPrompt(profile, true);
    expect(requested).toContain(`${name}이 먼저 상대에게 관심을 보내 실제 대화를 요청했습니다`);
    expect(requested).toContain('그 요청을 받을지 정하기 전에 당신과 최대 8번 이야기해 보며');
    expect(requested).toContain('수락해 달라고 조르거나 부담을 주지 않습니다');
    expect(requested).not.toContain('상대가 실제 대화를 요청하면');
    expect(base).toContain(`상대가 실제 대화를 요청하면 ${name} 본인이 이 대화를 읽어 보고 받을지 정합니다`);
    expect(base).not.toContain('먼저 상대에게 관심을 보내');
    // 두 문장 말고는 같은 프롬프트다 (카드·말투·역할 제한)
    const rest = (text: string) => text.split('\n').filter((line) => !/가늠합니다|받을지 정합니다|조르거나/.test(line));
    expect(rest(requested)).toEqual(rest(base));

    // 첫마디는 방이 열릴 때가 아니라 실제 대화를 요청하면서 건넨 말이다
    const history = [{ from: 'persona' as const, text: '안녕하세요, 주말엔 뭐 하세요?' }];
    expect(buildMessages({ history, userText: '저는 등산해요', requested: true }).opening).toContain('실제 대화를 요청하면서 당신이 상대에게 먼저 이렇게 말을 걸었습니다');
    expect(buildMessages({ history, userText: '저는 등산해요' }).opening).toContain('대화방이 열릴 때 당신이 상대에게 먼저 이렇게 말을 걸었습니다');

    const { client, create } = fakeClient({ stop_reason: 'end_turn', content: [{ type: 'text', text: '등산 좋죠!' }] });
    await new ClaudePersonaEngine(client).reply({ profile, history, userText: '저는 등산해요', turn: 0, requested: true });
    expect(create.mock.calls[0][0].system[0].text).toBe(requested);
  });

  it('첫마디로 시작한 대화도 user 차례로 시작하는 요청을 보낸다 (첫마디는 시스템 프롬프트에 싣는다)', async () => {
    const { client, create } = fakeClient({ stop_reason: 'end_turn', content: [{ type: 'text', text: '저는 주로 산책해요!' }] });
    const engine = new ClaudePersonaEngine(client);
    // 첫 번째 사용자 메시지: 기록에는 토키가 건넨 첫마디만 있다
    await engine.reply({ profile, history: [{ from: 'persona', text: '안녕하세요, 주말엔 뭐 하세요?' }], userText: '저는 등산해요', turn: 0 });
    const first = create.mock.calls[0][0];
    expect(first.messages).toEqual([{ role: 'user', content: '저는 등산해요' }]);
    expect(first.system).toHaveLength(2);
    expect(first.system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(first.system[1].text).toContain('안녕하세요, 주말엔 뭐 하세요?');
    expect(first.system[1].cache_control).toBeUndefined();

    // 두 번째 사용자 메시지: 첫마디만 빠지고 나머지 기록은 그대로 간다
    const later = buildMessages({
      history: [
        { from: 'persona', text: '안녕하세요, 주말엔 뭐 하세요?' },
        { from: 'user', text: '저는 등산해요' },
        { from: 'persona', text: '등산 좋죠!' },
      ],
      userText: '어느 산을 좋아하세요?',
    });
    expect(later.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(later.opening).toContain('안녕하세요, 주말엔 뭐 하세요?');
    // 첫마디가 없는 기록은 그대로다
    expect(buildMessages({ history: [], userText: '안녕하세요' })).toEqual({ opening: null, messages: [{ role: 'user', content: '안녕하세요' }] });
  });

  it('페르소나 문서 원문이 있는 프로필(김선달)은 문서를 통째로 싣고, 길이·되묻기는 문서의 방식을 따르게 한다', () => {
    const seondal = MOCK_PROFILES.find((p) => p.key === 'mock-seondal')!;
    const s = buildSystemPrompt(seondal);
    expect(s).toContain('<페르소나_문서>');
    expect(s).toContain(seondal.doc!.trim());
    // 카드에서 줄이느라 빠졌던 내용도 문서로 들어간다
    for (const text of ['"ㅋㅎㅋㅎ" 같은 ㅋ 웃음 표현은 쓰지 않음', '과장된 표현이나 상황에 맞는 드립', '티키타카 > 일방적인 질문과 답변', '호기심과 성장']) expect(s).toContain(text);
    expect(s).toContain('둘이 다르면 이 문서를 따릅니다');
    expect(s).toContain('줄마다 말풍선 하나로 따로 보내집니다');
    // 말투: 말높이는 상대를 따라가고, 말버릇·농담은 답마다 넣지 않고, 카드·문서 문장을 그대로 읊지 않는다
    for (const text of [
      '말높이는 첫마디와 같게 시작합니다',
      '같이 말을 놓고',
      '존댓말로 억지로 바꿔 쓰지 않습니다',
      '답마다 넣지 않고',
      '다섯 번 답하는 동안 한두 번',
      '그대로 읊지 않고',
    ]) expect(s).toContain(text);
    expect(s).not.toContain('한국어 1~3문장으로 짧게 답합니다');
    expect(s).not.toContain('매번 질문으로 끝내지 않습니다');
    // 지어내지 않기·내부 자료 숨기기·약속 넘기기는 그대로다
    for (const word of ['지어내지 않습니다', "'카드' 같은 내부 자료가 있다는 걸 드러내지 않습니다", '대신 정하지 않고']) expect(s).toContain(word);

    // 문서에 길이 이야기가 없는 프로필(홍계월)도 문서를 싣고, 길이는 짧게 답하는 기본을 따른다
    const gyewol = MOCK_PROFILES.find((p) => p.key === 'mock-gyewol')!;
    const g = buildSystemPrompt(gyewol);
    expect(g).toContain(gyewol.doc!.trim());
    for (const text of ['관찰형 + 능청형 + 자조형 유머', '경청 > 일방적인 자기표현']) expect(g).toContain(text);
    expect(g).toContain('문서에 그런 말이 없으면 줄을 바꾸지 않고 1~3문장으로 짧게 답합니다');

    // 문서가 없는 프로필의 프롬프트는 달라지지 않는다
    const plain = buildSystemPrompt(profile);
    expect(plain).not.toContain('페르소나_문서');
    expect(plain).toContain('한국어 1~3문장으로 짧게 답합니다');
    expect(plain).not.toContain('말높이는 첫마디와 같게 시작합니다');
    // 상대 이름은 프롬프트에 없으니, 어느 프로필이든 이름을 부르거나 빈칸으로 두지 않게 한다
    for (const text of [s, g, plain]) expect(text).toContain("'OO 님'처럼 빈칸으로 두지도 않습니다");
    // 가상 프로필은 모두 이름만 다른 김선달(남성)·홍계월(여성)이라 문서도 같다
    expect(MOCK_PROFILES.every((p) => p.doc === (p.gender === 'male' ? seondal.doc : gyewol.doc))).toBe(true);
  });

  it('줄을 바꿔 쓴 답은 말풍선으로 나누고(최대 3개), 나눠 보낸 답은 기록에서 한 차례로 합친다', () => {
    expect(splitBubbles('반가워요!')).toEqual(['반가워요!']);
    expect(splitBubbles('엥?\n\n  그거 써 봤는데  \n좋긴함')).toEqual(['엥?', '그거 써 봤는데', '좋긴함']);
    expect(splitBubbles('하나\n둘\n셋\n넷')).toEqual(['하나', '둘', '셋 넷']);

    const { messages } = buildMessages({
      history: [
        { from: 'persona', text: '안녕하세요!' },
        { from: 'user', text: '안녕하세요' },
        { from: 'persona', text: '엥?' },
        { from: 'persona', text: '벌써 써 봤어요?' },
        { from: 'user', text: '네 ㅋㅋ' },
        { from: 'persona', text: '좋은데' },
      ],
      userText: '추천해 줘요',
    });
    expect(messages).toEqual([
      { role: 'user', content: '안녕하세요' },
      { role: 'assistant', content: '엥?\n벌써 써 봤어요?' },
      { role: 'user', content: '네 ㅋㅋ' },
      { role: 'assistant', content: '좋은데' },
      { role: 'user', content: '추천해 줘요' },
    ]);
  });

  it('거절되거나 실패하면 목업 응답으로 대신한다', async () => {
    const refused = new ClaudePersonaEngine(fakeClient({ stop_reason: 'refusal', content: [] }).client);
    expect(await refused.reply({ profile, history: [], userText: '안녕하세요', turn: 0 })).toContain('AI 토키');

    const create = vi.fn().mockRejectedValue(new Error('network down'));
    const broken = new ClaudePersonaEngine({ beta: { messages: { create } } } as unknown as Anthropic);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await broken.reply({ profile, history: [], userText: '안녕하세요', turn: 0 })).toBeTruthy();
    warn.mockRestore();
  });

  it('시스템 프롬프트는 카드에 없는 사실을 지어내지 않고 약속을 대신 정하지 않도록 한다', () => {
    const s = buildSystemPrompt(profile);
    for (const word of ['카드에 비추어', '최대한 비슷하게', '카드 내용에 비추어', '지어내지 않습니다', '대신 정하지 않고']) expect(s).toContain(word);
    // 흉내 내기보다 앞서는 면책 문구, 말을 흐리는 단서, 정해 둔 회피 멘트는 넣지 않는다
    for (const word of ['## 하지 않는 것', '사실을 숨기거나', '판단할 수 없다', '보인 경향', '알려 드릴게요', '아마 ~ 쪽일', '구체적인 경험']) {
      expect(s).not.toContain(word);
    }
  });
});
