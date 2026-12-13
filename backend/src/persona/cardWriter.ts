import Anthropic from '@anthropic-ai/sdk';
import { CARD_SECTIONS, type CardAdditions, type CardSection, type Refinement } from '../domain/refine.js';
import { ASSERTIVE_LABEL, INTRO_MAX, INTRO_SUGGESTION_COUNT, normalizeIntro } from '../domain/intro.js';
import type { Answer, Question } from '../domain/types.js';

/** 꼬리 질문: 불명확한 답변에 대해 사용자에게 다시 던질 질문 */
export interface FollowUp {
  /** "<불명확한 답변의 질문 id>_more" 형식 */
  questionId: string;
  /** 사용자에게 보여 줄 질문 문장 */
  text: string;
}

/** 카드 섹션 */
export type Section = CardSection;

/** 섹션별 작성 결과: 완성된 섹션 내용 또는 더 확보가 필요한 꼬리 질문 */
export type SectionResult =
  | { kind: 'section'; content: string[] | string }
  | { kind: 'followUp'; followUp: FollowUp };

/** 섹션별 카드 초안 (지금까지 채워진 내용) */
export type CardDraft = Record<Section, string[] | string>;

/**
 * 토키 카드 작성 에이전트.
 * 정해진 질문 → 사용자 답변 → 꼬리 질문 판단 → 해당 섹션 작성 → 다음 질문, 로 진행되는
 * 반구조화 온보딩 흐름에서 질문 하나(또는 꼬리 질문 하나)씩을 처리한다.
 * ANTHROPIC_API_KEY가 없으면 서버는 시작되지만, 작성을 요청하는 시점에 오류를 뱉는다 (폴백 없음).
 */
export interface CardWriter {
  readonly name: string;
  /** 작성할 수 있는 상태인지 (키가 없으면 false). 백그라운드 작업은 false면 부르지 않는다 */
  readonly ready: boolean;
  writeSection(input: SectionInput): Promise<SectionResult>;
  /** 토키 구체화 대화: 완성된 카드를 더 구체적으로 만들 추가 질문 하나를 정한다 */
  askRefine(input: RefineQuestionInput): Promise<RefineQuestion>;
  /**
   * 토키 대화에서 배우기: 상대 토키와 나눈 대화에서 사용자가 자기 이야기로 새로 드러낸 내용을 섹션별로 뽑는다.
   * 기존 카드 내용은 다시 쓰지 않는다 (덧붙일 것만 돌려준다). 새로 드러난 내용이 없으면 빈 객체.
   */
  learnFromChat(input: ChatLearnInput): Promise<CardAdditions>;
  /**
   * 상태 메시지 추천: 카드를 보고 다른 사람에게 보일 짧은 상태 메시지 후보를 만든다.
   * INTRO_MAX자 이내 문장을 최대 INTRO_SUGGESTION_COUNT개 돌려준다 (하나도 못 만들면 오류).
   */
  suggestIntros(input: IntroSuggestInput): Promise<string[]>;
}

export interface IntroSuggestInput {
  /** 지금 카드 */
  card: CardDraft;
}

export interface ChatLearnInput {
  /** 지금 카드 */
  card: CardDraft;
  /** 사용자가 답한 상대 토키의 말 (방의 첫 메시지라면 상대 토키의 첫마디). 없으면 null */
  partnerLine: string | null;
  /** 이번에 사용자가 쓴 메시지 */
  message: string;
  /** 이 방에서 사용자가 앞서 쓴 메시지들 (말투를 뽑을 자료, 오래된 순) */
  earlier: string[];
}

/** 구체화 대화의 추가 질문: 어느 섹션을 채울 질문인지와 질문 문장 */
export interface RefineQuestion {
  section: Section;
  text: string;
}

export interface RefineQuestionInput {
  /** 지금 카드 */
  card: CardDraft;
  /** 지금까지의 추가 대화 (같은 질문을 되풀이하지 않게) */
  asked: Refinement[];
}

