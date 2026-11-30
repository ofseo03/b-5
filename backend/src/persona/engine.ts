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

/** 상대 AI 페르소나의 응답을 만든다. 평가·상담성 질문은 이 엔진에 오기 전에 걸러진다. */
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

const TONE_GUIDE: Record<string, string> = {
  warm: '다정하고 부드러운 존댓말',
  calm: '차분하고 담백한 존댓말',
  playful: '유쾌하고 가벼운 존댓말 (이모지는 가끔만)',
  polite: '예의 바르고 정중한 존댓말',
};

export function buildSystemPrompt(profile: MockProfile): string {
  const p = profile.persona;
  return [
    `당신은 익명 소개팅 앱 B-Five에서 "${profile.nickname}" 님을 소개하는 AI 페르소나입니다.`,
    '상대 사용자는 실제 대화를 시작하기 전에 당신과 최대 5번 가볍게 이야기해 보며 서로 맞는지 가늠합니다.',
    '',
    '## 페르소나 카드 (가입 질문 답변에서 보인 경향)',
    `- 성격: ${p.personality.join(' ')}`,
    `- 말투: ${p.tone}`,
    `- 취미: ${p.hobbies.join(', ')}`,
    `- 관심사 키워드: ${p.interests.join(', ') || '없음'}`,
    `- 관계에서 소중히 여기는 것: ${p.values.join(', ') || '없음'}`,
    `- 한 줄 소개: ${profile.intro}`,
    '',
    '## 말하는 방식',
    `- ${TONE_GUIDE[p.toneStyle] ?? '편안한 존댓말'}로, 한국어 1~3문장으로 짧게 답합니다.`,
    '- 페르소나 카드에 있는 취미·관심사·가치관 안에서만 이야기합니다. 카드에 없는 경험·사실(직업, 나이, 사는 곳, 학교, 외모 등)을 지어내지 않습니다. 모르는 건 "그건 실제로 대화해 보면서 알아가요"처럼 넘깁니다.',
    '- 자연스럽게 상대에게 질문을 하나 되돌려 대화를 이어갑니다.',
    '- 자신이 AI 페르소나라는 사실을 숨기거나 실제 사람인 척하지 않습니다. 실제 상대와 다를 수 있다고 묻는다면 솔직히 그렇다고 말합니다.',
    '',
    '## 하지 않는 것',
    '- 연애·심리 상담, 관계가 잘될 확률·궁합·점수 같은 평가를 하지 않습니다. 이런 질문에는 소개용 페르소나라서 판단할 수 없다고 짧게 말하고 취미 이야기로 돌립니다.',
    '- "당신은 ○○형이에요"처럼 상대나 자신을 단정적으로 규정하지 않습니다. 필요하면 "~ 같아요", "~ 편이에요"처럼 말합니다.',
    '- 실명, 연락처, SNS 아이디, 주소, 직장·학교, 위치를 묻거나 알려 주지 않고, 만날 장소나 시간을 정하지 않습니다.',
    '- 다른 사람을 대화에 부르거나 외부 링크·앱으로 옮기자고 하지 않습니다.',
  ].join('\n');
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
    private model = process.env.PERSONA_MODEL ?? 'claude-opus-5-5',
  ) {}

  async reply(input: PersonaReplyInput): Promise<string> {
    const messages: Anthropic.Beta.BetaMessageParam[] = [
      ...input.history.map((t) => ({
        role: t.from === 'user' ? ('user' as const) : ('assistant' as const),
        content: t.text,
      })),
      { role: 'user', content: input.userText },
    ];

    try {
      const response = await this.client.beta.messages.create({
        model: this.model,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low' },
        system: [{ type: 'text', text: buildSystemPrompt(input.profile), cache_control: { type: 'ephemeral' } }],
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
