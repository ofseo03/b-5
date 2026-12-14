import { describe, expect, it, vi } from 'vitest';
import { TokenSigner } from '../src/auth.js';
import { createApp } from '../src/app.js';
import { ClaudeCardWriter, buildIntroPrompt, buildSectionPrompt, cleanIntroSuggestions, introSystemPrompt, refineQuestionSystemPrompt, sectionSystemPrompt } from '../src/persona/cardWriter.js';
import { INTRO_MAX } from '../src/domain/intro.js';
import { MockPersonaEngine } from '../src/persona/engine.js';
import { BFiveService, applySection } from '../src/service.js';
import type Anthropic from '@anthropic-ai/sdk';
import { MemoryStore } from '../src/store/memoryStore.js';
import { ANSWERS, CARD, answerOnboarding, makeCardWriter, signUp } from './helpers.js';

/** 기존 흐름(토키 먼저) 테스트는 설문 실험 A그룹으로 고정한다. B그룹은 survey.test.ts에서 따로 확인한다 */
const GROUP_A = { assignGroup: () => 'A' as const };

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
      new BFiveService(store, new MockPersonaEngine(), writer, { ...GROUP_A, mockReplyDelayMs: 0 }),
      new TokenSigner('test-secret'),
    );
    const { auth, user } = await signUp(app);
    for (const answer of ANSWERS) await answerOnboarding(app, auth, answer).expect(200);
    expect((await store.getPersona(user.id))!.personality).toEqual(['social 답변에서 신중한 경향이 보여요', 'conflict 답변에서 신중한 경향이 보여요']);
  });
});

