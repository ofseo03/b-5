import type { MockProfile, ToneStyle } from '../types';
import { josa } from './josa';
import { isCounselingQuestion } from './safety';

/** 상대 AI 페르소나와의 모의 대화 최대 횟수 */
export const MAX_PERSONA_TURNS = 5;

const ENDINGS: Record<ToneStyle, { greet: string; ask: string; react: string }> = {
  warm: { greet: '반가워요 😊', ask: '당신은 어때요?', react: '그 얘기 들으니 왠지 마음이 따뜻해져요.' },
  calm: { greet: '안녕하세요.', ask: '그쪽은 어떤 편이에요?', react: '그렇군요. 공감돼요.' },
  playful: { greet: '오 안녕하세요~ 🙌', ask: '그쪽도 그래요? ㅎㅎ', react: '헉 완전 좋은데요? ㅋㅋ' },
  polite: { greet: '안녕하세요, 만나서 반갑습니다.', ask: '혹시 어떻게 생각하세요?', react: '좋은 말씀 감사해요.' },
};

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

/**
 * 대화를 시작하면 페르소나가 먼저 건네는 첫 인사.
 * 가볍게 오늘 하루나 요즘 이야기를 물어 대화를 이끈다.
 * 개인정보(연락처·사는 곳·직장 등)나 위치는 묻지 않는다.
 */
const GREETINGS: Record<ToneStyle, string[]> = {
  warm: ['오늘 하루는 어떻게 보냈어요?', '요즘 소소하게 즐거운 일 있었어요?'],
  calm: ['오늘은 어떤 하루였어요?', '요즘은 주로 어떻게 쉬는 편이에요?'],
  playful: ['오늘 뭐 하면서 지냈어요? ㅎㅎ', '요즘 제일 재밌는 거 뭐예요? ㅋㅋ'],
  polite: ['오늘 하루는 어떻게 보내셨어요?', '요즘 즐겁게 하고 계신 일이 있으세요?'],
};

export function personaGreeting(profile: MockProfile, variant = 0): string {
  const style = ENDINGS[profile.persona.toneStyle];
  const questions = GREETINGS[profile.persona.toneStyle];
  const question = questions[Math.abs(variant) % questions.length];
  return `${style.greet} 저는 ${profile.nickname} 님의 토키예요. ${question}`;
}

export interface PersonaReply {
  text: string;
  /** 평가·상담성 질문이어서 역할 안내를 띄워야 하는지 */
  roleNotice: boolean;
}

/**
 * 상대 AI 페르소나의 응답을 만든다 (Mock 엔진).
 * 실제 서비스에서는 LLM 호출로 교체하되, 같은 역할 제한 규칙을 지킨다.
 */
export function replyAsPersona(
  profile: MockProfile,
  userText: string,
  turn: number,
  /** 페르소나가 첫 인사를 이미 건넸는지 (그렇다면 다시 인사하지 않는다) */
  greeted = false,
): PersonaReply {
  const style = ENDINGS[profile.persona.toneStyle];

  if (isCounselingQuestion(userText)) {
    return {
      text: `저는 ${profile.nickname} 님을 소개하는 토키라서, 잘될 확률이나 관계에 대한 판단은 드릴 수 없어요. 대신 서로 좋아하는 것들 이야기해 볼까요? ${style.ask}`,
      roleNotice: true,
    };
  }

  const isGreeting = /(안녕|반가|처음|하이|hello|hi)/i.test(userText);
  const mentioned = Object.entries(TOPIC_TRIGGERS)
    .filter(([, re]) => re.test(userText))
    .map(([k]) => k);
  const shared = mentioned.find((k) => profile.persona.interests.includes(k));

  if (!greeted && (turn === 0 || (isGreeting && turn < 2))) {
    const first = profile.persona.interests[0];
    return {
      text: `${style.greet} 저는 ${profile.nickname} 님의 토키예요. ${profile.intro} ${first ? TOPIC_LINES[first] ?? '' : ''}`.trim(),
      roleNotice: false,
    };
  }

  // 첫 인사에 답한 경우: 이어서 자기소개와 관심사 질문으로 대화를 넓힌다
  if (greeted && turn === 0 && !shared) {
    const first = profile.persona.interests[0];
    return {
      text: `${style.react} 저는 ${profile.intro} ${first ? TOPIC_LINES[first] ?? '' : ''}`.trim(),
      roleNotice: false,
    };
  }

  if (shared) {
    return { text: `${style.react} 저도 ${shared} 좋아해요! ${TOPIC_LINES[shared]}`, roleNotice: false };
  }

  if (mentioned.length > 0) {
    const mine = profile.persona.interests.find((k) => !mentioned.includes(k));
    return {
      text: `${josa(mentioned[0], '은', '는')} 제가 잘 몰랐던 분야예요. 어떤 점이 좋아요? 저는 ${mine ?? '이것저것'} 쪽을 좋아하는 편이에요.`,
      roleNotice: false,
    };
  }

  if (/[?？]|(뭐|어떤|어때|왜|언제)/.test(userText)) {
    const value = profile.persona.values[turn % Math.max(1, profile.persona.values.length)];
    return {
      text: `음, 저는 관계에서 ${josa(value ?? '편안함', '을', '를')} 중요하게 생각하는 편이에요. ${style.ask}`,
      roleNotice: false,
    };
  }

  const fallbacks = [
    `${style.react} 조금 더 이야기해 줄래요?`,
    `그렇구나! 저는 ${profile.persona.hobbies[0] ?? '쉬는 것'} 하면서 시간 보내는 걸 좋아해요. ${style.ask}`,
    `${style.react} 이야기하다 보니 더 궁금해지네요.`,
  ];
  return { text: fallbacks[turn % fallbacks.length], roleNotice: false };
}

/** 실제 대화 단계에서 상대 응답 시뮬레이션 (데모 전용) */
export function simulatePartnerReply(profile: MockProfile, userText: string, count: number): string {
  if (count === 0) {
    return `안녕하세요, ${josa(profile.nickname, '이에요', '예요')}! 제 토키랑 나눈 이야기 저도 방금 봤어요. 실제로도 반가워요 🙂`;
  }
  if (isCounselingQuestion(userText)) {
    return '하하, 그건 저도 모르겠어요. 천천히 이야기 나눠 보면서 알아가요!';
  }
  const lines = [
    '오 그렇군요! 저도 비슷한 생각을 한 적 있어요.',
    '토키가 한 말이랑 제 실제 생각은 조금 다를 수도 있어요 ㅎㅎ 직접 이야기하니까 더 좋네요.',
    '그 얘기 더 듣고 싶어요. 요즘 제일 즐거운 일은 뭐예요?',
    '좋아요, 우리 천천히 알아가 봐요.',
  ];
  return lines[(count - 1) % lines.length];
}
