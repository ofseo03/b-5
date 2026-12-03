import Anthropic from '@anthropic-ai/sdk';
import { extractNouns } from '../domain/matching.js';
import type { Answer, Question } from '../domain/types.js';

/** 꼬리 질문: 불명확한 답변에 대해 사용자에게 다시 던질 질문 */
export interface FollowUp {
  /** "<불명확한 답변의 질문 id>_more" 형식 */
  questionId: string;
  /** 사용자에게 보여 줄 질문 문장 */
  text: string;
}

/** 카드 섹션 */
export type Section = 'hobbies' | 'personality' | 'tone' | 'values' | 'ideal';

/** 섹션별 작성 결과: 완성된 섹션 내용 또는 더 확보가 필요한 꼬리 질문 */
export type SectionResult =
  | { kind: 'section'; content: string[] | string }
  | { kind: 'followUp'; followUp: FollowUp };

/** 섹션별 카드 초안 (지금까지 채워진 내용) */
export type CardDraft = Record<Section, string[] | string>;

/**
 * 페르소나 카드 작성 에이전트.
 * 정해진 질문 → 사용자 답변 → 꼬리 질문 판단 → 해당 섹션 작성 → 다음 질문, 로 진행되는
 * 반구조화 온보딩 흐름에서 질문 하나(또는 꼬리 질문 하나)씩을 처리한다.
 * ANTHROPIC_API_KEY가 없으면 서버는 시작되지만, 작성을 요청하는 시점에 오류를 뱉는다 (폴백 없음).
 */
export interface CardWriter {
  readonly name: string;
  writeSection(input: SectionInput): Promise<SectionResult>;
}

export interface SectionInput {
  /** 지금 답할 질문 (메인 질문 또는 진행 중인 꼬리 질문) */
  question: { id: string; title: string };
  /** 사용자의 답변 */
  answer: Answer;
  /** 이 답변으로 채울 카드 섹션 */
  section: Section;
  /** 지금까지 채워진 카드 초안 */
  draft: CardDraft;
  /** 꼬리 질문을 더 할 수 있는지 (횟수 제한에 걸리면 false) */
  allowFollowUp: boolean;
}

/** 유저 프롬프트: 질문과 답변을 정리해 넘긴다 */
export function buildSectionPrompt(input: SectionInput): string {
  const question = input.question;
  return [
    `## 질문 (${question.id})`,
    question.title,
    '',
    '## 사용자의 답변',
    input.answer.text,
    '',
    '## 지금까지 작성된 카드 초안',
    ...Object.entries(input.draft).map(([section, content]) =>
      `- ${section}: ${Array.isArray(content) ? content.join(', ') : content}`,
    ),
  ].join('\n');
}

const SECTION_SPEC: Record<Section, string> = {
  hobbies: '취미 목록 (문자열 배열, 최대 5개). 답변에서 드러난 취미를 한국어 라벨로 쓴다',
  personality: "성격 특징 (문자열 배열, 1~2개). 답변에서 드러난 성향을 '…경향이 보여요'처럼 단정하지 않는 한국어 문장으로 쓴다",
  tone: '편한 말투 설명 (문자열 하나). 답변에서 드러난 말투를 반영한 설명을 쓴다',
  values: '관계에서 소중히 여기는 것 (문자열 배열, 최대 3개). 답변에서 드러난 가치관을 한국어 라벨로 쓴다',
  ideal: '마음 맞는 사람과 보내고 싶은 하루 (문자열 하나). 사용자의 서술을 다듬어 한 문단으로 쓴다',
};

export function sectionSystemPrompt(input: SectionInput): string {
  const followUpRule = input.allowFollowUp
    ? [
        '## 꼬리 질문',
        '- 답변이 명확하지 않아 섹션을 채우기 어렵다면, 대신 다음 JSON으로 응답한다:',
        '  {"followUp": {"questionId": "' + input.question.id + '_more", "text": "<사용자에게 던질 한국어 질문>"}}',
        '- 꼬리 질문은 한 번에 하나만 요청한다.',
        '- 답변으로 섹션을 채울 수 있다면 꼬리 질문 없이 바로 작성한다.',
      ].join('\n')
    : '## 꼬리 질문\n- 추가 질문 없이, 지금 답변만으로 섹션을 작성한다. followUp으로 응답하지 않는다.';
  return [
    '당신은 페르소나 카드 작성 에이전트다. 질문에 대한 답변을 분석하여 지정된 섹션의 내용을 작성한다.',
    '답변이 명확하지 않아 추가적인 질문이 필요한 경우 꼬리 질문을 수행하여 더 많은 내용을 확보한다.',
    '',
    `## 이번에 작성할 섹션: ${input.section}`,
    SECTION_SPEC[input.section],
    '',
    '## 작성 규칙',
    '- 답변에 없는 사실(직업, 나이, 사는 곳, 외모 등)을 지어내지 않는다.',
    '- 문구는 한국어로, 단정하기보다 답변에 근거해 쓴다.',
    `- 지금까지의 ${input.section} 초안이 있다면 그 내용과 합쳐 중복 없이 정리한다.`,
    followUpRule,
    '',
    input.section === 'hobbies' || input.section === 'values' || input.section === 'personality'
      ? '작성할 때는 다음 JSON 형식으로만 답한다 (다른 텍스트 없이): {"content": ["..."]}'
      : '작성할 때는 다음 JSON 형식으로만 답한다 (다른 텍스트 없이): {"content": "..."}',
  ].join('\n');
}