export interface SectionInput {
  /** 지금 답할 질문 (메인 질문 또는 진행 중인 꼬리 질문) */
  question: { id: string; title: string };
  /** 사용자의 답변 */
  answer: Answer;
  /**
   * 꼬리 질문에 답하는 차례일 때: 꼬리 질문을 부른 원래 질문과 그때의 답변.
   * 원래 답변은 아직 카드에 쓰이지 않았으므로, 이번 답변과 함께 넘겨 둘 다 섹션에 담게 한다.
   */
  previous?: { title: string; answer: string };
  /** 이 답변으로 채울 카드 섹션 */
  section: Section;
  /** 지금까지 채워진 카드 초안 */
  draft: CardDraft;
  /** 꼬리 질문을 더 할 수 있는지 (횟수 제한에 걸리면 false) */
  allowFollowUp: boolean;
  /** 'refine': 구체화 대화. 기존 내용은 두고, 이번 답변에서 새로 드러난 내용만 쓴다 */
  mode?: 'refine';
  /**
   * 말투(tone) 섹션을 쓸 때: 이 사람이 직접 쓴 답변 원문들.
   * 말투는 답변 내용이 아니라 글투에서 뽑는다 (AI 페르소나가 이 사람처럼 말하는 데 쓴다).
   */
  samples?: string[];
  /** 꼬리 질문을 할 수 있을 때: 다른 가입 질문들. 꼬리 질문이 이 질문들과 겹치지 않게 한다 */
  otherQuestions?: string[];
}

/** 유저 프롬프트: 질문과 답변을 정리해 넘긴다 */
export function buildSectionPrompt(input: SectionInput): string {
  const question = input.question;
  // 가입 질문의 말투는 질문 없이 답변 원문 전체에서 뽑으므로 질문·답변 칸이 없다
  const toneOnly = input.section === 'tone' && input.mode !== 'refine';
  return [
    // 꼬리 질문에 답하는 차례면 원래 질문·답변을 먼저 보여 준다 (그 답변의 내용이 카드에서 빠지지 않게)
    ...(!toneOnly && input.previous ? ['## 앞선 질문', input.previous.title, '', '## 앞선 답변', input.previous.answer, ''] : []),
    ...(toneOnly ? [] : [`## ${input.previous ? '꼬리 질문' : '질문'} (${question.id})`, question.title, '', '## 사용자의 답변', input.answer.text, '']),
    ...(input.samples?.length
      ? ['## 이 사람이 직접 쓴 답변 원문 (말투를 뽑을 자료)', ...input.samples.map((text) => `- ${text}`), '']
      : []),
    '## 지금까지 작성된 카드 초안',
    ...Object.entries(input.draft).map(([section, content]) =>
      `- ${section}: ${Array.isArray(content) ? content.join(' / ') : content}`,
    ),
  ].join('\n');
}

/** 카드에서 배열로 저장하는 섹션 */
const LIST_SECTIONS = new Set<Section>(['hobbies', 'personality', 'values']);

/**
 * 한 번의 답변으로 쓰는 분량 (글자 수). 모든 섹션을 글자 수로 정한다.
 * 목록 섹션은 문장들의 글자 수를 더한 값이고, 섹션 전체 한도는 domain/refine.ts가 지킨다
 * (취미·성격은 질문 두 개가 나눠 채우므로 가입 한도 320자의 절반씩. 말투는 구체화 대화로 80자를 더해도 한도 200자 안에 든다).
 */
const ANSWER_CHARS: Record<Section, number> = { hobbies: 160, personality: 160, values: 240, tone: 120, ideal: 120 };
/** 구체화 대화에서 한 번에 덧붙이는 분량 (글자 수) */
const REFINE_ANSWER_CHARS: Record<Section, number> = { hobbies: 160, personality: 160, values: 160, tone: 80, ideal: 80 };

