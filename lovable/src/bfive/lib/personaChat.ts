import type { MockProfile } from '../types';
import { isSentence, josa } from './josa';

/** 상대 AI 토키와의 모의 대화 최대 횟수 */
export const MAX_PERSONA_TURNS = 8;
/** 상대 AI 토키에게 보내는 메시지 한 개의 최대 글자 수 (실제 대화는 따로 300자) */
export const PERSONA_MESSAGE_MAX = 100;

/** 토키가 한 번에 나눠 보내는 말풍선 수 한도 */
export const MAX_REPLY_BUBBLES = 3;

/**
 * 토키의 답을 줄바꿈 기준으로 말풍선 여러 개로 나눈다 (짧은 말을 여러 번 나눠 보내는 사람을 흉내 낼 때).
 * 한도를 넘는 줄은 마지막 말풍선에 이어 붙인다. 나눌 게 없으면 원문 그대로 한 개.
 */
export function splitBubbles(text: string, max = MAX_REPLY_BUBBLES): string[] {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  if (lines.length <= 1) return [text.trim()];
  if (lines.length <= max) return lines;
  return [...lines.slice(0, max - 1), lines.slice(max - 1).join(' ')];
}

const ENDINGS = { greet: '안녕하세요, 만나서 반가워요.', ask: '당신은 어때요?', react: '그렇군요, 공감돼요.' };

const TOPIC_LINES: Record<string, string> = {
  영화: '저는 요즘 잔잔한 영화를 자주 봐요. 최근에 본 것 중 기억에 남는 게 있어요?',
  카페: '조용한 카페에서 시간 보내는 걸 좋아해요. 자주 가는 분위기의 카페가 있어요?',
  운동: '가볍게 걷거나 몸 움직이는 걸 좋아해요. 요즘 즐기는 운동 있어요?',
  전시: '전시 보러 가는 걸 좋아해요. 최근에 인상 깊었던 작품이 있어요?',
  게임: '게임 이야기 나오면 신나요! 요즘 하는 게임 있어요?',
  요리: '만들어 먹는 걸 좋아해요. 자신 있는 메뉴가 있어요?',
  독서: '책 읽는 시간을 좋아해요. 요즘 읽는 책 있어요?',
  여행: '여행 계획 세우는 것만으로도 설레요. 가 보고 싶은 곳 있어요?',
  음악: '음악 들으면서 쉬는 걸 좋아해요. 요즘 자주 듣는 노래 있어요?',
};

const TOPIC_TRIGGERS: Record<string, RegExp> = {
  영화: /(영화|드라마|넷플)/,
  카페: /(카페|커피|디저트)/,
  운동: /(운동|산책|러닝|헬스|등산|요가)/,
  전시: /(전시|미술|공연|뮤지컬)/,
  게임: /게임/,
  요리: /(요리|베이킹|맛집|음식)/,
  독서: /(책|독서|소설)/,
  여행: /(여행|바다|캠핑)/,
  음악: /(음악|노래|플리)/,
};

export interface PersonaReply {
  text: string;
}

/**
 * 상대 AI 토키의 응답을 만든다 (Mock 엔진, PR6 백엔드 domain/personaChat.ts와 동일 로직).
 * 실제 서비스에서는 LLM 호출로 교체하되, 같은 역할 제한 규칙을 지킨다.
 */
export function replyAsPersona(profile: MockProfile, userText: string, turn: number): PersonaReply {
  const style = ENDINGS;

  const isGreeting = /(안녕|반가|처음|하이|hello|hi)/i.test(userText);
  const mentioned = Object.entries(TOPIC_TRIGGERS)
    .filter(([, re]) => re.test(userText))
    .map(([k]) => k);
  const shared = mentioned.find((k) => profile.persona.hobbies.some((h) => h.includes(k)));

  // 첫마디는 토키 주인이 써 둔 말로 이미 건넸다. 상대가 인사로 답하면 소개를 덧붙인다
  if (isGreeting && turn < 2) {
    const first = Object.keys(TOPIC_LINES).find((k) => profile.persona.hobbies.some((h) => h.includes(k)));
    return { text: `${style.greet} 저는 ${profile.nickname} 님의 AI 토키예요. ${profile.intro} ${first ? TOPIC_LINES[first] ?? '' : ''}`.trim() };
  }

  if (shared) {
    return { text: `${style.react} 저도 ${shared} 좋아해요! ${TOPIC_LINES[shared]}` };
  }

  if (mentioned.length > 0) {
    const mine = Object.keys(TOPIC_LINES).find((k) => !mentioned.includes(k) && profile.persona.hobbies.some((h) => h.includes(k)));
    return { text: `${josa(mentioned[0]!, '은', '는')} 제가 잘 몰랐던 분야예요. 어떤 점이 좋아요? 저는 ${mine ?? '이것저것'} 쪽을 좋아하는 편이에요.` };
  }

  if (/[?？]|(뭐|어떤|어때|왜|언제)/.test(userText)) {
    const value = profile.persona.values[turn % Math.max(1, profile.persona.values.length)];
    // 카드 항목이 문장이면 그대로 말하고, 예전 라벨이면 문장으로 만든다
    if (value && isSentence(value)) return { text: `음, ${value} ${style.ask}` };
    return { text: `음, 저는 관계에서 ${josa(value ?? '편안함', '을', '를')} 중요하게 생각하는 편이에요. ${style.ask}` };
  }

  const hobby = profile.persona.hobbies[0];
  const fallbacks = [
    `${style.react} 조금 더 이야기해 줄래요?`,
    hobby && isSentence(hobby)
      ? `그렇구나! ${hobby} ${style.ask}`
      : `그렇구나! 저는 ${hobby ?? '쉬는 것'} 하면서 시간 보내는 걸 좋아해요. ${style.ask}`,
    `${style.react} 이야기하다 보니 더 궁금해지네요.`,
  ];
  return { text: fallbacks[turn % fallbacks.length] ?? fallbacks[0]! };
}

/**
 * 실제 대화 단계에서 상대 응답 시뮬레이션 (데모 전용)
 * direct: 토키와 한 번도 대화하지 않고 프로필만 보고 바로 실제 대화를 요청한 방 (설문 실험 A 매칭). 토키 이야기를 꺼내지 않는다.
 */
export function simulatePartnerReply(profile: MockProfile, _userText: string, count: number, direct = false): string {
  if (count === 0) {
    return direct
      ? `안녕하세요, ${josa(profile.nickname, '이에요', '예요')}! 프로필 보고 먼저 말 걸어 주셔서 반가워요.`
      : `안녕하세요, ${josa(profile.nickname, '이에요', '예요')}! 제 AI 토키랑 나눈 이야기 저도 방금 봤어요. 실제로도 반가워요 🙂`;
  }
  const lines = [
    '오 그렇군요! 저도 비슷한 생각을 한 적 있어요.',
    direct
      ? '프로필로만 봤을 때보다 직접 이야기하니까 더 좋네요.'
      : '토키가 한 말이랑 제 실제 생각은 조금 다를 수도 있어요 ㅎㅎ 직접 이야기하니까 더 좋네요.',
    '그 얘기 더 듣고 싶어요. 요즘 제일 즐거운 일은 뭐예요?',
    '좋아요, 우리 천천히 알아가 봐요.',
  ];
  return lines[(count - 1) % lines.length] ?? lines[0]!;
}
