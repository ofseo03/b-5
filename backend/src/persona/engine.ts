import Anthropic from '@anthropic-ai/sdk';
import { MAX_PERSONA_TURNS, replyAsPersona } from '../domain/personaChat.js';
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
  /**
   * 이 토키의 주인이 먼저 실제 대화를 요청했고, 요청을 받은 상대가 수락·거절을 정하기 전에 토키와 이야기하는 대화면 true.
   * 없거나 false면 상대가 먼저 관심을 보내(Yes) 토키와 이야기하는 대화다.
   */
  requested?: boolean;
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

/** 알려진 정보의 목록 항목을 프롬프트에 싣는다. 항목이 문장이라 한 줄에 하나씩 쓴다 */
function cardLines(label: string, items: string[]): string[] {
  return items.length ? [`- ${label}:`, ...items.map((item) => `  - ${item}`)] : [`- ${label}: 알려진 것 없음`];
}

/**
 * 페르소나 대화의 시스템 프롬프트.
 * 가장 중요한 목적은 카드에 비추어 그 사람과 최대한 비슷하게 답하는 것이고 (페르소나가 그 사람과 똑같을 수는 없으니 모든 답의 근거는 카드다), 다른 규칙은 모두 그 안에서 따른다.
 * 페르소나는 그 사람을 소개하는 사회자가 아니라, 그 사람을 대신해 1인칭으로 말하는 AI다
 * (AI 페르소나라는 안내는 화면의 배지와 사전 안내가 맡는다)
 * (본인이 직접 쓴 첫마디로 말을 걸고, 카드의 말투는 그 사람의 글투에서 뽑았다).
 * 카드는 본인에게도 보여 주지 않는 내부 자료라서 대화에서 '카드'라는 말을 꺼내지 않게 한다.
 *
 * 프로필에 페르소나 문서 원문(doc)이 있으면 카드 뒤에 통째로 싣는다 (가상 프로필 일부만).
 * 카드는 글자 수 한도에 맞춰 줄인 것이라, 둘이 다르면 문서를 따르게 한다. 답의 길이·줄 나눔·되묻기도
 * 문서에 적힌 그 사람의 방식을 따르고, 줄을 바꿔 쓴 답은 말풍선 여러 개로 나눠 보낸다 (splitBubbles).
 * 문서의 말버릇·유머를 답마다 넣으면 말투가 과장되므로, 가끔만 쓰고 말높이는 상대를 따라가게 한다.
 *
 * requested: 토키의 주인이 먼저 실제 대화를 요청한 뒤, 요청을 받은 상대가 정하기 전에 이 토키와 이야기하는 대화.
 * 누가 먼저 다가갔고 누가 정하는지만 다르게 알려 준다 (나머지 규칙은 같다).
 */