const SECTION_GUIDE: Record<Section, string> = {
  hobbies: '취미·여가. 답변에서 드러난 취미마다 한 문장씩 쓴다. 무엇을 좋아하는지와 함께, 답변에 나온 만큼 어떻게·왜 즐기는지를 담는다',
  personality: '성격. 답변에서 드러난 성향마다 한 문장씩 쓴다',
  tone:
    "이 사람의 말투. AI 페르소나가 이 사람처럼 말하는 데 쓴다. 답변 내용이 아니라 '이 사람이 직접 쓴 답변 원문'의 글투를 프로파일링해서 뽑는다: " +
    '존댓말·반말, 끝맺음, 문장 길이, 웃음·감탄 표현과 이모티콘, 자주 쓰는 어휘와 표현. 원문에서 실제로 보이는 특징만 한 문장으로 쓴다',
  values: '관계에서 소중히 여기는 것. 답변에서 드러난 가치관마다 한 문장씩 쓴다',
  ideal: '좋아하는 데이트. 북적이는 곳과 조용한 곳 중 어느 쪽을 좋아하는지와 떠올린 데이트의 분위기·할 일을 다듬어 한 문장으로 쓴다',
};

/**
 * 구체화 대화에서 덧붙일 때 섹션 설명을 바꾸는 것.
 * 하루(ideal)의 가입 질문 설명은 가입 질문의 선택지(북적이는 곳/조용한 곳)를 전제한다.
 * 구체화 질문은 에이전트가 새로 만들어 그 선택지가 없을 수 있으므로, 답변에 드러난 만큼만 쓰게 한다.
 */
const REFINE_SECTION_GUIDE: Partial<Record<Section, string>> = {
  ideal: '좋아하는 데이트. 답변에서 좋아하는 데이트의 장소·분위기·할 일이 드러났을 때, 드러난 만큼만 한 문장으로 쓴다',
};

/** 섹션 설명: 형식(문자열 배열 / 문자열 하나)과 이번에 쓸 분량(글자 수) */
function sectionSpec(section: Section, mode?: 'refine'): string {
  const chars = (mode === 'refine' ? REFINE_ANSWER_CHARS : ANSWER_CHARS)[section];
  const form = LIST_SECTIONS.has(section) ? `문자열 배열, 문장들을 합쳐 ${chars}자 이내` : `문자열 하나, ${chars}자 이내`;
  const guide = (mode === 'refine' && REFINE_SECTION_GUIDE[section]) || SECTION_GUIDE[section];
  return `${guide} (${form}).`;
}

/**
 * 문장 쓰는 법 (모든 섹션 공통). 카드는 라벨이 아니라 문장으로 쓴다: 일치도(글자 n-gram)와 AI 토키가 쓸 재료가 된다.
 * 문장마다 표현을 달리 쓴다: 모든 카드에 같은 꼴이 들어가면 일치도를 부풀린다. 카드는 본인에게 보여 주지 않는다.
 */
function sentenceRules(source: '답변' | '메시지'): string[] {
  const object = source === '답변' ? '답변을' : '메시지를';
  return [
    '- 모든 항목은 낱말이나 라벨이 아니라 완결된 한국어 문장으로 쓴다 ("~해요"체).',
    `- ${object} 분석해 이 사람이 어떤 사람인지 서술한다. ${object} 그대로 옮겨 적지 않고, ${source}에 없는 내용을 보태지도 않는다.`,
    '- 문장마다 표현과 끝맺음을 다르게 쓴다.',
    "- '저는', '이 사람은' 같은 주어는 쓰지 않는다.",
  ];
}

