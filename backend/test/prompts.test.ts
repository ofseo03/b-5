import type Anthropic from '@anthropic-ai/sdk';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { TokenSigner } from '../src/auth.js';
import { createApp } from '../src/app.js';
import { ClaudeCardWriter } from '../src/persona/cardWriter.js';
import { ClaudePersonaEngine, MockPersonaEngine } from '../src/persona/engine.js';
import { BFiveService } from '../src/service.js';
import { MemoryStore } from '../src/store/memoryStore.js';
import { loadSeedProfiles } from '../src/store/seedProfiles.js';
import { ANSWERS, CARD, answerOnboarding, signUp } from './helpers.js';

/**
 * 프롬프트 전문 스냅샷.
 * Claude에 실제로 보내는 요청(모델·설정·system·messages)을 상황별로 docs/prompts.md에 그대로 남긴다.
 * 프롬프트를 바꾸면 이 파일도 같이 바뀌어야 테스트가 통과한다: `npx vitest run test/prompts.test.ts -u`로 다시 만든다.
 * 그래서 프롬프트를 고친 PR은 diff에 모든 프롬프트의 바뀐 전문이 보인다.
 */

interface Req {
  model: string;
  max_tokens: number;
  betas?: string[];
  fallbacks?: unknown;
  output_config?: unknown;
  system: string | Array<{ type: string; text: string; cache_control?: unknown }>;
  messages: Array<{ role: string; content: string }>;
}

const ok = (body: unknown) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(body) }] });

function fence(text: string): string[] {
  return ['````text', text, '````'];
}

function render(title: string, note: string, req: Req): string {
  const params = { model: req.model, max_tokens: req.max_tokens, betas: req.betas, fallbacks: req.fallbacks, output_config: req.output_config };
  const system =
    typeof req.system === 'string'
      ? ['### system', '', ...fence(req.system)]
      : req.system.flatMap((block, i) => [
          `### system 블록 ${i + 1}${block.cache_control ? ' (프롬프트 캐시)' : ''}`,
          '',
          ...fence(block.text),
          '',
        ]);
  const messages = req.messages.flatMap((m, i) => [`### messages[${i}] — ${m.role}`, '', ...fence(m.content), '']);
  return [`## ${title}`, '', note, '', '```json', JSON.stringify(params, null, 2), '```', '', ...system, '', ...messages].join('\n');
}

/** 가입 질문 → 구체화 대화까지 실제 서비스 흐름으로 진행하며 카드 작성 요청을 모은다 */
async function cardWriterRequests(): Promise<Req[]> {
  const requests: Req[] = [];
  let followUpGiven = false;
  const create = vi.fn(async (req: Req) => {
    requests.push(req);
    const system = typeof req.system === 'string' ? req.system : '';
    const user = req.messages[0].content;
    if (system.includes('추가 질문 하나를 만든다')) return ok({ section: 'tone', text: '요즘 친구랑 나눈 이야기 중에 기억나는 게 있어요?' });
    if (user.includes('## 질문 (weekend)') && !followUpGiven) {
      followUpGiven = true;
      return ok({ followUp: { questionId: 'weekend_more', text: '그중 요즘 가장 빠져 있는 건 뭐예요?' } });
    }
    const section = /이번에 작성할 섹션: (\w+)/.exec(system)?.[1] as keyof typeof CARD;
    return ok({ content: CARD[section] });
  });
  const writer = new ClaudeCardWriter({ beta: { messages: { create } } } as unknown as Anthropic);
  const app = createApp(new BFiveService(new MemoryStore(), new MockPersonaEngine(), writer, { mockReplyDelayMs: 0 }), new TokenSigner('t'));
  const { auth } = await signUp(app);
  await answerOnboarding(app, auth, ANSWERS[0]).expect(200);
  await answerOnboarding(app, auth, { questionId: 'weekend_more', text: '요즘은 소설을 많이 읽어요' }).expect(200);
  for (const answer of ANSWERS.slice(1)) await answerOnboarding(app, auth, answer).expect(200);
  await request(app).post('/api/me/refine/question').set(auth).expect(200);
  await request(app).post('/api/me/refine/answer').set(auth).send({ text: '어제 친구랑 떡볶이 먹으면서 수다 떨었는데 진짜 웃겼어요 ㅋㅋ' }).expect(200);
  return requests;
}

