import { describe, expect, it } from 'vitest';
import { TokenSigner } from '../src/auth.js';
import { createApp } from '../src/app.js';
import { ClaudeCardWriter, buildSectionPrompt, sectionSystemPrompt } from '../src/persona/cardWriter.js';
import { MockPersonaEngine } from '../src/persona/engine.js';
import { BFiveService, applySection } from '../src/service.js';
import type Anthropic from '@anthropic-ai/sdk';
import { MemoryStore } from '../src/store/memoryStore.js';
import { ANSWERS, answerOnboarding, signUp } from './helpers.js';

const EMPTY = { hobbies: [], personality: [], tone: '', values: [], ideal: '' };

describe('카드 초안 반영 (applySection)', () => {
  it('목록 섹션은 문자열로 와도 배열로 합치고, 문장 섹션은 배열로 와도 문장으로 바꾼다', () => {
    let card = applySection(EMPTY, 'personality', '천천히 친해지는 편이에요');
    card = applySection(card, 'personality', '생각을 정리한 뒤 이야기해요');
    card = applySection(card, 'personality', '생각을 정리한 뒤 이야기해요');
    expect(card.personality).toEqual(['천천히 친해지는 편이에요', '생각을 정리한 뒤 이야기해요']);

    card = applySection(card, 'tone', ['다정하고', '부드러운 말투']);
    expect(card.tone).toBe('다정하고 부드러운 말투');

    // 가입 질문에서 취미는 320자까지: 80자 문장 다섯 개 가운데 네 개만 담는다
    const long = ['가', '나', '다', '라', '마'].map((mark) => `${mark.repeat(78)}요.`);
    card = applySection(card, 'hobbies', long);
    expect(card.hobbies).toEqual(long.slice(0, 4));
  });

  it('성격은 Q2·Q5가 두 개씩 써도 네 개 모두 남는다', () => {
    let card = applySection(EMPTY, 'personality', ['천천히 친해져요', '낯을 가려요']);
    card = applySection(card, 'personality', ['의견이 다르면 먼저 들어요', '시간을 두고 이야기해요']);
    expect(card.personality).toEqual(['천천히 친해져요', '낯을 가려요', '의견이 다르면 먼저 들어요', '시간을 두고 이야기해요']);
  });

  it('Claude가 성격을 문자열 하나로 줘도 Q2·Q5 답변이 모두 카드에 남는다', async () => {
    const create = async (req: { system?: string; messages?: { content: string }[] }) => {
      const section = /이번에 작성할 섹션: (\w+)/.exec(req.system ?? '')?.[1];
      const q = /## 질문 \((\w+)\)/.exec(req.messages?.[0]?.content ?? '')?.[1];
      const content =
        section === 'personality'
          ? `${q} 답변에서 신중한 경향이 보여요`
          : section === 'hobbies' || section === 'values'
            ? ['배려']
            : '내용';
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ content }) }] };
    };
    const writer = new ClaudeCardWriter({ beta: { messages: { create } } } as unknown as Anthropic);
    const store = new MemoryStore();
    const app = createApp(
      new BFiveService(store, new MockPersonaEngine(), writer, { mockReplyDelayMs: 0 }),
      new TokenSigner('test-secret'),
    );
    const { auth, user } = await signUp(app);
    for (const answer of ANSWERS) await answerOnboarding(app, auth, answer).expect(200);
    expect((await store.getPersona(user.id))!.personality).toEqual(['social 답변에서 신중한 경향이 보여요', 'conflict 답변에서 신중한 경향이 보여요']);
  });
});

