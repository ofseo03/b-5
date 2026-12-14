import { describe, expect, it } from 'vitest';
import { MOCK_PROFILES } from '../../data/mockProfiles';
import { QUESTIONS } from '../../data/questions';
import type { Answer } from '../../types';
import {
  addMessages,
  canTalkToPersona,
  createRoom,
  isMyToki,
  makeMessage,
  requestRealChat,
  startRealChat,
  tokiSideOf,
  tokiThreadOf,
  visibleMessages,
} from '../chatRoom';
import { isSentence } from '../josa';
import { buildIdf, keywordMatch, rankProfiles } from '../matching';
import { buildPersona } from '../persona';
import { MAX_PERSONA_TURNS, replyAsPersona } from '../personaChat';
import { deferProfile, orderWithDeferred } from '../queue';
import { DEMO_REFINE_QUESTIONS, MAX_REFINE_TURNS, REFINE_LIMITS, appendToCard } from '../refine';
import { SAFETY_TIPS, hasAssertiveLabel } from '../safety';

const sampleAnswers: Answer[] = [
  { questionId: 'weekend', text: '주말엔 카페에서 책을 읽고, 가끔 전시를 보러 가요' },
  { questionId: 'weekend_more', text: '요즘은 소설을 많이 읽어요' },
  { questionId: 'social', text: '천천히 친해지는 편이에요' },
  { questionId: 'newhobby', text: '도자기 공방에 가 보고 싶어요. 손으로 뭘 만드는 게 재밌어 보여서요' },
  { questionId: 'values', text: '배려와 대화, 취향 공유를 소중하게 생각해요' },
  { questionId: 'conflict', text: '생각을 정리한 뒤 이야기하는 편이에요' },
  { questionId: 'ideal', text: '전시 보고 카페에서 천천히 이야기 나누기' },
];

describe('가입 질문', () => {
  it('질문은 자유 서술 자연어만 받는다 — 선택지 필드가 없다', () => {
    expect(QUESTIONS.length).toBe(6);
    for (const q of QUESTIONS) {
      expect('choices' in q && (q as { choices?: unknown }).choices).toBeFalsy();
      expect(q.title).toBeTruthy();
    }
  });

  it('토키에 필요 없는 개인정보 질문(이름·나이·연락처·위치 등)이 없다', () => {
    const all = QUESTIONS.map((q) => `${q.title} ${q.helper ?? ''} ${q.textPlaceholder ?? ''}`).join(' ');
    expect(all).not.toMatch(/(이름이|실명을|나이|생년|전화|연락처를|이메일|주소를|사는 곳|거주|직장명|학교명|위치)/);
  });
});

describe('토키 카드', () => {
  const persona = buildPersona(sampleAnswers);

  it('5섹션(취미·성격·말투·가치관·이상형) 고정 형식을 갖춘다', () => {
    expect(persona.personality.length).toBeGreaterThan(0);
    expect(persona.tone).toBeTruthy();
    expect(persona.hobbies).toEqual(expect.arrayContaining(['카페 탐방', '독서', '전시·공연']));
    expect(persona.values).toEqual(expect.arrayContaining(['배려', '대화', '취향 공유']));
    expect(persona.ideal).toBe('전시 보고 카페에서 천천히 이야기 나누기');
  });

  it('단정적 표현 없이 완화 표현만 쓴다', () => {
    const text = [...persona.personality, persona.tone].join(' ');
    expect(hasAssertiveLabel(text)).toBe(false);
    expect(text).toMatch(/(경향이 보여요|것 같아요|모습이 보여요|편으로 보여요)/);
  });

  it('목업 프로필 문구도 단정적 표현을 쓰지 않는다', () => {
    for (const p of MOCK_PROFILES) {
      expect(hasAssertiveLabel([...p.persona.personality, p.persona.tone].join(' '))).toBe(false);
    }
  });

  it('단정 문구 감지기가 동작한다', () => {
    expect(hasAssertiveLabel('당신은 외향형입니다')).toBe(true);
    expect(hasAssertiveLabel('답변에서 이런 경향이 보여요')).toBe(false);
  });
});

