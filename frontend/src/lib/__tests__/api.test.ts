import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * lib/api.ts가 b-5 백엔드 응답(backend/src/serialize.ts 모양)을 화면용 타입으로 바르게 바꾸는지,
 * 가입 질문 진행 상태(꼬리 질문 최대 2개 포함)를 맞게 모으는지 확인한다.
 * 실제 서버 대신 fetch를 가짜로 바꿔 끼운다.
 */

// 테스트 환경(node)에는 window.localStorage가 없으므로 메모리 저장소를 붙인다
const storage = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  },
};

const { api, ApiError, getToken, normalizePersona, toFeedCard, toMessage, toRoom } = await import('../api');

const ROOM = {
  id: 'room-1',
  partner: { id: 'u-2', nickname: '홍길동', animal: 'fox' as const, intro: '' },
  role: 'initiator' as const,
  mode: 'persona' as const,
  personaTurns: 0,
  maxPersonaTurns: 5,
  createdAt: Date.UTC(2026, 0, 1),
  realStartedAt: null,
};

type Route = (body: unknown) => { status?: number; body?: unknown };
let routes: Record<string, Route>;
let calls: { key: string; body: unknown; auth: string | null }[];

beforeEach(() => {
  storage.clear();
  routes = {};
  calls = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const key = `${init.method} ${url}`;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ key, body, auth: headers.Authorization ?? null });
    const route = routes[key];
    if (!route) throw new Error(`예상하지 못한 요청: ${key}`);
    const res = route(body);
    const status = res.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(res.body ?? {}), { status });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('응답 변환', () => {
  it('페르소나 메시지는 보는 사람 기준으로 "상대의 페르소나"·"내 페르소나"로 나뉜다', () => {
    const raw = { id: 'm1', roomId: 'room-1', sender: 'persona' as const, text: '안녕하세요', phase: 'persona' as const, ownerOnly: false, createdAt: 0 };
    expect(toMessage(raw, 'owner').author).toBe('partner_persona');
    expect(toMessage(raw, 'target').author).toBe('my_persona');
    expect(toMessage(raw, 'owner')).toMatchObject({ content: '안녕하세요', kind: null, owner_only: false, created_at: '1970-01-01T00:00:00.000Z' });
  });

  it('페르소나 대화는 5회까지만 보낼 수 있지만 "대화하기"는 항상 누를 수 있다', () => {
    expect(toRoom(ROOM)).toMatchObject({ status: 'persona', role: 'owner', can_send: true, can_switch: true });
    expect(toRoom({ ...ROOM, personaTurns: 5 })).toMatchObject({ can_send: false, can_switch: true });
  });

  it('실제 대화로 바뀌면 양쪽 모두 보낼 수 있고 더 이상 전환 버튼은 없다', () => {
    expect(toRoom({ ...ROOM, mode: 'real', realStartedAt: 1 })).toMatchObject({ status: 'active', can_send: true, can_switch: false });
    expect(toRoom({ ...ROOM, role: 'partner', mode: 'real' })).toMatchObject({ role: 'target', can_send: true });
  });

  it('추천 점수는 반올림하고 참고용 문구·공통/다른 키워드를 그대로 넘긴다', () => {
    const card = toFeedCard({
      profile: { id: 'u-2', nickname: '홍길동', animal: 'fox', intro: '산책 좋아해요', isMock: true },
      score: 42.6,
      scoreNote: '참고용',
      common: ['산책'],
      different: ['요리'],
    });
    expect(card).toMatchObject({ match_rate: 43, match_note: '참고용', common_keywords: ['산책'], different_keywords: ['요리'] });
    expect(card.user.is_mock).toBe(true);
  });
});

describe('페르소나 카드 정리', () => {
  it('성격이 문자열 하나로 와도 배열로 바꿔 화면이 깨지지 않는다', () => {
    const raw = { hobbies: ['산책'], personality: '천천히 다가가는 신중한 편', tone: '다정한 말투', values: ['배려'], ideal: '전시 보기' };
    expect(normalizePersona(raw as never)?.personality).toEqual(['천천히 다가가는 신중한 편']);
    expect(normalizePersona(null)).toBeNull();
  });
});

describe('인증', () => {
  it('가입하면 토큰을 저장하고 이후 요청에 Bearer로 붙인다', async () => {
    routes['POST /api/users'] = () => ({ status: 201, body: { user: { id: 'u-1', nickname: '산책하는 수달', animal: 'otter' }, token: 'tok' } });
    routes['GET /api/me'] = () => ({ body: { user: { id: 'u-1', nickname: '산책하는 수달', animal: 'otter' }, persona: null } });
    const res = await api.signup({ nickname: '산책하는 수달', animal: 'otter', password: '123456' });
    expect(res.me.persona_ready).toBe(false);
    expect(getToken()).toBe('tok');
    await api.me();
    expect(calls.at(-1)?.auth).toBe('Bearer tok');
  });

  it('401을 받으면 저장된 토큰을 지운다', async () => {
    storage.set('b-five:token', 'old');
    routes['GET /api/me'] = () => ({ status: 401, body: { error: { code: 'unauthorized', message: '다시 시작해 주세요.' } } });
    await expect(api.me()).rejects.toBeInstanceOf(ApiError);
    expect(getToken()).toBeNull();
  });

  it('닉네임 중복 오류는 닉네임 칸의 오류로 바뀐다', async () => {
    routes['POST /api/users'] = () => ({ status: 409, body: { error: { code: 'nickname_taken', message: '이미 사용 중인 닉네임이에요.' } } });
    const err = await api.signup({ nickname: '홍길동', animal: 'fox', password: '123456' }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.fields).toEqual({ nickname: '이미 사용 중인 닉네임이에요.' });
  });
});