describe('카드 작성 프롬프트', () => {
  it('성격 섹션에 틀 문장("답변에서 … 경향이 보여요")을 쓰라고 하지 않고, 붙이지 말라고 한다', () => {
    const prompt = sectionSystemPrompt({
      question: { id: 'social', title: '사람들과 어떻게 친해지나요?' },
      answer: { questionId: 'social', text: '천천히 친해지는 편이에요' },
      section: 'personality',
      draft: {},
      allowFollowUp: false,
    });
    expect(prompt).toContain('틀 문장은 붙이지 않는다');
    expect(prompt).not.toMatch(/경향이 보여요'처럼 단정하지 않는 한국어 문장으로/);
    // 유형으로 단정하지 않는다는 규칙은 그대로
    expect(prompt).toContain('단정');
  });

  it('가입 질문에서도 목록 섹션은 새 항목만 쓰게 한다 (기존 항목을 다듬어 돌려주면 뒤 답변이 잘린다)', () => {
    const input = {
      question: { id: 'conflict', title: '의견이 다를 때 어떻게 하나요?' },
      answer: { questionId: 'conflict', text: '먼저 들어 보는 편이에요' },
      draft: { personality: ['천천히 친해져요'] },
      allowFollowUp: false,
    };
    const list = sectionSystemPrompt({ ...input, section: 'personality' });
    expect(list).toContain('새로 드러난 내용만 새 문장으로 쓴다');
    expect(list).not.toContain('합쳐 중복 없이 정리한다');
    // 문장 섹션은 통째로 바꾸므로 합쳐서 다시 쓴다
    expect(sectionSystemPrompt({ ...input, section: 'tone' })).toContain('합쳐 중복 없이 정리한다');
  });

  it('꼬리 질문에 답하는 차례에는 원래 질문과 처음 답변을 함께 싣는다', () => {
    const input = {
      question: { id: 'weekend_more', title: '또 하나는 어떤 활동이에요?' },
      answer: { questionId: 'weekend_more', text: '도자기 공방에 다녀요' },
      section: 'hobbies' as const,
      draft: { hobbies: [], personality: [], tone: '', values: [], ideal: '' },
      allowFollowUp: false,
    };
    const previous = { title: '쉬는 날엔 주로 어떻게 보내요?', answer: '클라이밍이랑 또 하나 있어요' };
    const prompt = buildSectionPrompt({ ...input, previous });
    expect(prompt.indexOf('## 앞선 답변\n클라이밍이랑 또 하나 있어요')).toBeGreaterThan(-1);
    expect(prompt.indexOf('## 앞선 답변')).toBeLessThan(prompt.indexOf('## 꼬리 질문 (weekend_more)'));
    expect(prompt).toContain('## 사용자의 답변\n도자기 공방에 다녀요');
    expect(sectionSystemPrompt({ ...input, previous })).toContain('두 답변에서 드러난 내용을 모두 담는다');

    // 꼬리 질문이 아닌 답변은 그대로
    expect(buildSectionPrompt(input)).toContain('## 질문 (weekend_more)');
    expect(buildSectionPrompt(input)).not.toContain('앞선');
    expect(sectionSystemPrompt(input)).not.toContain('두 답변에서');
  });

  it('섹션 분량은 개수가 아니라 글자 수로 알려 준다 (목록은 문자열 배열, 말투·하루는 문자열 하나)', () => {
    const base = { question: { id: 'q', title: '질문' }, answer: { questionId: 'q', text: '답변' }, draft: {}, allowFollowUp: false } as unknown as Parameters<typeof sectionSystemPrompt>[0];
    const of = (section: string, mode?: 'refine') => sectionSystemPrompt({ ...base, section, mode } as Parameters<typeof sectionSystemPrompt>[0]);
    expect(of('hobbies')).toContain('(문자열 배열, 문장들을 합쳐 240자 이내)');
    expect(of('personality')).toContain('(문자열 배열, 문장들을 합쳐 160자 이내)');
    expect(of('values')).toContain('(문자열 배열, 문장들을 합쳐 240자 이내)');
    expect(of('tone')).toContain('(문자열 하나, 80자 이내)');
    expect(of('ideal')).toContain('(문자열 하나, 80자 이내)');
    expect(of('hobbies', 'refine')).toContain('(문자열 배열, 문장들을 합쳐 160자 이내)');
    for (const section of ['hobbies', 'personality', 'values', 'tone', 'ideal']) expect(of(section)).not.toMatch(/\d+~\d+개|최대 \d+개/);
  });
});