describe('카드 일치도 (글자 n-gram TF-IDF)', () => {
  const me = buildPersona(sampleAnswers);

  it('0~100 범위의 점수만 돌려준다 (카드 문장을 꺼내 보여 주지 않는다)', () => {
    // 이영희(여성 가상 프로필은 모두 홍계월 카드를 쓴다)와 이상형 문장이 겹치는 카드
    const other = MOCK_PROFILES[2].persona;
    const m = keywordMatch({ ...me, ideal: other.ideal }, other);
    expect(m.score).toBeGreaterThan(0);
    expect(m.score).toBeLessThanOrEqual(100);
    expect(Object.keys(m)).toEqual(['score']);
  });

  it('문장으로 쓴 카드끼리도 겹치는 말이 많을수록 점수가 높다', () => {
    const card = (hobby: string) => ({
      hobbies: [hobby],
      personality: ['처음에는 조용하지만 친해지면 말이 많아져요.'],
      tone: '편안한 말투를 좋아해요.',
      values: ['솔직하게 말해 주는 걸 중요하게 생각해요.'],
      ideal: '같이 걷다가 맛있는 걸 먹는 하루',
    });
    const mine = card('조용한 카페에서 책 읽는 시간을 즐겨요.');
    const near = card('카페에서 책을 읽으며 쉬는 걸 좋아해요.');
    const far = card('주말마다 한강에서 러닝을 해요.');
    const idf = buildIdf([mine, near, far, ...MOCK_PROFILES.map((p) => p.persona)]);
    expect(keywordMatch(mine, near, idf).score).toBeGreaterThan(keywordMatch(mine, far, idf).score);
  });

  it('일치도 높은 순으로 정렬하고 넘긴 프로필은 제외한다', () => {
    const ranked = rankProfiles(me, MOCK_PROFILES, ['mock-younghee']);
    expect(ranked.find((r) => r.profileId === 'mock-younghee')).toBeUndefined();
    for (let i = 1; i < ranked.length; i++) {
      expect(ranked[i - 1].score).toBeGreaterThanOrEqual(ranked[i].score);
    }
  });
});

describe('AI 토키 답변', () => {
  // 평가·상담성 질문을 정규식으로 걸러 안내를 끼워 넣지 않는다 (위험·욕설 표현만 서버에서 따로 표시)
  it.each(['이 사람과 잘될 확률은 어느 정도야?', '연애 상담 좀 해줘', '주말에 뭐 해요?', '안녕하세요!'])(
    '어떤 말에도 답변 글만 돌려준다: %s',
    (q) => {
      const reply = replyAsPersona(MOCK_PROFILES[0], q, 2);
      expect(Object.keys(reply)).toEqual(['text']);
      expect(reply.text.length).toBeGreaterThan(0);
    },
  );
});