describe('가입 질문 진행', () => {
  const QUESTIONS = [
    { id: 'weekend', title: '쉬는 날엔 주로 어떻게 보내요?', textPlaceholder: '예: 영화' },
    { id: 'social', title: '처음 만난 사람과는 어떤 편이에요?' },
  ];
  const PERSONA = { hobbies: ['산책'], personality: ['차분한 편'], tone: '다정한 말투', values: ['배려'], ideal: '전시 보기' };

  beforeEach(() => {
    storage.set('b-five:token', 'tok');
    routes['GET /api/meta'] = () => ({ body: { animals: [], questions: QUESTIONS, maxFollowUps: 2, maxPersonaTurns: 5 } });
  });

  it('메인 질문 → 꼬리 질문 → 다음 질문 → 완성 순서로 상태를 만든다', async () => {
    let personaSaved = false;
    routes['GET /api/me/onboarding'] = () => ({ body: { draft: null, nextQuestion: QUESTIONS[0] } });
    routes['GET /api/me'] = () => ({ body: { user: { id: 'u-1', nickname: '산책하는 수달', animal: 'otter' }, persona: personaSaved ? PERSONA : null } });

    const first = await api.onboarding();
    expect(first).toMatchObject({ status: 'in_progress', progress: { answered: 0, total: 2 }, followups_left: 2 });
    expect(first.question).toMatchObject({ key: 'weekend', number: 1, is_followup: false, hint: '예: 영화' });

    routes['POST /api/me/onboarding/answer'] = () => ({ body: { step: 'followUp', followUp: { questionId: 'weekend_more', text: '그중 요즘 가장 빠져 있는 건요?' } } });
    const follow = await api.answer('이것저것 해요');
    expect(calls.at(-1)?.body).toEqual({ answer: { questionId: 'weekend', text: '이것저것 해요' } });
    expect(follow.question).toMatchObject({ key: 'weekend_more', number: 1, is_followup: true });
    expect(follow).toMatchObject({ progress: { answered: 1, total: 2 }, followups_left: 1 });

    routes['POST /api/me/onboarding/answer'] = () => ({ body: { step: 'question', nextQuestion: QUESTIONS[1] } });
    const second = await api.answer('산책이요');
    expect(calls.at(-1)?.body).toEqual({ answer: { questionId: 'weekend_more', text: '산책이요' } });
    expect(second.question).toMatchObject({ key: 'social', number: 2 });
    expect(second.history.map((h) => h.is_followup)).toEqual([false, true]);

    routes['POST /api/me/onboarding/answer'] = () => {
      personaSaved = true;
      return { body: { step: 'done', persona: PERSONA } };
    };
    const done = await api.answer('천천히 친해져요');
    expect(done.status).toBe('ready');

    const result = await api.completeOnboarding();
    expect(result.persona).toEqual(PERSONA);
    expect(result.me.persona_ready).toBe(true);
  });

  it('답변은 다 받았는데 카드가 저장되지 않았으면 오류로 알린다 (무한 이동 방지)', async () => {
    routes['GET /api/me/onboarding'] = () => ({ body: { draft: { answered: ['weekend', 'social'], followUpsUsed: 0 } } });
    routes['GET /api/me'] = () => ({ body: { user: { id: 'u-1', nickname: '산책하는 수달', animal: 'otter' }, persona: null } });
    await expect(api.onboarding()).rejects.toMatchObject({ code: 'persona_not_saved' });
  });

  it('이미 페르소나가 있으면 "다 마쳤어요" 상태이고, 다시 하기를 누르면 첫 질문부터 시작한다', async () => {
    routes['GET /api/me/onboarding'] = () => ({ body: { draft: null, nextQuestion: QUESTIONS[0] } });
    routes['GET /api/me'] = () => ({ body: { user: { id: 'u-1', nickname: '산책하는 수달', animal: 'otter' }, persona: PERSONA } });
    expect((await api.onboarding()).status).toBe('completed');
    const again = await api.restartOnboarding();
    expect(again).toMatchObject({ status: 'in_progress', question: { key: 'weekend', number: 1 } });
  });
});

describe('대화방', () => {
  beforeEach(() => storage.set('b-five:token', 'tok'));

  it('Yes 스와이프는 liked:true로 보내고 새 방 id를 돌려준다', async () => {
    routes['POST /api/swipes'] = () => ({ status: 201, body: { room: ROOM } });
    expect(await api.swipe('u-2', 'yes')).toEqual({ room_id: 'room-1' });
    expect(calls.at(-1)?.body).toEqual({ targetId: 'u-2', liked: true });
  });

  it('"대화하기"는 같은 방의 /switch를 부른다 (새 방을 만들지 않는다)', async () => {
    routes['POST /api/rooms/room-1/switch'] = () => ({ body: { room: { ...ROOM, mode: 'real', realStartedAt: 2 }, messages: [] } });
    const res = await api.switchToReal('room-1');
    expect(res.room).toMatchObject({ id: 'room-1', status: 'active' });
  });

  it('나가기는 204(본문 없음)를 받아도 오류가 나지 않는다', async () => {
    routes['POST /api/rooms/room-1/leave'] = () => ({ status: 204 });
    await expect(api.leave('room-1')).resolves.toBeUndefined();
  });
});