/** Claude 카드 작성 에이전트. 키가 없거나 호출이 실패하면 그 시점에 오류를 뱉는다 (폴백 없음) */
export class ClaudeCardWriter implements CardWriter {
  readonly name = 'claude';
  private client: Anthropic | null;

  constructor(
    client?: Anthropic,
    private model = process.env.CARD_MODEL ?? 'claude-opus-5-5',
  ) {
    this.client = client ?? (process.env.ANTHROPIC_API_KEY ? new Anthropic() : null);
  }

  async writeSection(input: SectionInput): Promise<SectionResult> {
    if (!this.client) throw new Error('ANTHROPIC_API_KEY가 없어서 페르소나 카드를 작성할 수 없어요.');
    const response = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 2000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system: sectionSystemPrompt(input),
      messages: [{ role: 'user', content: buildSectionPrompt(input) }],
    });
    if (response.stop_reason === 'refusal') throw new Error('카드 작성이 거부되었습니다.');
    const raw = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim();
    const json = raw.startsWith('{') ? raw : raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
    const parsed = JSON.parse(json) as { followUp?: { questionId?: unknown; text?: unknown }; content?: unknown };
    if (parsed.followUp) {
      return {
        kind: 'followUp',
        followUp: { questionId: String(parsed.followUp.questionId ?? ''), text: String(parsed.followUp.text ?? '') },
      };
    }
    if (Array.isArray(parsed.content)) {
      return { kind: 'section', content: parsed.content.filter(Boolean).map(String) };
    }
    return { kind: 'section', content: typeof parsed.content === 'string' ? parsed.content.trim() : '' };
  }
}

/** 꼬리 질문을 던질 만큼 답변이 짧다고 보는 기준 (공백 제외 글자 수) */
const MOCK_SHORT_ANSWER = 6;

const clip = (text: string, max = 40) => (text.length > max ? `${text.slice(0, max)}…` : text);

/**
 * 개발용 목업 카드 작성기 (LLM 호출 없음). `CARD_WRITER=mock`일 때만 쓴다.
 * - 답변이 아주 짧으면(공백 제외 6자 미만) 꼬리 질문을 한 번 던진다
 * - 취미·가치관은 답변에서 명사를 뽑고, 나머지는 답변을 근거로 한 완화 표현으로 쓴다
 */
export class MockCardWriter implements CardWriter {
  readonly name = 'mock';

  async writeSection(input: SectionInput): Promise<SectionResult> {
    const text = input.answer.text.trim();
    if (input.allowFollowUp && text.replace(/\s/g, '').length < MOCK_SHORT_ANSWER) {
      return {
        kind: 'followUp',
        followUp: {
          questionId: `${input.question.id}_more`,
          text: `"${clip(text, 20)}"에 대해 조금만 더 자세히 알려 줄래요?`,
        },
      };
    }
    const nouns = [...new Set(extractNouns(text))];
    switch (input.section) {
      case 'hobbies':
        return { kind: 'section', content: nouns.length ? nouns.slice(0, 5) : [clip(text, 20)] };
      case 'values':
        return { kind: 'section', content: nouns.length ? nouns.slice(0, 3) : [clip(text, 20)] };
      case 'personality':
        // 배열로 돌려줘야 Q2·Q5 답변이 덮어쓰지 않고 합쳐진다
        return { kind: 'section', content: [`답변에서 '${clip(text)}' 같은 모습이 보여요.`] };
      case 'tone':
        return { kind: 'section', content: `답변을 보면 ${clip(text)} — 이런 말투를 편하게 느끼는 것 같아요.` };
      case 'ideal':
        return { kind: 'section', content: clip(text, 200) };
    }
  }
}

/**
 * 카드 작성기를 고른다.
 * - 기본: Claude. 키가 없어도 시작하고, 사용 시점에 오류를 뱉는다 (폴백 없음)
 * - `CARD_WRITER=mock`: 개발용 목업 (명시적으로 켰을 때만)
 */
export function createCardWriter(kind = process.env.CARD_WRITER): CardWriter {
  return kind === 'mock' ? new MockCardWriter() : new ClaudeCardWriter();
}

/** 메인 질문 id → 카드 섹션 매핑 (온보딩 순서) */
export const QUESTION_SECTION: Record<string, Section> = {
  weekend: 'hobbies',
  social: 'personality',
  tone: 'tone',
  values: 'values',
  conflict: 'personality',
  ideal: 'ideal',
};

/** 온보딩 질문 순서 */
export function nextQuestion(questions: Question[], draft: { answers: Answer[] }): Question | undefined {
  return questions.find((q) => !draft.answers.some((a) => a.questionId === q.id));
}
