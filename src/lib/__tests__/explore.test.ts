import { describe, expect, it } from 'vitest';
import { MOCK_PROFILES } from '../../data/mockProfiles';
import { createRoom, personaHasSpoken } from '../chatRoom';
import {
  LOW_MATCH_THRESHOLD,
  PASSES_BEFORE_RESET,
  UNDO_LIMIT,
  buildQueue,
  canResetPassed,
  pushUndo,
  shuffleDeck,
  weightedShuffle,
} from '../deck';
import { personaGreeting, replyAsPersona } from '../personaChat';
import { detectPersonalInfo } from '../safety';
import type { Match } from '../../types';

/** 테스트용 결정적 난수 */
function seeded(seed: number) {
  let x = seed;
  return () => {
    x = (x * 1664525 + 1013904223) % 4294967296;
    return x / 4294967296;
  };
}

const me = MOCK_PROFILES[0].persona;
const match = (profileId: string, score: number): Match => ({ profileId, score, common: [], different: [] });

describe('탐색 순서: 가중 무작위', () => {
  it('모든 프로필을 빠짐없이 한 번씩 담는다', () => {
    const order = shuffleDeck(me, MOCK_PROFILES, seeded(1));
    expect([...order].sort()).toEqual(MOCK_PROFILES.map((p) => p.id).sort());
  });

  it('일치도 순으로 고정되지 않는다 (섞을 때마다 순서가 달라질 수 있다)', () => {
    const orders = new Set(Array.from({ length: 20 }, (_, i) => shuffleDeck(me, MOCK_PROFILES, seeded(i + 1)).join()));
    expect(orders.size).toBeGreaterThan(1);
  });

  it('일치도가 높을수록 맨 앞에 나올 확률이 높다', () => {
    const items = [match('high', 80), match('low', 0)];
    const random = seeded(42);
    let highFirst = 0;
    for (let i = 0; i < 2000; i++) if (weightedShuffle(items, random)[0] === 'high') highFirst++;
    expect(highFirst / 2000).toBeGreaterThan(0.6);
    // 일치도 0%인 사람도 맨 앞에 나올 수 있다
    expect(highFirst / 2000).toBeLessThan(0.95);
  });

  it('저장한 순서를 그대로 쓰므로 넘겨도 남은 순서가 바뀌지 않는다', () => {
    const order = shuffleDeck(me, MOCK_PROFILES, seeded(7));
    const before = buildQueue(me, MOCK_PROFILES, order, []).map((m) => m.profileId);
    const after = buildQueue(me, MOCK_PROFILES, order, [before[0]]).map((m) => m.profileId);
    expect(after).toEqual(before.slice(1));
  });
});

describe('되돌리기', () => {
  it(`넘긴 프로필은 최근 ${UNDO_LIMIT}개까지만 되돌릴 수 있다`, () => {
    let undo: string[] = [];
    for (const id of ['a', 'b', 'c', 'd', 'e']) undo = pushUndo(undo, id);
    expect(undo).toEqual(['c', 'd', 'e']);
  });

  it('되돌린 프로필을 순서 맨 앞에 두면 바로 다시 보인다', () => {
    const order = shuffleDeck(me, MOCK_PROFILES, seeded(3));
    const passed = order[0];
    const restored = [passed, ...order.filter((id) => id !== passed)];
    expect(buildQueue(me, MOCK_PROFILES, restored, [])[0].profileId).toBe(passed);
  });
});

