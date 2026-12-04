import { describe, expect, it } from 'vitest';
import { MatchIndex } from '../src/domain/matchIndex.js';
import { buildIdf, keywordMatch } from '../src/domain/matching.js';
import { MOCK_PROFILES } from '../src/domain/mockProfiles.js';
import type { PersonaCard } from '../src/domain/types.js';

const MOCKS = MOCK_PROFILES.map((p) => p.persona);
const card = (over: Partial<PersonaCard>): PersonaCard => ({ hobbies: [], personality: [], tone: '', values: [], ideal: '', ...over });

/** 가상 프로필 문장을 섞어 만든 가짜 카드 (실제 개인정보 없음) */
function fakeCards(n: number): PersonaCard[] {
  return Array.from({ length: n }, (_, i) => {
    const a = MOCKS[i % MOCKS.length];
    const b = MOCKS[(i * 7 + 3) % MOCKS.length];
    return {
      hobbies: [a.hobbies[0], b.hobbies[b.hobbies.length - 1]],
      personality: [a.personality[0], b.personality[1] ?? b.personality[0]],
      tone: b.tone,
      values: [b.values[0], a.values[a.values.length - 1]],
      ideal: `${a.ideal} ${i % 3 === 0 ? b.ideal : ''}`,
    };
  });
}

/** 색인 점수가 keywordMatch(me, other, buildIdf(색인에 있는 모든 카드))와 같은지 */
function expectSameAsKeywordMatch(index: MatchIndex, cards: Map<string, PersonaCard>, me: PersonaCard) {
  const idf = buildIdf([...cards.values()]);
  const got = index.score(me, cards.keys());
  expect(got).toHaveLength(cards.size);
  for (const g of got) {
    const want = keywordMatch(me, cards.get(g.key)!, idf);
    expect(g.score, g.key).toBe(want.score);
    expect(g.commonCount, g.key).toBe(want.common.length);
    expect(index.labels(me, g.key)).toEqual({ common: want.common, different: want.different });
  }
}

describe('추천 일치도 색인', () => {
  it('keywordMatch와 같은 점수·공통점·차이점을 낸다', () => {
    const cards = new Map(fakeCards(120).map((c, i) => [`u${i}`, c]));
    const index = new MatchIndex();
    for (const [k, c] of cards) index.upsert(k, c);
    expectSameAsKeywordMatch(index, cards, cards.get('u0')!);
    expectSameAsKeywordMatch(index, cards, cards.get('u57')!);
  });

  it('카드를 바꾸거나 지워도 IDF가 남은 카드 기준으로 맞춰진다', () => {
    const cards = new Map(fakeCards(80).map((c, i) => [`u${i}`, c]));
    const index = new MatchIndex();
    for (const [k, c] of cards) index.upsert(k, c);
    index.score(cards.get('u1')!, cards.keys()); // IDF 캐시를 만든 뒤에 바꾼다

    for (let i = 0; i < 20; i++) {
      index.remove(`u${i}`);
      cards.delete(`u${i}`);
    }
    const changed = card({ hobbies: ['스쿠버다이빙'], ideal: '바다에서 스쿠버다이빙' });
    index.upsert('u40', changed);
    cards.set('u40', changed);
    index.upsert('new', MOCKS[5]);
    cards.set('new', MOCKS[5]);

    expectSameAsKeywordMatch(index, cards, cards.get('u40')!);
    expectSameAsKeywordMatch(index, cards, cards.get('u70')!);
  });

  it('나(me)가 색인에 없어도 처음 보는 조각은 df=1로 본다 (keywordMatch와 같음)', () => {
    const cards = new Map(MOCKS.map((c, i) => [`m${i}`, c]));
    const index = new MatchIndex();
    for (const [k, c] of cards) index.upsert(k, c);
    const me = card({ hobbies: ['스쿠버다이빙', '독서'], ideal: '조용한 카페에서 책 이야기를 나누는 하루' });
    const idf = buildIdf([...cards.values()]);
    for (const g of index.score(me, cards.keys())) expect(g.score).toBe(keywordMatch(me, cards.get(g.key)!, idf).score);
  });

  it('추천 순서: 일치도 → 공통 라벨 수 → 먼저 가입한 순, 상위 limit개만', () => {
    const cards = fakeCards(60);
    const index = new MatchIndex();
    cards.forEach((c, i) => index.upsert(`u${i}`, c));
    const me = cards[4];
    const candidates = cards.map((_, i) => ({ key: `u${i}`, createdAt: new Date(2026, 0, 1, 0, i) })).filter((c) => c.key !== 'u4');

    const idf = buildIdf(cards);
    const expected = candidates
      .map((c) => ({ ...c, ...keywordMatch(me, cards[+c.key.slice(1)], idf) }))
      .sort((a, b) => b.score - a.score || b.common.length - a.common.length || +a.createdAt - +b.createdAt)
      .slice(0, 10);
    expect(index.rank(me, candidates, 10)).toEqual(expected);
  });

  it('같은 내용으로 다시 저장하면 버전만 바뀐다', () => {
    const index = new MatchIndex();
    index.upsert('a', MOCKS[0], 1);
    index.upsert('b', MOCKS[1], 1);
    const before = index.score(MOCKS[0], ['b']);
    index.upsert('a', { ...MOCKS[0] }, 2);
    expect(index.versionOf('a')).toBe(2);
    expect(index.size).toBe(2);
    expect(index.score(MOCKS[0], ['b'])).toEqual(before);
  });
});