describe('채팅방: 모의 대화 · 같은 방 전환 · 공개 규칙', () => {
  it('토키 모의 대화는 최대 8회', () => {
    expect(MAX_PERSONA_TURNS).toBe(8);
    let room = createRoom('mock-hong');
    expect(canTalkToPersona(room)).toBe(true);
    room = { ...room, personaTurns: 8 };
    expect(canTalkToPersona(room)).toBe(false);
  });

  it('실제 대화를 요청하기 전까지 상대는 아무것도 볼 수 없다', () => {
    let room = createRoom('mock-hong');
    room = addMessages(room, makeMessage('me', '안녕하세요', 'persona'), makeMessage('persona', '반가워요', 'persona'));
    expect(visibleMessages(room, 'me')).toHaveLength(2);
    expect(visibleMessages(room, 'partner')).toHaveLength(0);
  });

  it('실제 대화를 요청하면, 상대가 수락하기 전에도 토키 대화를 볼 수 있다 (나만 보는 안내는 빼고)', () => {
    let room = createRoom('mock-hong');
    room = addMessages(
      room,
      makeMessage('system', '나만 보는 안내', 'persona', { kind: 'notice', ownerOnly: true }),
      makeMessage('persona', '안녕하세요! 반가워요', 'persona'),
      makeMessage('me', '주말엔 뭐 하세요?', 'persona'),
    );
    const requested = requestRealChat(room);
    expect(requested.id).toBe(room.id);
    expect(requested.mode).toBe('persona');
    expect(requested.realRequestedAt).toBeTruthy();
    expect(visibleMessages(requested, 'partner').map((m) => m.text)).toEqual(['안녕하세요! 반가워요', '주말엔 뭐 하세요?']);
  });

  it('실제 대화로 전환해도 같은 방이며, 이후 양쪽 모두 토키 대화를 볼 수 있다', () => {
    let room = createRoom('mock-hong');
    room = addMessages(
      room,
      makeMessage('system', '나만 보는 안내', 'persona', { kind: 'notice', ownerOnly: true }),
      makeMessage('me', '주말엔 뭐 하세요?', 'persona'),
      makeMessage('persona', '산책을 자주 해요', 'persona'),
    );
    const switched = startRealChat(room);
    expect(switched.id).toBe(room.id);
    expect(switched.mode).toBe('real');
    expect(switched.messages.slice(0, room.messages.length)).toEqual(room.messages);

    const partnerSees = visibleMessages(switched, 'partner');
    expect(partnerSees.some((m) => m.text === '주말엔 뭐 하세요?')).toBe(true);
    expect(partnerSees.some((m) => m.text === '산책을 자주 해요')).toBe(true);
    // 본인에게만 띄운 안내는 계속 비공개
    expect(partnerSees.some((m) => m.ownerOnly)).toBe(false);
    expect(switched.messages.at(-1)?.kind).toBe('transition');
  });

  it('요청을 받은 사람이 요청한 사람의 토키와 나눈 대화는 수락하기 전까지 본인만 본다', () => {
    // 내가 요청을 받은 방 (role: partner): 상대가 내 토키와 나눈 대화 + 내가 상대의 토키와 나눈 대화
    const room = {
      ...addMessages(
        createRoom('mock-hong'),
        makeMessage('persona', '안녕하세요! 반가워요', 'persona', { personaOf: 'me' }),
        makeMessage('partner', '주말엔 뭐 하세요?', 'persona'),
        makeMessage('persona', '산책을 자주 해요', 'persona', { personaOf: 'me' }),
        makeMessage('system', '나만 보는 안내', 'persona', { kind: 'notice', ownerOnly: true }),
        makeMessage('persona', '저는 영화를 좋아해요', 'persona', { personaOf: 'partner' }),
        makeMessage('me', '어떤 영화요?', 'persona'),
      ),
      role: 'partner' as const,
      realRequestedAt: Date.now(),
    };
    expect(room.messages.map((m) => tokiThreadOf(m, 'partner'))).toEqual(['initiator', 'initiator', 'initiator', null, 'partner', 'partner']);
    expect(room.messages.map((m) => tokiSideOf(m, 'partner'))).toEqual(['theirs', 'theirs', 'theirs', null, 'mine', 'mine']);
    // 나는 전부 본다. 요청한 상대는 자기가 내 토키와 나눈 대화만 본다
    expect(visibleMessages(room, 'me')).toHaveLength(6);
    expect(visibleMessages(room, 'partner').map((m) => m.text)).toEqual(['안녕하세요! 반가워요', '주말엔 뭐 하세요?', '산책을 자주 해요']);
    // 수락해 실제 대화가 시작되면 상대도 본다 (나에게만 띄운 안내는 빼고)
    const texts = visibleMessages(startRealChat(room), 'partner').map((m) => m.text);
    expect(texts).toContain('어떤 영화요?');
    expect(texts).toContain('저는 영화를 좋아해요');
    expect(texts).not.toContain('나만 보는 안내');
  });

  it('내가 말을 건 방에서는, 상대가 내 토키와 나눈 대화를 상대가 수락하기 전까지 볼 수 없다', () => {
    const room = requestRealChat(
      addMessages(
        createRoom('mock-hong'),
        makeMessage('persona', '안녕하세요! 반가워요', 'persona', { personaOf: 'partner' }),
        makeMessage('me', '주말엔 뭐 하세요?', 'persona'),
        makeMessage('persona', '내 토키의 첫마디', 'persona', { personaOf: 'me' }),
        makeMessage('partner', '저도 궁금했어요', 'persona'),
      ),
    );
    expect(room.messages.map((m) => tokiThreadOf(m, 'initiator'))).toEqual(['initiator', 'initiator', 'partner', 'partner']);
    expect(visibleMessages(room, 'me').map((m) => m.text)).toEqual(['안녕하세요! 반가워요', '주말엔 뭐 하세요?']);
    expect(visibleMessages(room, 'partner')).toHaveLength(4);
    expect(visibleMessages(startRealChat(room), 'me').map((m) => m.text)).toContain('저도 궁금했어요');
    // 누구의 토키인지 적히지 않은 이전 메시지는 그 방 토키 주인의 토키다
    expect(isMyToki({}, 'initiator')).toBe(false);
    expect(isMyToki({}, 'partner')).toBe(true);
  });
});

