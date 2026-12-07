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

describe('Claude 페르소나 엔진', () => {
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
    expect(system).toMatch('상담');
    expect(system).toMatch('연락처');
  });

  it('첫마디로 시작한 대화도 user 차례로 시작하는 요청을 보낸다 (첫마디는 시스템 프롬프트에 싣는다)', async () => {
    const { client, create } = fakeClient({ stop_reason: 'end_turn', content: [{ type: 'text', text: '저는 주로 산책해요!' }] });
    const engine = new ClaudePersonaEngine(client);
    // 첫 번째 사용자 메시지: 기록에는 페르소나가 건넨 첫마디만 있다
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
    expect(await refused.reply({ profile, history: [], userText: '안녕하세요', turn: 0 })).toContain('AI 페르소나');

    const create = vi.fn().mockRejectedValue(new Error('network down'));
    const broken = new ClaudePersonaEngine({ beta: { messages: { create } } } as unknown as Anthropic);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await broken.reply({ profile, history: [], userText: '안녕하세요', turn: 0 })).toBeTruthy();
    warn.mockRestore();
  });

  it('시스템 프롬프트는 카드에 없는 사실·개인정보·위치를 다루지 않도록 한다', () => {
    const s = buildSystemPrompt(profile);
    for (const word of ['지어내지 않습니다', '위치', '외부 링크', 'AI 페르소나라는 사실을 숨기거나']) expect(s).toContain(word);
  });
});