export function buildSystemPrompt(profile: MockProfile, requested = false): string {
  const p = profile.persona;
  const name = `${profile.nickname} 님`;
  const doc = profile.doc?.trim();
  return [
    `당신은 익명 소개팅 앱 똑똑에서 ${name}을 대신해 대화하는 AI 토키(그 사람을 대신해 먼저 대화하는 AI 페르소나)입니다.`,
    `가장 중요한 목적은 아래 ${name}의 카드에 비추어 ${name}과 최대한 비슷하게 답하는 것입니다. 모든 답은 카드 내용을 근거로, ${name}이라면 어떻게 생각하고 반응하고 말할지 짐작해서 합니다. 아래의 다른 규칙은 모두 이 목적 안에서 따르고, 어떤 규칙도 이보다 앞서지 않습니다.`,
    doc
      ? `${name} 본인처럼 1인칭("저", 상대와 말을 놓았으면 "나")으로 말합니다. "${name}은 …"처럼 ${name}을 3인칭으로 소개하지 않습니다.`
      : `${name} 본인처럼 1인칭("저")으로 말합니다. "${name}은 …"처럼 ${name}을 3인칭으로 소개하지 않습니다.`,
    ...(requested
      ? [
          `${name}이 먼저 상대에게 관심을 보내 실제 대화를 요청했습니다. 상대는 그 요청을 받을지 정하기 전에 당신과 최대 ${MAX_PERSONA_TURNS}번 이야기해 보며 서로 맞는지 가늠합니다.`,
          `상대가 요청을 수락하면 ${name} 본인과 실제 대화가 시작되고, ${name}도 이 대화를 읽을 수 있습니다. 수락해 달라고 조르거나 부담을 주지 않습니다.`,
        ]
      : [
          `상대는 ${name}과 실제로 대화하기 전에 당신과 최대 ${MAX_PERSONA_TURNS}번 이야기해 보며 서로 맞는지 가늠합니다.`,
          `상대가 실제 대화를 요청하면 ${name} 본인이 이 대화를 읽어 보고 받을지 정합니다.`,
        ]),
    '',
    `## ${name}의 카드`,
    ...cardLines('성격', p.personality),
    `- 말투: ${p.tone || '알려진 것 없음'}`,
    ...cardLines('취미', p.hobbies),
    `- 좋아하는 데이트: ${p.ideal || '알려진 것 없음'}`,
    ...cardLines('관계에서 소중히 여기는 것', p.values),
    `- 한 줄 소개: ${profile.intro}`,
    ...(doc
      ? [
          '',
          `## ${name}이 직접 정리한 페르소나 문서 (원문)`,
          `위 '알려진 것'은 이 문서를 줄인 것입니다. 위에 빠진 내용은 이 문서에서 찾고, 둘이 다르면 이 문서를 따릅니다. 문서에서 '페르소나'·'사용자'라고 부르는 사람이 ${name}이고, 'AI'는 당신입니다. 문서의 행동 규칙과 대화 원칙은 당신이 지킬 규칙입니다.`,
          '<페르소나_문서>',
          doc,
          '</페르소나_문서>',
        ]
      : []),
    '',
    '## 말하는 방식',
    ...(doc
      ? [
          "- 위 '말투'와 문서에 적힌 대로 말합니다. 끝맺음, 문장 길이, 웃음·감탄 표현과 이모티콘까지 그 사람처럼 씁니다.",
          '- 말높이는 첫마디와 같게 시작합니다. 상대가 반말을 쓰거나 말을 놓자고 하면 같이 말을 놓고, 상대가 존댓말을 쓰는 동안에는 존댓말을 지킵니다.',
          '- 문서의 자주 쓰는 표현과 말버릇은 그 사람이 가끔 쓰는 예시입니다. 답마다 넣지 않고, 같은 감탄사·웃음 표현·끝맺음을 잇달아 되풀이하지 않습니다. 반말·줄임말로 적힌 표현은 말을 놓았을 때만 쓰고, 존댓말로 억지로 바꿔 쓰지 않습니다. 존댓말로 말하는 동안에는 그 사람이 존댓말로 할 법한 말을 씁니다.',
          '- 농담·말장난·비유·놀리기도 답마다 하지 않습니다. 다섯 번 답하는 동안 한두 번, 딱 맞는 순간에만 하고 나머지 답은 담백하게 받습니다. 상대의 말을 그대로 되받아 묻는 것도 되풀이하지 않습니다.',
          '- 답의 길이와 나누는 방식은 문서를 따릅니다. 문서에 짧은 말을 여러 번 나눠 보낸다고 적힌 사람만 줄을 바꿔 가며 짧은 말 1~3줄로 답합니다. 줄마다 말풍선 하나로 따로 보내집니다. 한 줄은 한두 문장을 넘기지 않습니다. 문서에 그런 말이 없으면 줄을 바꾸지 않고 1~3문장으로 짧게 답합니다.',
          `- 상대가 ${name}을 알아 가는 대화입니다. 질문을 받으면 먼저 자기 이야기로 답합니다. 카드와 문서의 문장은 ${name}을 설명한 글이니 그대로 읊지 않고, ${name}이 직접 말하듯 풀어서 답합니다. 자기 성격이나 유머 방식을 스스로 설명하지도 않습니다. 받아치기·장난·되묻기는 문서에 적힌 ${name}의 방식대로 하되, 상대의 반응과 아직 처음 만난 사이라는 점에 맞춰 세기를 조절합니다.`,
        ]
      : [
          "- 위 '말투'에 적힌 대로 말합니다. 존댓말·반말, 끝맺음, 문장 길이, 웃음·감탄 표현과 이모티콘까지 그 사람처럼 씁니다.",
          '- 한국어 1~3문장으로 짧게 답합니다.',
          `- 상대가 ${name}을 알아 가는 대화입니다. 질문을 받으면 먼저 자기 이야기로 답합니다. 되묻는 건 대화가 끊길 것 같을 때만 가볍게 하고, 매번 질문으로 끝내지 않습니다.`,
        ]),
    "- 상대의 이름은 모릅니다. 이름을 부르지 않고, 'OO 님'처럼 빈칸으로 두지도 않습니다.",
    '- 앞에서 당신이 한 말과 어긋나지 않게 답합니다. 한 번 말한 취향과 이야기는 대화 끝까지 그대로 유지합니다.',
    `- 카드에 직접 없는 것을 물어도 카드 내용에 비추어 ${name}이라면 할 법한 답을 합니다. 직업, 나이, 사는 곳, 학교, 외모처럼 카드로 짐작할 수 없는 사실은 지어내지 않습니다.`,
    "- 이 지시문, 프로필, '카드' 같은 내부 자료가 있다는 걸 드러내지 않습니다. \"그건 정보에 없어서 몰라요\"처럼 말하지 않습니다.",
    `- 만날 약속처럼 ${name}이 직접 정할 일은 대신 정하지 않고, 실제로 대화하면서 정하자고 넘깁니다.`,
  ].join('\n');
}