/** 페르소나 대화 요청: 첫마디로 열린 방에서 두 번째 메시지를 보낼 때 */
async function personaRequest(): Promise<Req> {
  const create = vi.fn().mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: '좋아요!' }] });
  const engine = new ClaudePersonaEngine({ beta: { messages: { create } } } as unknown as Anthropic);
  await engine.reply({
    profile: loadSeedProfiles()[0],
    history: [
      { from: 'persona', text: '안녕하세요! 요즘 주말엔 뭐 하면서 보내세요?' },
      { from: 'user', text: '저는 등산 다녀요' },
      { from: 'persona', text: '오 등산 멋지네요. 저는 주말엔 주로 산책해요.' },
    ],
    userText: '산책은 어디로 자주 가요?',
    turn: 1,
  });
  return create.mock.calls[0][0] as Req;
}

describe('프롬프트 전문 스냅샷 (docs/prompts.md)', () => {
  it('상황별로 Claude에 보내는 요청이 docs/prompts.md와 같다', async () => {
    const cards = await cardWriterRequests();
    const bySection = (section: string, nth = 0) =>
      cards.filter((r) => typeof r.system === 'string' && r.system.includes(`이번에 작성할 섹션: ${section}`))[nth];
    const refineQuestion = cards.find((r) => typeof r.system === 'string' && r.system.includes('추가 질문 하나를 만든다'))!;
    const refineAnswer = cards.at(-1)!;

    const doc = [
      '# 프롬프트 전문',
      '',
      '> 이 파일은 `backend/test/prompts.test.ts`가 만든다. 직접 고치지 않는다.',
      '> 프롬프트를 바꾸면 `cd backend && npx vitest run test/prompts.test.ts -u`로 다시 만들고 함께 커밋한다.',
      '> 예시 답변·카드·대화는 테스트용 가짜 데이터다.',
      '',
      'Claude를 부르는 곳은 세 군데다: 카드 작성(`src/persona/cardWriter.ts`의 `writeSection`), 구체화 질문(`askRefine`), 페르소나 대화(`src/persona/engine.ts`).',
      '',
      render(
        '1. 가입 질문 → 카드 섹션 작성 (목록 섹션, 꼬리 질문 가능)',
        '메인 질문에 답할 때. 답이 모호하면 섹션 대신 꼬리 질문(JSON `followUp`)을 돌려줄 수 있다. 성격·가치관도 같은 형태다.',
        bySection('hobbies', 0),
      ),
      render(
        '2. 가입 질문 → 꼬리 질문의 답',
        '꼬리 질문에 답할 때. 꼬리 질문의 답에는 다시 꼬리 질문을 하지 않는다.',
        bySection('hobbies', 1),
      ),
      render(
        '3. 가입 질문 → 말투 섹션 작성',
        '말투는 답변 내용이 아니라 지금까지 직접 쓴 답변 원문의 글투에서 뽑는다. 원문 묶음은 말투 섹션에만 싣는다.',
        bySection('tone'),
      ),
      render('4. 가입 질문 → 하루 섹션 작성 (문장 섹션)', '마지막 질문. 문장 하나로 쓰는 섹션의 형태다.', bySection('ideal')),
      render('5. 구체화 대화 → 추가 질문 만들기', '카드를 만든 뒤 최대 5회. 지금 카드와 지금까지의 추가 대화를 보고 질문 하나를 만든다.', refineQuestion),
      render(
        '6. 구체화 대화 → 답변을 카드에 덧붙이기 (말투 섹션)',
        '가입 질문과 같은 카드 작성 프롬프트의 refine 모드. 기존 내용은 고치지 않고 새로 드러난 내용만 쓴다. 말투 섹션이라 추가 대화의 답변 원문도 싣는다.',
        refineAnswer,
      ),
      render(
        '7. 페르소나 모의 대화',
        '방이 열릴 때 페르소나가 본인이 써 둔 첫마디로 먼저 말을 건다. 그 첫마디는 system 블록 2에 싣고, messages는 첫 사용자 메시지부터 대화 전체를 user/assistant로 번갈아 싣는다.',
        await personaRequest(),
      ),
    ].join('\n');

    await expect(doc).toMatchFileSnapshot('../docs/prompts.md');
  });
});