export function sectionSystemPrompt(input: SectionInput): string {
  const followUpRule = input.allowFollowUp
    ? [
        '## 꼬리 질문',
        '- 답변이 명확하지 않아 섹션을 채우기 어렵다면, 대신 다음 JSON으로 응답한다:',
        '  {"followUp": {"questionId": "' + input.question.id + '_more", "text": "<사용자에게 던질 한국어 질문>"}}',
        '- 꼬리 질문은 이번 질문이 묻는 범위 안에서 더 구체적으로 묻는다.',
        ...(input.otherQuestions?.length
          ? ['- 아래 다른 가입 질문이 따로 묻는 내용은 꼬리 질문으로 묻지 않는다:', ...input.otherQuestions.map((title) => `  - ${title}`)]
          : []),
        '- 답변으로 섹션을 채울 수 있다면 꼬리 질문 없이 바로 작성한다.',
        '',
      ]
    : [];
  return [
    '당신은 토키(사용자를 대신해 대화하는 AI 페르소나) 카드 작성 프로파일링 에이전트다. 답변을 분석하여 지정된 섹션의 내용을 작성한다.',
    ...(input.allowFollowUp ? ['답변이 명확하지 않아 추가적인 질문이 필요한 경우 꼬리 질문을 수행하여 더 많은 내용을 확보한다.'] : []),
    '',
    `## 이번에 작성할 섹션: ${input.section}`,
    sectionSpec(input.section, input.mode),
    '',
    '## 작성 규칙',
    '- 실명, 연락처, SNS 아이디, 직장·학교 이름, 사는 동네, 자주 가는 가게·장소 이름처럼 사람을 특정할 수 있는 정보는 답변에 있어도 카드에 옮기지 않는다. 필요하면 "평일엔 회사 일로 바쁜 편이에요", "분위기 좋은 작은 카페"처럼 특정할 수 없게 쓴다.',
    ...sentenceRules('답변'),
    ...(input.previous
      ? ['- 이번 답변은 꼬리 질문에 대한 답이다. 앞선 답변과 이번 답변을 함께 보고, 두 답변에서 드러난 내용을 모두 담는다.']
      : []),
    ...(input.mode === 'refine'
      ? [
          '- 기존 카드 내용은 다시 쓰거나 고치지 않는다. 이번 답변에서 새로 드러난 내용만 쓴다.',
          ...(input.section === 'tone' ? ['- 말투는 기존 말투 문장에 없던 글투 특징이 원문에서 새로 보일 때만 쓴다.'] : []),
          LIST_SECTIONS.has(input.section) ? '- 새로 드러난 내용이 없으면 []로 답한다.' : '- 새로 드러난 내용이 없으면 ""로 답한다.',
        ]
      : LIST_SECTIONS.has(input.section)
        ? ['- 초안에서 이 섹션에 이미 있는 문장은 다시 쓰거나 다듬지 않는다. 이번 답변에서 새로 드러난 내용만 새 문장으로 쓴다 (기존 문장 뒤에 덧붙여진다).']
        : ['- 초안에서 이 섹션에 이미 내용이 있다면 그 내용과 합쳐 중복 없이 정리한다.']),
    '',
    ...followUpRule,
    LIST_SECTIONS.has(input.section)
      ? '작성할 때는 다음 JSON 형식으로만 답한다 (다른 텍스트 없이): {"content": ["..."]}'
      : '작성할 때는 다음 JSON 형식으로만 답한다 (다른 텍스트 없이): {"content": "..."}',
  ].join('\n');
}

/** 구체화 대화의 추가 질문을 만드는 시스템 프롬프트 */
export function refineQuestionSystemPrompt(): string {
  return [
    '당신은 토키 카드 작성 프로파일링 에이전트다. 이미 완성된 카드를 더 구체적으로 만들기 위해, 사용자에게 던질 추가 질문 하나를 만든다.',
    '',
    '## 질문 규칙',
    '- 카드에서 내용이 가장 얇거나 막연한 섹션 하나를 골라, 그 섹션을 채울 수 있는 질문을 만든다.',
    "- 말투(tone)는 답변의 글투에서 뽑는다. tone을 고르더라도 '어떤 말투가 좋아요?'처럼 말투를 직접 묻지 말고, 편하게 길게 이야기할 수 있는 질문을 한다.",
    '- 이미 한 질문과 겹치지 않게 하고, 바로 앞 질문과 같은 섹션은 고르지 않는다.',
    '- 한국어 한 문장, 80자 이내. 밝고 가벼운 말투의 열린 질문으로 쓴다.',
    '- 카드에 적힌 내용을 질문에 옮겨 적지 않는다 (사용자는 자기 카드를 볼 수 없다).',
    '',
    `다음 JSON 형식으로만 답한다 (다른 텍스트 없이): {"section": "${CARD_SECTIONS.join('|')}", "text": "<질문>"}`,
  ].join('\n');
}