describe('토키 구체화 대화', () => {
  const card = { hobbies: ['카페 탐방'], personality: ['천천히 다가가는 편'], tone: '다정한 말투', values: ['배려'], ideal: '전시 보기' };

  it('추가 질문은 5개이고, 개인정보를 묻지 않는다', () => {
    expect(DEMO_REFINE_QUESTIONS).toHaveLength(MAX_REFINE_TURNS);
    for (const q of DEMO_REFINE_QUESTIONS) {
      expect(q.text).not.toMatch(/(이름|나이|연락처|전화|이메일|주소|사는 곳|직장|학교|회사)/);
    }
  });

  it('새 내용은 뒤에 덧붙이고, 기존 내용은 지우거나 바꾸지 않는다', () => {
    expect(appendToCard(card, 'hobbies', ['카페 탐방', '등산']).hobbies).toEqual(['카페 탐방', '등산']);
    expect(appendToCard(card, 'ideal', '같이 바다 보러 가기').ideal).toBe('전시 보기 같이 바다 보러 가기');
    expect(appendToCard(card, 'tone', []).tone).toBe('다정한 말투');
  });

  it('모든 섹션의 한도는 글자 수다: 넘기는 내용부터는 덧붙이지 않는다', () => {
    expect(REFINE_LIMITS).toEqual({ hobbies: 480, personality: 480, values: 400, tone: 200, ideal: 300 });
    const long = ['가', '나', '다', '라', '마', '바', '사'].map((mark) => `${mark.repeat(78)}요.`);
    // 취미 480자: 기존 '카페 탐방'(5자)에 80자 문장 다섯 개까지 (405자)
    expect(appendToCard(card, 'hobbies', long).hobbies).toEqual(['카페 탐방', ...long.slice(0, 5)]);
    // 가치관 400자: 기존 '배려'(2자)에 80자 문장 네 개까지 (322자)
    expect(appendToCard(card, 'values', long).values).toEqual(['배려', ...long.slice(0, 4)]);
    // 짧은 문장은 개수와 상관없이 글자 수 안이면 들어간다
    expect(appendToCard(card, 'hobbies', ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']).hobbies).toHaveLength(10);
    expect(appendToCard(card, 'tone', '가'.repeat(200)).tone).toBe('다정한 말투');
  });

  it('이미 한도보다 긴 예전 카드도 줄이지 않는다 (덧붙이지만 않는다)', () => {
    const old = { ...card, hobbies: ['가'.repeat(250), '나'.repeat(250)] };
    expect(appendToCard(old, 'hobbies', ['등산']).hobbies).toEqual(old.hobbies);
  });
});

describe('문장 판별', () => {
  it('"~요"나 문장부호로 끝나면 문장, 낱말·라벨이면 아니다', () => {
    expect(isSentence('조용한 카페를 찾아다니는 걸 좋아해요.')).toBe(true);
    expect(isSentence('산책을 주로 해요')).toBe(true);
    expect(isSentence('카페 탐방')).toBe(false);
    expect(isSentence('전시·공연')).toBe(false);
  });
});

describe('둘러보기: 조금 더 고민할게요', () => {
  const items = ['a', 'b', 'c', 'd'].map((id) => ({ profile: { id } }));
  const ids = (list: typeof items) => list.map((x) => x.profile.id);

  it('미룬 프로필은 맨 뒤로 가고, 나머지 순서는 그대로다', () => {
    expect(ids(orderWithDeferred(items, ['a']))).toEqual(['b', 'c', 'd', 'a']);
    expect(ids(orderWithDeferred(items, []))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('여러 개를 미루면 미룬 순서대로 뒤에 서고, 다시 미루면 맨 뒤로 간다', () => {
    let deferred = deferProfile(deferProfile([], 'b'), 'a');
    expect(ids(orderWithDeferred(items, deferred))).toEqual(['c', 'd', 'b', 'a']);
    deferred = deferProfile(deferred, 'b');
    expect(ids(orderWithDeferred(items, deferred))).toEqual(['c', 'd', 'a', 'b']);
  });
});

describe('안전', () => {
  it('오프라인 안전 수칙을 제공한다', () => {
    expect(SAFETY_TIPS.length).toBeGreaterThanOrEqual(4);
    expect(SAFETY_TIPS.join(' ')).toMatch(/서비스가 관여할 수 없어요/);
  });
});

describe('조사', () => {
  it('받침에 맞는 조사를 붙인다', async () => {
    const { josa } = await import('../josa');
    expect(josa('카페', '은', '는')).toBe('카페는');
    expect(josa('영화', '을', '를')).toBe('영화를');
    expect(josa('안정감', '을', '를')).toBe('안정감을');
    expect(josa('홍길동', '이에요', '예요')).toBe('홍길동이에요');
  });
});