describe('넘긴 프로필 다시 보기', () => {
  const queue = [match('x', 60), match('y', 10)];

  it('넘긴 프로필이 없으면 쓸 수 없다', () => {
    expect(canResetPassed({ passedCount: 0, passesSinceReset: 99, queue: [] })).toBe(false);
  });

  it(`${PASSES_BEFORE_RESET}번 이상 넘기면 쓸 수 있다`, () => {
    expect(canResetPassed({ passedCount: 3, passesSinceReset: PASSES_BEFORE_RESET - 1, queue })).toBe(false);
    expect(canResetPassed({ passedCount: 3, passesSinceReset: PASSES_BEFORE_RESET, queue })).toBe(true);
  });

  it('남은 사람이 없으면 쓸 수 있다', () => {
    expect(canResetPassed({ passedCount: 1, passesSinceReset: 1, queue: [] })).toBe(true);
  });

  it(`남은 사람의 일치도가 모두 ${LOW_MATCH_THRESHOLD}% 미만이면 쓸 수 있다`, () => {
    const low = [match('a', LOW_MATCH_THRESHOLD - 1), match('b', 0)];
    expect(canResetPassed({ passedCount: 1, passesSinceReset: 1, queue: low })).toBe(true);
    expect(canResetPassed({ passedCount: 1, passesSinceReset: 1, queue })).toBe(false);
  });
});

describe('페르소나 첫 인사', () => {
  it('대화를 시작하면 안내 다음에 페르소나가 먼저 인사한다', () => {
    const room = createRoom(MOCK_PROFILES[0].id, Date.now(), personaGreeting(MOCK_PROFILES[0]));
    expect(room.messages[0].kind).toBe('notice');
    expect(room.messages[1].sender).toBe('persona');
    expect(personaHasSpoken(room)).toBe(true);
  });

  it('첫 인사는 모의 대화 횟수에 포함되지 않는다', () => {
    const room = createRoom(MOCK_PROFILES[0].id, Date.now(), personaGreeting(MOCK_PROFILES[0]));
    expect(room.personaTurns).toBe(0);
  });

  it('모든 말투의 인사가 토키임을 밝히고, 개인정보·위치를 묻지 않는다', () => {
    for (const p of MOCK_PROFILES) {
      for (const v of [0, 1]) {
        const text = personaGreeting(p, v);
        expect(text).toContain('토키');
        expect(detectPersonalInfo(text)).toEqual([]);
        expect(text).not.toMatch(/(어디 살|사는 곳|동네|연락처|번호|직장|회사|학교|나이|몇 살|위치)/);
      }
    }
  });

  it('첫 인사를 한 뒤에는 다시 인사하지 않고 대화를 이어간다', () => {
    const p = MOCK_PROFILES[0];
    const reply = replyAsPersona(p, '오늘은 그냥 집에서 쉬었어요', 0, true);
    expect(reply.text).not.toContain('토키예요');
    expect(reply.text.length).toBeGreaterThan(0);
  });
});

describe('토키가 AI라는 안내', () => {
  it('각 프리톡 방의 주의사항 문구에 AI가 만든 캐릭터라는 안내가 있다', () => {
    const notice = createRoom(MOCK_PROFILES[0].id).messages[0];
    expect(notice.kind).toBe('notice');
    expect(notice.text).toContain('AI');
    expect(notice.text).toContain('실제 상대와 다를 수 있어요');
  });

  it('토키 설명 문구는 확정된 문장을 그대로 쓴다', async () => {
    const { TOKI_DESCRIPTION } = await import('../../screens/PersonaResult');
    expect(TOKI_DESCRIPTION).toBe('토키는 내 답변을 바탕으로 AI가 만든 소개용 캐릭터예요. 실제 나와 다를 수 있어요.');
  });
});

describe('캐릭터 이미지', () => {
  it('모든 캐릭터 이미지 파일이 있고, 가상 프로필은 모두 실제 캐릭터를 쓴다', async () => {
    const { existsSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { ANIMALS, getAnimal } = await import('../../data/animals');
    const dir = join(__dirname, '..', '..', '..', 'public', 'characters');
    for (const a of ANIMALS) expect(existsSync(join(dir, `${a.id}.webp`))).toBe(true);
    for (const p of MOCK_PROFILES) expect(ANIMALS.some((a) => a.id === p.animal)).toBe(true);
    // 예전에 저장된 동물 이름도 같은 종 캐릭터로 보여 준다
    expect(getAnimal('fox').species).toBe('fox');
  });
});
