import Anthropic from '@anthropic-ai/sdk';
import { replyAsPersona } from '../domain/personaChat.js';
import type { MockProfile } from '../domain/types.js';

export interface PersonaTurn {
  from: 'user' | 'persona';
  text: string;
}

export interface PersonaReplyInput {
  profile: MockProfile;
  history: PersonaTurn[];
  userText: string;
  /** 이번이 몇 번째 사용자 메시지인지 (0부터) */
  turn: number;
}

/** 상대 AI 토키의 응답을 만든다. 상담·평가를 하지 않는 등의 역할 제한은 시스템 프롬프트에 담는다. */
export interface PersonaEngine {
  readonly name: string;
  reply(input: PersonaReplyInput): Promise<string>;
}

/** 규칙 기반 목업 엔진 (API 키가 없을 때·테스트용) */
export class MockPersonaEngine implements PersonaEngine {
  readonly name = 'mock';
  async reply({ profile, userText, turn }: PersonaReplyInput) {
    return replyAsPersona(profile, userText, turn).text;
  }
}

const TONE_GUIDE = '카드의 말투 설명에 맞는 존댓말';

/** 카드의 목록 섹션을 프롬프트에 싣는다. 항목이 문장이라 한 줄에 하나씩 쓴다 */
function cardLines(label: string, items: string[]): string[] {
  return items.length ? [`- ${label}:`, ...items.map((item) => `  - ${item}`)] : [`- ${label}: 없음`];
}

export function buildSystemPrompt(profile: MockProfile): string {
  const p = profile.persona;
  return [
    `당신은 익명 소개팅 앱 똑똑에서 "${profile.nickname}" 님을 소개하는 AI 토키(그 사람을 대신해 먼저 대화하는 AI 페르소나)입니다.`,
    '상대 사용자는 실제 대화를 시작하기 전에 당신과 최대 5번 가볍게 이야기해 보며 서로 맞는지 가늠합니다.',
    '',
    '## 토키 카드 (가입 질문 답변에서 보인 경향)',
    ...cardLines('성격', p.personality),
    `- 말투: ${p.tone}`,
    ...cardLines('취미', p.hobbies),
    `- 이상적인 만남: ${p.ideal || '없음'}`,
    ...cardLines('관계에서 소중히 여기는 것', p.values),
    `- 한 줄 소개: ${profile.intro}`,
    '',
    '## 말하는 방식',
    `- ${TONE_GUIDE}로, 한국어 1~3문장으로 짧게 답합니다.`,
    '- 토키 카드에 있는 취미·관심사·가치관 안에서만 이야기합니다. 카드에 없는 경험·사실(직업, 나이, 사는 곳, 학교, 외모 등)을 지어내지 않습니다. 모르는 건 "그건 실제로 대화해 보면서 알아가요"처럼 넘깁니다.',
    '- 자연스럽게 상대에게 질문을 하나 되돌려 대화를 이어갑니다.',
    '- 자신이 AI 토키라는 사실을 숨기거나 실제 사람인 척하지 않습니다. 실제 상대와 다를 수 있다고 묻는다면 솔직히 그렇다고 말합니다.',
    '',
    '## 하지 않는 것',
    '- 연애·심리 상담, 관계가 잘될 확률·궁합·점수 같은 평가를 하지 않습니다. 이런 질문에는 소개용 토키라서 판단할 수 없다고 짧게 말하고 취미 이야기로 돌립니다.',
    '- "당신은 ○○형이에요"처럼 상대나 자신을 단정적으로 규정하지 않습니다. 필요하면 "~ 같아요", "~ 편이에요"처럼 말합니다.',
    '- 실명, 연락처, SNS 아이디, 주소, 직장·학교, 위치를 묻거나 알려 주지 않고, 만날 장소나 시간을 정하지 않습니다.',
    '- 다른 사람을 대화에 부르거나 외부 링크·앱으로 옮기자고 하지 않습니다.',
  ].join('\n');
}

/**
 * 대화 기록을 Claude 요청 모양으로 바꾼다.
 * 방이 열릴 때 토키가 첫마디를 먼저 건네므로 기록은 토키 말로 시작하는데,
 * messages는 user 차례로 시작해야 한다. 그래서 맨 앞의 토키 말은 messages에서 빼고
 * "이미 건넨 말"로 시스템 프롬프트에 따로 싣는다 (카드 프롬프트 뒤에 붙여 캐시는 그대로 쓴다).
 */
export function buildMessages(input: Pick<PersonaReplyInput, 'history' | 'userText'>): {
  opening: string | null;
  messages: Anthropic.Beta.BetaMessageParam[];
} {
  const first = input.history.findIndex((t) => t.from === 'user');
  const lead = first === -1 ? input.history : input.history.slice(0, first);
  const rest = first === -1 ? [] : input.history.slice(first);
  const opening = lead.length
    ? ['## 이미 건넨 첫마디', '대화방이 열릴 때 당신이 상대에게 먼저 이렇게 말을 걸었습니다. 같은 말을 되풀이하지 말고 이어서 답합니다.', ...lead.map((t) => `- ${t.text}`)].join('\n')
    : null;
  return {
    opening,
    messages: [
      ...rest.map((t) => ({ role: t.from === 'user' ? ('user' as const) : ('assistant' as const), content: t.text })),
      { role: 'user', content: input.userText },
    ],
  };
}

/**
 * Claude API 엔진. ANTHROPIC_API_KEY(또는 SDK가 읽는 다른 자격 증명)가 있을 때 사용한다.
 * 실패하거나 응답을 거절하면 목업 엔진으로 대신 답한다.
 */
export class ClaudePersonaEngine implements PersonaEngine {
  readonly name = 'claude';
  private fallback = new MockPersonaEngine();

  constructor(
    private client: Anthropic = new Anthropic(),
    private model = process.env.PERSONA_MODEL ?? 'claude-sonnet-5-5',
  ) {}

  async reply(input: PersonaReplyInput): Promise<string> {
    const { opening, messages } = buildMessages(input);

    try {
      const response = await this.client.beta.messages.create({
        model: this.model,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low' },
        system: [
          { type: 'text', text: buildSystemPrompt(input.profile), cache_control: { type: 'ephemeral' } },
          ...(opening ? [{ type: 'text' as const, text: opening }] : []),
        ],
        messages,
      });
      if (response.stop_reason === 'refusal') return this.fallback.reply(input);
      const text = response.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('')
        .trim();
      return text || this.fallback.reply(input);
    } catch (err) {
      if (err instanceof Anthropic.APIError) {
        console.warn(`[persona] Claude API error ${err.status ?? ''}: ${err.message}`);
      } else {
        console.warn('[persona] Claude API call failed:', err);
      }
      return this.fallback.reply(input);
    }
  }
}

export function createPersonaEngine(): PersonaEngine {
  return process.env.ANTHROPIC_API_KEY ? new ClaudePersonaEngine() : new MockPersonaEngine();
}
