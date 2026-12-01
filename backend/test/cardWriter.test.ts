import { describe, expect, it } from 'vitest';
import { TokenSigner } from '../src/auth.js';
import { createApp } from '../src/app.js';
import { ClaudeCardWriter, MockCardWriter, createCardWriter, type SectionInput } from '../src/persona/cardWriter.js';
import { MockPersonaEngine } from '../src/persona/engine.js';
import { BFiveService } from '../src/service.js';
import { MemoryStore } from '../src/store/memoryStore.js';
import { ANSWERS, answerOnboarding, signUp } from './helpers.js';

const EMPTY = { hobbies: [], personality: [], tone: '', values: [], ideal: '' };

function input(section: SectionInput['section'], text: string, allowFollowUp = true): SectionInput {
  return { question: { id: 'q', title: '질문' }, answer: { questionId: 'q', text }, section, draft: EMPTY, allowFollowUp };
}

describe('카드 작성기 선택', () => {
  it('기본은 Claude, CARD_WRITER=mock일 때만 목업', () => {
    expect(createCardWriter(undefined)).toBeInstanceOf(ClaudeCardWriter);
    expect(createCardWriter('claude')).toBeInstanceOf(ClaudeCardWriter);
    expect(createCardWriter('mock')).toBeInstanceOf(MockCardWriter);
  });
});

describe('목업 카드 작성기 (개발용)', () => {
  const writer = new MockCardWriter();

  it('아주 짧은 답변에는 꼬리 질문을 하고, 허용되지 않으면 바로 작성한다', async () => {
    expect(await writer.writeSection(input('hobbies', '산책'))).toMatchObject({
      kind: 'followUp',
      followUp: { questionId: 'q_more' },
    });
    expect(await writer.writeSection(input('hobbies', '산책', false))).toEqual({ kind: 'section', content: ['산책'] });
  });

  it('취미·가치관은 답변의 명사, 성격은 배열, 단정 표현 없이 쓴다', async () => {
    const hobbies = await writer.writeSection(input('hobbies', '주말엔 카페에서 책을 읽고 전시를 봐요'));
    expect(hobbies).toMatchObject({ kind: 'section' });
    expect((hobbies as { content: string[] }).content).toEqual(expect.arrayContaining(['카페', '전시']));

    const personality = await writer.writeSection(input('personality', '천천히 친해지는 편이에요'));
    expect(personality).toEqual({ kind: 'section', content: ["답변에서 '천천히 친해지는 편이에요' 같은 모습이 보여요."] });

    const tone = await writer.writeSection(input('tone', '다정하고 부드러운 말투'));
    expect((tone as { content: string }).content).toContain('것 같아요');
    expect(JSON.stringify([hobbies, personality, tone])).not.toMatch(/당신은 .+(형|타입)입니다/);
  });

  it('온보딩 전체를 목업으로 끝내면 성격 두 개가 합쳐진 카드가 나온다', async () => {
    const app = createApp(
      new BFiveService(new MemoryStore(), new MockPersonaEngine(), new MockCardWriter(), { mockReplyDelayMs: 0 }),
      new TokenSigner('test-secret'),
    );
    const { auth } = await signUp(app);
    let last;
    for (const answer of ANSWERS) last = await answerOnboarding(app, auth, answer).expect(200);
    expect(last!.body.step).toBe('done');
    expect(last!.body.persona.personality).toHaveLength(2);
    expect(last!.body.persona.hobbies.length).toBeGreaterThan(0);
    expect(last!.body.persona.ideal).toBe('전시 보고 카페에서 천천히 이야기 나누기');
  });
});