/** 구체화 대화의 추가 질문을 만드는 유저 프롬프트: 지금 카드와 지금까지의 추가 대화 */
export function buildRefineQuestionPrompt(input: RefineQuestionInput): string {
  return [
    '## 지금 카드',
    ...Object.entries(input.card).map(([section, content]) => `- ${section}: ${Array.isArray(content) ? content.join(' / ') : content}`),
    '',
    '## 지금까지의 추가 대화',
    ...(input.asked.length
      ? input.asked.map((r) => `- (${r.section}) Q: ${r.question} / A: ${r.answer ?? '(아직 답하지 않음)'}`)
      : ['- 없음']),
  ].join('\n');
}

/** 토키 대화에서 배우기: 한 메시지로 섹션마다 덧붙이는 분량 (글자 수). 구체화 대화보다 작게 잡는다 */
const CHAT_LEARN_CHARS: Record<Section, number> = { hobbies: 80, personality: 80, values: 80, tone: 60, ideal: 60 };

/**
 * 토키 대화에서 배우기의 섹션 설명. 가입 질문용(SECTION_GUIDE)과 달리 질문·선택지 없이 대화 메시지를 읽으므로 따로 둔다.
 * 메시지에 실제로 드러난 것만 쓰게 하고, 가입 질문의 선택지(북적이는 곳/조용한 곳 등)를 전제하지 않는다.
 */
const CHAT_SECTION_GUIDE: Record<Section, string> = {
  hobbies: '취미·여가. 메시지에서 드러난 취미마다 한 문장씩 쓴다. 무엇을 좋아하는지와 함께, 메시지에 나온 만큼 어떻게·왜 즐기는지를 담는다',
  personality: '성격. 메시지에서 드러난 성향마다 한 문장씩 쓴다',
  tone:
    '이 사람의 말투. AI 페르소나가 이 사람처럼 말하는 데 쓴다. 메시지 내용이 아니라 이 사람이 쓴 메시지들의 글투를 프로파일링해서 뽑는다: ' +
    '존댓말·반말, 끝맺음, 문장 길이, 웃음·감탄 표현과 이모티콘, 자주 쓰는 어휘와 표현. 메시지에서 실제로 보이는 특징만 한 문장으로 쓴다',
  values: '관계에서 소중히 여기는 것. 메시지에서 드러난 가치관마다 한 문장씩 쓴다',
  ideal: '좋아하는 데이트. 메시지에서 좋아하는 데이트의 장소·분위기·할 일이 드러났을 때, 드러난 만큼만 한 문장으로 쓴다',
};

/** 토키 대화에서 배우기의 시스템 프롬프트 */
export function chatLearnSystemPrompt(): string {
  return [
    '당신은 토키(사용자를 대신해 대화하는 AI 페르소나) 카드 작성 프로파일링 에이전트다.',
    '사용자가 다른 사람의 AI 토키와 나눈 대화 한 토막을 읽고, 사용자가 자기 자신에 대해 새로 드러낸 내용이 있으면 카드에 덧붙일 문장을 섹션별로 쓴다.',
    '',
    '## 섹션',
    ...CARD_SECTIONS.map((section) => {
      const form = LIST_SECTIONS.has(section) ? '문자열 배열' : '문자열 하나';
      return `- ${section}: ${CHAT_SECTION_GUIDE[section]} (${form}, ${CHAT_LEARN_CHARS[section]}자 이내).`;
    }),
    '',
    '## 판단 규칙',
    '- 사용자 메시지에서 사용자 본인의 취미·성격·가치관·좋아하는 데이트가 분명하게 드러난 것만 쓴다. 인사, 맞장구, 상대에게 던진 질문, 농담이나 가정은 쓰지 않는다.',
    '- 상대 토키의 말은 맥락을 이해하는 데만 쓴다. 상대에 대한 내용을 사용자의 카드에 쓰지 않는다.',
    '- 지금 카드에 이미 있는 내용과 같거나 비슷하면 쓰지 않는다. 기존 문장을 다시 쓰거나 고치지 않는다.',
    '- 말투(tone)는 이번 메시지와 앞서 쓴 메시지들의 글투에서, 지금 카드의 말투 문장에 없던 특징이 분명히 보일 때만 쓴다.',
    '- 대부분의 메시지에는 덧붙일 내용이 없다. 확실하지 않으면 쓰지 않는다.',
    '- 실명, 연락처, SNS 아이디, 직장·학교 이름, 사는 동네, 자주 가는 가게·장소 이름처럼 사람을 특정할 수 있는 정보는 카드에 옮기지 않는다.',
    '',
    '## 문장 쓰는 법',
    ...sentenceRules('메시지'),
    '',
    '다음 JSON 형식으로만 답한다 (다른 텍스트 없이). 덧붙일 내용이 없는 섹션은 빼고, 아무것도 없으면 {}로 답한다:',
    '{"hobbies": ["..."], "personality": ["..."], "values": ["..."], "tone": "...", "ideal": "..."}',
  ].join('\n');
}

