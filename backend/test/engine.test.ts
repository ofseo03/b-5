import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import { loadSeedProfiles } from '../src/store/seedProfiles.js';

const MOCK_PROFILES = loadSeedProfiles();
import { ClaudePersonaEngine, buildMessages, buildSystemPrompt } from '../src/persona/engine.js';

const profile = MOCK_PROFILES[0];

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