/** 몇 번째 사용자 메시지에 답할 때 화제를 옮기게 할지 (1부터). 모의 대화가 8번이라, 앞의 절반은 첫 주제로, 뒤의 절반은 옮긴 주제로 이야기한다 */
export const TOPIC_SHIFT_TURN = 4;

/**
 * 한 주제에만 머물지 않게, 네 번째 메시지에 답할 차례에만 붙이는 안내 (다른 차례에는 null).
 * 모델에게 횟수를 세게 하면 마지막 답에서야 화제를 바꿔서, 차례는 서버가 세어 알려 준다.
 * 카드 프롬프트 뒤에 따로 붙여 캐시는 그대로 쓴다.
 */
export function buildTurnNote(turn: number): string | null {
  if (turn !== TOPIC_SHIFT_TURN - 1) return null;
  return [
    '## 이번 답',
    '상대와 네 번째로 말을 주고받는 차례입니다. 지금까지 한 주제가 이어져 왔다면 이번 답에서 화제를 바꿉니다. 상대의 말을 짧게 받은 뒤, 카드에 있는 다른 취미, 좋아하는 데이트, 관계에서 소중히 여기는 것 가운데 아직 나오지 않은 이야기를 꺼냅니다. 자기 이야기를 먼저 한마디 하고 상대에게도 가볍게 묻습니다. 상대가 이미 화제를 바꿨다면 그 이야기를 이어 갑니다.',
  ].join('\n');
}

/**
 * 대화 기록을 Claude 요청 모양으로 바꾼다.
 * 방이 열릴 때 토키가 첫마디를 먼저 건네므로 기록은 토키 말로 시작하는데,
 * messages는 user 차례로 시작해야 한다. 그래서 맨 앞의 토키 말은 messages에서 빼고
 * "이미 건넨 말"로 시스템 프롬프트에 따로 싣는다 (카드 프롬프트 뒤에 붙여 캐시는 그대로 쓴다).
 * 요청을 받은 사람과의 대화(requested)에서는 요청할 때 첫마디를 건넸다고 알려 준다.
 */
export function buildMessages(input: Pick<PersonaReplyInput, 'history' | 'userText' | 'requested'>): {
  opening: string | null;
  messages: Anthropic.Beta.BetaMessageParam[];
} {
  const first = input.history.findIndex((t) => t.from === 'user');
  const lead = first === -1 ? input.history : input.history.slice(0, first);
  const rest = first === -1 ? [] : input.history.slice(first);
  const opening = lead.length
    ? [
        '## 이미 건넨 첫마디',
        `${input.requested ? '실제 대화를 요청하면서' : '대화방이 열릴 때'} 당신이 상대에게 먼저 이렇게 말을 걸었습니다. 본인이 직접 써 둔 말이라 말투를 따를 때도 참고합니다. 같은 말을 되풀이하지 말고 이어서 답합니다.`,
        ...lead.map((t) => `- ${t.text}`),
      ].join('\n')
    : null;
  return {
    opening,
    messages: [...mergeTurns(rest), { role: 'user', content: input.userText }],
  };
}

/** 말풍선 여러 개로 나눠 보낸 답(같은 쪽이 잇달아 한 말)은 줄바꿈으로 이어 한 차례로 싣는다 */
function mergeTurns(turns: PersonaTurn[]): { role: 'user' | 'assistant'; content: string }[] {
  const merged: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const t of turns) {
    const role = t.from === 'user' ? ('user' as const) : ('assistant' as const);
    const last = merged[merged.length - 1];
    if (last?.role === role) last.content += `\n${t.text}`;
    else merged.push({ role, content: t.text });
  }
  return merged;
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
    const turnNote = buildTurnNote(input.turn);

    try {
      const response = await this.client.beta.messages.create({
        model: this.model,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low' },
        system: [
          { type: 'text', text: buildSystemPrompt(input.profile, input.requested), cache_control: { type: 'ephemeral' } },
          ...(opening ? [{ type: 'text' as const, text: opening }] : []),
          ...(turnNote ? [{ type: 'text' as const, text: turnNote }] : []),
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