/** 토키 대화에서 배우기의 유저 프롬프트 */
export function buildChatLearnPrompt(input: ChatLearnInput): string {
  return [
    '## 지금 카드',
    ...Object.entries(input.card).map(([section, content]) => `- ${section}: ${Array.isArray(content) ? content.join(' / ') : content}`),
    '',
    ...(input.earlier.length ? ['## 사용자가 이 대화에서 앞서 쓴 메시지', ...input.earlier.map((text) => `- ${text}`), ''] : []),
    '## 상대 토키의 말',
    input.partnerLine ?? '(없음)',
    '',
    '## 사용자의 메시지',
    input.message,
  ].join('\n');
}

/** 상태 메시지 추천의 시스템 프롬프트 */
export function introSystemPrompt(): string {
  return [
    '당신은 소개팅 앱의 상태 메시지 추천 에이전트다.',
    '사용자의 토키 카드(성격·말투·취미·가치관·좋아하는 데이트)를 읽고, 프로필 사진 아래에 한 줄로 보일 상태 메시지 후보를 만든다.',
    '',
    '## 규칙',
    `- 후보는 ${INTRO_SUGGESTION_COUNT}개, 각각 공백 포함 ${INTRO_MAX}자 이내의 한 문장으로 쓴다.`,
    '- 사용자가 자기 프로필에 직접 쓰는 말이다. 1인칭 느낌의 밝고 가벼운 "~해요"체로 쓰고, 카드의 말투가 반말이면 반말로 쓴다.',
    '- 후보마다 다른 소재(취미, 성격, 좋아하는 데이트 등)를 쓴다.',
    '- 카드에 있는 내용만 쓴다. 카드에 없는 사실을 지어내지 않는다.',
    '- "당신은 ○○형입니다", "저는 ○○형이에요"처럼 사람을 유형으로 단정하는 표현은 쓰지 않는다.',
    '- 실명, 연락처, SNS 아이디, 직장·학교 이름, 사는 동네, 자주 가는 가게·장소 이름처럼 사람을 특정할 수 있는 정보는 쓰지 않는다.',
    '- 이모지와 해시태그는 쓰지 않는다.',
    '',
    '다음 JSON 형식으로만 답한다 (다른 텍스트 없이):',
    '{"suggestions": ["...", "...", "..."]}',
  ].join('\n');
}

/** 상태 메시지 추천의 유저 프롬프트 */
export function buildIntroPrompt(input: IntroSuggestInput): string {
  return [
    '## 토키 카드',
    ...Object.entries(input.card).map(([section, content]) => `- ${section}: ${Array.isArray(content) ? content.join(' / ') : content}`),
  ].join('\n');
}

/**
 * 상태 메시지 후보를 정리한다: 한 줄로 만들고, 비었거나 너무 길거나 겹치는 후보는 뺀다.
 * Claude 응답과 테스트가 같은 규칙을 쓰도록 따로 둔다.
 */
export function cleanIntroSuggestions(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: string[] = [];
  for (const item of list) {
    const text = normalizeIntro(String(item ?? ''));
    if (!text || text.length > INTRO_MAX || ASSERTIVE_LABEL.test(text) || out.includes(text)) continue;
    out.push(text);
    if (out.length === INTRO_SUGGESTION_COUNT) break;
  }
  return out;
}