describe('카드 작성 프롬프트', () => {
  it('성격 섹션에 틀 문장("답변에서 … 경향이 보여요")을 쓰라고 하지 않는다', () => {
    const prompt = sectionSystemPrompt({
      question: { id: 'social', title: '사람들과 어떻게 친해지나요?' },
      answer: { questionId: 'social', text: '천천히 친해지는 편이에요' },
      section: 'personality',
      draft: {},
      allowFollowUp: false,
    });
    expect(prompt).not.toContain('경향이 보여요');
    // 화면 카피용 단정 금지 규칙은 카드(본인에게도 보이지 않는 내부 자료)에 싣지 않는다
    expect(prompt).not.toContain('단정');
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
    // 취미·성격은 가입 질문 두 개가 나눠 채운다
    expect(of('hobbies')).toContain('(문자열 배열, 문장들을 합쳐 160자 이내)');
    expect(of('personality')).toContain('(문자열 배열, 문장들을 합쳐 160자 이내)');
    expect(of('values')).toContain('(문자열 배열, 문장들을 합쳐 240자 이내)');
    expect(of('tone')).toContain('(문자열 하나, 120자 이내)');
    expect(of('tone', 'refine')).toContain('(문자열 하나, 80자 이내)');
    expect(of('ideal')).toContain('(문자열 하나, 120자 이내)');
    expect(of('hobbies', 'refine')).toContain('(문자열 배열, 문장들을 합쳐 160자 이내)');
    for (const section of ['hobbies', 'personality', 'values', 'tone', 'ideal']) expect(of(section)).not.toMatch(/\d+~\d+개|최대 \d+개/);
  });

  it('꼬리 질문을 허용하지 않은 요청에서는 followUp 응답을 무시한다', async () => {
    const reply = { followUp: { questionId: 'weekend_more', text: '더 알려 주세요' }, content: ['책 읽는 걸 좋아해요.'] };
    const create = async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reply) }] });
    const writer = new ClaudeCardWriter({ beta: { messages: { create } } } as unknown as Anthropic);
    const input = { question: { id: 'weekend', title: '질문' }, answer: { questionId: 'weekend', text: '답변' }, section: 'hobbies' as const, draft: {} };
    expect(await writer.writeSection({ ...input, allowFollowUp: false })).toEqual({ kind: 'section', content: ['책 읽는 걸 좋아해요.'] });
    expect((await writer.writeSection({ ...input, allowFollowUp: true })).kind).toBe('followUp');
  });

  it('말투는 직접 쓴 답변 원문의 글투에서 뽑는다', () => {
    const input = {
      question: { id: 'tone', title: '대화할 때 어떤 말투가 편해요?' },
      answer: { questionId: 'tone', text: '다정한 말투가 편해요' },
      section: 'tone' as const,
      draft: {},
      allowFollowUp: false,
      samples: ['주말엔 걍 집에서 넷플 봄 ㅋㅋ', '다정한 말투가 편해요'],
    };
    const system = sectionSystemPrompt(input as Parameters<typeof sectionSystemPrompt>[0]);
    expect(system).toContain('글투를 프로파일링');
    expect(system).not.toContain('꼬리 질문');
    const user = buildSectionPrompt(input as Parameters<typeof buildSectionPrompt>[0]);
    expect(user).toContain('## 이 사람이 직접 쓴 답변 원문 (말투를 뽑을 자료)\n- 주말엔 걍 집에서 넷플 봄 ㅋㅋ\n- 다정한 말투가 편해요');
    // 다른 섹션에는 원문 묶음을 싣지 않는다
    expect(buildSectionPrompt({ ...input, section: 'hobbies', samples: undefined } as Parameters<typeof buildSectionPrompt>[0])).not.toContain('답변 원문');
  });

  it('사람을 특정할 수 있는 정보는 답변에 있어도 카드에 옮기지 않게 한다', () => {
    const prompt = sectionSystemPrompt({
      question: { id: 'weekend', title: '요즘 시간 가는 줄 모르고 하는 게 있어요? 어떤 점이 좋은지도 알려 주세요.' },
      answer: { questionId: 'weekend', text: '회사 근처에서 운동해요' },
      section: 'hobbies',
      draft: {},
      allowFollowUp: false,
    } as Parameters<typeof sectionSystemPrompt>[0]);
    expect(prompt).toContain('사람을 특정할 수 있는 정보는 답변에 있어도 카드에 옮기지 않는다');
  });

  it('구체화 질문은 말투를 직접 묻지 않는다', () => {
    expect(refineQuestionSystemPrompt()).toContain("말투를 직접 묻지 말고");
    // 질문 범위는 카드 섹션으로 정해져 있어 개인정보 금지 목록은 따로 싣지 않는다
    expect(refineQuestionSystemPrompt()).not.toContain('개인정보');
  });

  it('마지막 말투 작성이 실패하면 마지막 답변을 저장하지 않아 다시 보낼 수 있다', async () => {
    let failTone = true;
    const create = async (req: { system: string; messages: { content: string }[] }) => {
      const section = /이번에 작성할 섹션: (\w+)/.exec(req.system)?.[1];
      if (section === 'tone' && failTone) {
        failTone = false;
        throw new Error('잠시 후 다시 시도해 주세요');
      }
      const content = section === 'hobbies' || section === 'personality' || section === 'values' ? ['문장이에요.'] : '문장이에요.';
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ content }) }] };
    };
    const store = new MemoryStore();
    const app = createApp(
      new BFiveService(store, new MockPersonaEngine(), new ClaudeCardWriter({ beta: { messages: { create } } } as unknown as Anthropic)),
      new TokenSigner('t'),
    );
    const { auth, user } = await signUp(app);
    for (const answer of ANSWERS.slice(0, -1)) await answerOnboarding(app, auth, answer).expect(200);
    await answerOnboarding(app, auth, ANSWERS.at(-1)!).expect(503);
    expect(await store.getPersona(user.id)).toBeNull();
    const done = await answerOnboarding(app, auth, ANSWERS.at(-1)!).expect(200);
    expect(done.body.step).toBe('done');
    expect((await store.getPersona(user.id))!.tone).toBe('문장이에요.');
  });

  it('말투는 가입 질문을 모두 마친 뒤 답변 원문 전체로 쓰고, 꼬리 질문은 다른 질문과 겹치지 않게 한다', async () => {
    const requests: Array<{ system: string; messages: Array<{ content: string }> }> = [];
    const service = new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter(requests));
    const app = createApp(service, new TokenSigner('t'));
    const { auth } = await signUp(app);
    for (const answer of ANSWERS) await answerOnboarding(app, auth, answer).expect(200);
    await service.backgroundIdle();
    // 말투는 모든 질문을 마친 뒤 한 번, 답변 원문 전체로 쓴다 (질문·답변 칸 없이)
    const tones = requests.filter((r) => r.system.includes('이번에 작성할 섹션: tone'));
    expect(tones).toHaveLength(1);
    // 카드를 다 쓴 뒤 상태 메시지 기본값(AI 추천)을 한 번 만든다. 카드 작성 요청 중에서는 말투가 마지막이다
    const intros = requests.filter((r) => r.system.includes('상태 메시지 추천 에이전트'));
    expect(intros).toHaveLength(1);
    expect(requests.indexOf(intros[0])).toBeGreaterThan(requests.indexOf(tones[0]));
    expect(requests.filter((r) => !intros.includes(r)).at(-1)).toBe(tones[0]);
    for (const answer of ANSWERS) expect(tones[0].messages[0].content).toContain(`- ${answer.text}`);
    expect(tones[0].messages[0].content).not.toContain('## 질문');
    const hobbies = requests.find((r) => r.system.includes('이번에 작성할 섹션: hobbies'))!;
    expect(hobbies.messages[0].content).not.toContain('답변 원문');
    // 꼬리 질문이 다른 가입 질문과 겹치지 않게 다른 질문들을 싣는다
    expect(hobbies.system).toContain('다른 가입 질문이 따로 묻는 내용은 꼬리 질문으로 묻지 않는다');
    expect(hobbies.system).toContain('아직 안 해 봤지만 해 보고 싶은 게 있어요?');
    expect(hobbies.system).not.toContain('  - 요즘 시간 가는 줄 모르고');
  });
});

describe('상태 메시지 추천 프롬프트', () => {
  it('카드만 넘기고, 길이·단정 표현·개인정보 규칙을 싣는다', () => {
    const system = introSystemPrompt();
    expect(system).toContain(`${INTRO_MAX}자 이내`);
    expect(system).toContain('유형으로 단정하는 표현은 쓰지 않는다');
    expect(system).toContain('사람을 특정할 수 있는 정보는 쓰지 않는다');
    const user = buildIntroPrompt({ card: CARD });
    expect(user).toContain(CARD.hobbies[0]);
  });

  it('후보는 한 줄로 정리하고, 비었거나 60자를 넘거나 단정 표현이거나 겹치면 뺀 뒤 3개까지만 둔다', () => {
    expect(
      cleanIntroSuggestions(['  카페를 좋아해요\n 정말로 ', '', '가'.repeat(61), '당신은 외향형입니다', '카페를 좋아해요 정말로', '산책해요', '전시 봐요', '하나 더']),
    ).toEqual(['카페를 좋아해요 정말로', '산책해요', '전시 봐요']);
    expect(cleanIntroSuggestions('문자열')).toEqual([]);
  });

  it('쓸 만한 후보가 하나도 없으면 오류를 낸다', async () => {
    const create = vi.fn().mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"suggestions": [""]}' }] });
    const writer = new ClaudeCardWriter({ beta: { messages: { create } } } as unknown as Anthropic);
    await expect(writer.suggestIntros({ card: CARD })).rejects.toThrow('상태 메시지를 추천하지 못했어요.');
  });
});
