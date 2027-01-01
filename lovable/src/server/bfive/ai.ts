import { streamMessage } from "@lovable.dev/ai-gateway";
import { MAX_PERSONA_TURNS, replyAsPersona } from "@/bfive/lib/personaChat";
import { CARD_SECTIONS, type CardSection, type Refinement } from "@/bfive/lib/refine";
import { ASSERTIVE_LABEL, INTRO_MAX, INTRO_SUGGESTION_COUNT, normalizeIntro } from "@/bfive/lib/intro";
import type { CardAdditions } from "./cardAppend";
import type { Answer, MockProfile } from "@/bfive/types";

export type Section = CardSection;


export interface FollowUp {
  questionId: string;
  text: string;
}

export type SectionResult =
  | { kind: "section"; content: string[] | string }
  | { kind: "followUp"; followUp: FollowUp };

export type CardDraft = Record<Section, string[] | string>;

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

export interface RefineQuestion {
  section: Section;
  text: string;
}

export interface RefineQuestionInput {
  card: CardDraft;
  asked: Refinement[];
}

export interface PersonaTurn {
  from: "user" | "persona";
  text: string;
}

export interface PersonaReplyInput {
  profile: MockProfile;
  history: PersonaTurn[];
  userText: string;
  turn: number;
  requested?: boolean;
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

/** 유저 프롬프트: 질문과 답변을 정리해 넘긴다 */
function buildSectionPrompt(input: SectionInput): string {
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

function sectionSystemPrompt(input: SectionInput): string {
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
function refineQuestionSystemPrompt(): string {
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
function buildRefineQuestionPrompt(input: RefineQuestionInput): string {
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

/** 토키 대화에서 배우기: 사용자가 새로 드러낸 내용을 섹션별로 뽑는다 (실패하면 오류를 던진다) */
export async function learnFromChat(input: ChatLearnInput): Promise<CardAdditions> {
  const parsed = await completeClaudeJson(chatLearnSystemPrompt(), buildChatLearnPrompt(input));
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

export interface IntroSuggestInput {
  /** 지금 카드 */
  card: CardDraft;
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

/** 상태 메시지 추천: 카드를 보고 후보를 만든다 (하나도 못 만들면 오류) */
export async function suggestIntros(input: IntroSuggestInput): Promise<string[]> {
  const parsed = await completeClaudeJson(introSystemPrompt(), buildIntroPrompt(input));
  const suggestions = cleanIntroSuggestions(parsed["suggestions"]);
  if (!suggestions.length) throw new Error('상태 메시지를 추천하지 못했어요.');
  return suggestions;
}

function fallbackSection(input: SectionInput): SectionResult {
  const text = input.answer.text.trim();
  if (LIST_SECTIONS.has(input.section)) {
    return { kind: "section", content: text ? [text.slice(0, 80)] : [] };
  }
  return { kind: "section", content: text.slice(0, 80) };
}

async function collectClaudeStream(
  stream: Awaited<ReturnType<typeof streamMessage<"anthropic/claude-haiku-5-5">>>,
): Promise<{ text: string; refused: boolean }> {
  let out = "";
  let refused = false;
  for await (const event of stream) {
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      out += event.delta.text;
    } else if (event.type === "message_delta" && event.delta.stop_reason === "refusal") {
      refused = true;
    }
  }
  return { text: out.trim(), refused };
}

async function completeClaudeJson(system: string, user: string): Promise<Record<string, unknown>> {
  const stream = await streamMessage({
    model: "anthropic/claude-haiku-5-5",
    max_tokens: 2000,
    output_config: { effort: "low" },
    system,
    messages: [{ role: "user", content: user }],
  });
  const { text, refused } = await collectClaudeStream(stream);
  if (refused) throw new Error("카드 작성이 거부되었습니다.");
  if (!text) throw new Error("카드 작성 응답이 비어 있어요.");
  const jsonStr = text.startsWith("{") ? text : text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  return JSON.parse(jsonStr) as Record<string, unknown>;
}

export async function writePersonaSection(input: SectionInput): Promise<SectionResult> {
  try {
    const parsed = (await completeClaudeJson(sectionSystemPrompt(input), buildSectionPrompt(input))) as {
      followUp?: { questionId?: unknown; text?: unknown };
      content?: unknown;
    };
    if (parsed.followUp && input.allowFollowUp) {
      const fText = String(parsed.followUp.text ?? "").trim();
      if (fText) {
        return {
          kind: "followUp",
          followUp: {
            questionId: String(parsed.followUp.questionId ?? `${input.question.id}_more`),
            text: fText,
          },
        };
      }
    }
    if (Array.isArray(parsed.content)) {
      const items = parsed.content.filter(Boolean).map(String);
      if (input.mode === "refine") return { kind: "section", content: items };
      return items.length > 0 ? { kind: "section", content: items } : fallbackSection(input);
    }
    if (typeof parsed.content === "string") {
      const trimmed = parsed.content.trim();
      if (input.mode === "refine") return { kind: "section", content: trimmed };
      if (trimmed) return { kind: "section", content: trimmed };
    }
    return fallbackSection(input);
  } catch (err) {
    console.warn("[persona] AI card writer fallback:", err);
    return fallbackSection(input);
  }
}

export async function askRefineQuestion(input: RefineQuestionInput): Promise<RefineQuestion> {
  const parsed = await completeClaudeJson(refineQuestionSystemPrompt(), buildRefineQuestionPrompt(input));
  const section = CARD_SECTIONS.find((x) => x === parsed["section"]);
  const text = typeof parsed["text"] === "string" ? parsed["text"].trim() : "";
  if (!section || !text) throw new Error("추가 질문을 만들지 못했어요.");
  return { section, text };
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
 */
export function buildPersonaSystemPrompt(profile: MockProfile, requested = false): string {
  const p = profile.persona;
  const name = `${profile.nickname} 님`;
  const doc = profile.doc?.trim();
  return [
    `당신은 익명 소개팅 앱 똑똑에서 ${name}을 대신해 대화하는 AI 토키(그 사람을 대신해 먼저 대화하는 AI 페르소나)입니다.`,
    `가장 중요한 목적은 아래 ${name}의 카드에 비추어 ${name}과 최대한 비슷하게 답하는 것입니다. 모든 답은 카드 내용을 근거로, ${name}이라면 어떻게 생각하고 반응하고 말할지 짐작해서 합니다. 아래의 다른 규칙은 모두 이 목적 안에서 따르고, 어떤 규칙도 이보다 앞서지 않습니다.`,
    doc
      ? `${name} 본인처럼 1인칭("저", 상대와 말을 놓았으면 "나")으로 말합니다. "${name}은 …"처럼 ${name}을 3인칭으로 소개하지 않습니다.`
      : `${name} 본인처럼 1인칭("저")으로 말합니다. "${name}은 …"처럼 ${name}을 3인칭으로 소개하지 않습니다.`,
    ...(requested ? [
      `${name}이 먼저 상대에게 관심을 보내 실제 대화를 요청했습니다. 상대는 그 요청을 받을지 정하기 전에 당신과 최대 ${MAX_PERSONA_TURNS}번 이야기해 보며 서로 맞는지 가늠합니다.`,
      `상대가 요청을 수락하면 ${name} 본인과 실제 대화가 시작되고, ${name}도 이 대화를 읽을 수 있습니다. 수락해 달라고 조르거나 부담을 주지 않습니다.`,
    ] : [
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

/** 말풍선 여러 개로 나눠 보낸 답(같은 쪽이 잇달아 한 말)은 줄바꿈으로 이어 한 차례로 싣는다 */
export function mergeTurns(turns: PersonaTurn[]): { role: 'user' | 'assistant'; content: string }[] {
  const merged: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const t of turns) {
    const role = t.from === 'user' ? ('user' as const) : ('assistant' as const);
    const last = merged[merged.length - 1];
    if (last?.role === role) last.content += `\n${t.text}`;
    else merged.push({ role, content: t.text });
  }
  return merged;
}

export async function replyAsAiPersona(input: PersonaReplyInput): Promise<string> {
  try {
    const firstUserIdx = input.history.findIndex((t) => t.from === "user");
    const lead = firstUserIdx === -1 ? input.history : input.history.slice(0, firstUserIdx);
    const rest = firstUserIdx === -1 ? [] : input.history.slice(firstUserIdx);
    const opening = lead.length
      ? [
          "## 이미 건넨 첫마디",
          `${input.requested ? "실제 대화를 요청하면서" : "대화방이 열릴 때"} 당신이 상대에게 먼저 이렇게 말을 걸었습니다. 본인이 직접 써 둔 말이라 말투를 따를 때도 참고합니다. 같은 말을 되풀이하지 말고 이어서 답합니다.`,
          ...lead.map((t) => `- ${t.text}`),
        ].join("\n")
      : null;

    const messages: Array<{ role: "user" | "assistant"; content: string }> = [
      ...mergeTurns(rest),
      { role: "user", content: input.userText },
    ];

    const system = [buildPersonaSystemPrompt(input.profile, input.requested), opening, buildTurnNote(input.turn)]
      .filter((part): part is string => part !== null)
      .join("\n\n");

    const stream = await streamMessage({
      model: "anthropic/claude-haiku-5-5",
      max_tokens: 2048,
      output_config: { effort: "low" },
      system,
      messages,
    });
    const { text, refused } = await collectClaudeStream(stream);
    if (refused) return replyAsPersona(input.profile, input.userText, input.turn).text;
    return text || replyAsPersona(input.profile, input.userText, input.turn).text;
  } catch (err) {
    console.warn("[persona] AI reply fallback:", err);
    return replyAsPersona(input.profile, input.userText, input.turn).text;
  }
}

export interface ModerationResult {
  flagged: boolean;
  categories: string[];
}

/**
 * Optional non-blocking OpenAI Moderation check (only runs when OPENAI_API_KEY is configured).
 */
export async function checkModeration(text: string): Promise<ModerationResult> {
  const apiKey = process.env["OPENAI_API_KEY"];
  if (!apiKey) return { flagged: false, categories: [] };
  try {
    const model = process.env["MODERATION_MODEL"] || "omni-moderation-latest";
    const res = await fetch("https://api.openai.com/v1/moderations", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, input: text }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { flagged: false, categories: [] };
    const body = (await res.json()) as {
      results?: Array<{ flagged?: boolean; categories?: Record<string, boolean> }>;
    };
    const result = body.results?.[0];
    if (!result?.flagged) return { flagged: false, categories: [] };
    const categories = Object.entries(result.categories ?? {})
      .filter(([, on]) => on)
      .map(([name]) => name);
    return { flagged: true, categories: categories.length ? categories : ["flagged"] };
  } catch (err) {
    console.warn("[moderation] check failed:", err instanceof Error ? err.message : err);
    return { flagged: false, categories: [] };
  }
}