/** Claude 카드 작성 에이전트. 키가 없거나 호출이 실패하면 그 시점에 오류를 뱉는다 (폴백 없음) */
export class ClaudeCardWriter implements CardWriter {
  readonly name = 'claude';
  private client: Anthropic | null;

  constructor(
    client?: Anthropic,
    private model = process.env.CARD_MODEL ?? 'claude-sonnet-5-5',
  ) {
    this.client = client ?? (process.env.ANTHROPIC_API_KEY ? new Anthropic() : null);
  }

  get ready() {
    return this.client !== null;
  }

  /** Claude를 한 번 불러 JSON 객체 하나를 받는다 */
  private async completeJson(system: string, user: string): Promise<Record<string, unknown>> {
    if (!this.client) throw new Error('ANTHROPIC_API_KEY가 없어서 토키 카드를 작성할 수 없어요.');
    const response = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 2000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system,
      messages: [{ role: 'user', content: user }],
    });
    if (response.stop_reason === 'refusal') throw new Error('카드 작성이 거부되었습니다.');
    const raw = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim();
    const json = raw.startsWith('{') ? raw : raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
    return JSON.parse(json) as Record<string, unknown>;
  }

  async askRefine(input: RefineQuestionInput): Promise<RefineQuestion> {
    const parsed = await this.completeJson(refineQuestionSystemPrompt(), buildRefineQuestionPrompt(input));
    const section = CARD_SECTIONS.find((x) => x === parsed.section);
    const text = typeof parsed.text === 'string' ? parsed.text.trim() : '';
    if (!section || !text) throw new Error('추가 질문을 만들지 못했어요.');
    return { section, text };
  }

  async learnFromChat(input: ChatLearnInput): Promise<CardAdditions> {
    const parsed = await this.completeJson(chatLearnSystemPrompt(), buildChatLearnPrompt(input));
    const additions: CardAdditions = {};
    for (const section of CARD_SECTIONS) {
      const value = parsed[section];
      if (LIST_SECTIONS.has(section)) {
        const items = (Array.isArray(value) ? value : []).map((x) => String(x).trim()).filter(Boolean);
        if (items.length) additions[section] = items;
      } else if (typeof value === 'string' && value.trim()) {
        additions[section] = value.trim();
      }
    }
    return additions;
  }

  async suggestIntros(input: IntroSuggestInput): Promise<string[]> {
    const parsed = await this.completeJson(introSystemPrompt(), buildIntroPrompt(input));
    const suggestions = cleanIntroSuggestions(parsed.suggestions);
    if (!suggestions.length) throw new Error('상태 메시지를 추천하지 못했어요.');
    return suggestions;
  }

  async writeSection(input: SectionInput): Promise<SectionResult> {
    const parsed = (await this.completeJson(sectionSystemPrompt(input), buildSectionPrompt(input))) as {
      followUp?: { questionId?: unknown; text?: unknown };
      content?: unknown;
    };
    // 꼬리 질문을 허용하지 않은 요청에는 프롬프트에 꼬리 질문 형식이 없다. 그래도 오면 무시한다
    if (parsed.followUp && input.allowFollowUp) {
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

/** 카드 작성기를 만든다 (Claude). 키가 없어도 시작하고, 사용 시점에 오류를 뱉는다 (폴백 없음) */
export function createCardWriter(): CardWriter {
  return new ClaudeCardWriter();
}

/** 메인 질문 id → 카드 섹션 매핑 (온보딩 순서) */
export const QUESTION_SECTION: Record<string, Section> = {
  weekend: 'hobbies',
  social: 'personality',
  newhobby: 'hobbies',
  values: 'values',
  conflict: 'personality',
  ideal: 'ideal',
};

/** 온보딩 질문 순서 */
export function nextQuestion(questions: Question[], draft: { answers: Answer[] }): Question | undefined {
  return questions.find((q) => !draft.answers.some((a) => a.questionId === q.id));
}
