import { describe, expect, it } from 'vitest';
import { buildIdf, cardLabels, cardText, keywordMatch, rankProfiles } from '../src/domain/matching.js';
import { loadSeedProfiles } from '../src/store/seedProfiles.js';

const MOCK_PROFILES = loadSeedProfiles();
import type { PersonaCard } from '../src/domain/types.js';

const card = (over: Partial<PersonaCard>): PersonaCard => ({ hobbies: [], personality: [], tone: '', values: [], ideal: '', ...over });
const MOCKS = MOCK_PROFILES.map((p) => p.persona);
/** 가상 프로필 30명 + 주어진 카드로 IDF를 만들고 점수만 본다 */
const score = (a: PersonaCard, b: PersonaCard) => keywordMatch(a, b, buildIdf([...MOCKS, a, b])).score;

describe('카드 문장 틀 지우기', () => {
  it('"답변에서 … 경향이 보여요", "… 말투를 편하게 느끼는 것 같아요"는 벡터화 전에 지운다', () => {
    const text = cardText(
      card({
        personality: ['답변에서 먼저 다가가는 경향이 보여요.', "답변에서 '천천히' 같은 모습이 보여요."],
        tone: '다정하고 부드러운 말투를 편하게 느끼는 것 같아요.',
      }),
    );
    expect(text).toBe('먼저 다가가는 천천히 다정하고 부드러운');
  });
});

describe('글자 n-gram TF-IDF 점수', () => {
  it('조사가 달라도 같은 말이면 다른 말보다 점수가 높다', () => {
    const love = card({ ideal: '사랑을 믿어요' });
    expect(score(love, card({ ideal: '사랑이 중요해요' }))).toBeGreaterThan(score(love, card({ ideal: '일을 열심히 해요' })));

    const walk = card({ ideal: '산책하는 걸 좋아해요' });
    expect(score(walk, card({ hobbies: ['산책'] }))).toBeGreaterThan(score(walk, card({ hobbies: ['요리'] })));

    const cat = card({ ideal: '고양이가 좋아요' });
    expect(score(cat, card({ ideal: '고양이한테까지도 잘해 줘요' }))).toBeGreaterThan(score(cat, card({ ideal: '차를 마셔요' })));
  });

  it('두 글자 명사가 사라지지 않는다 (예전 명사 추출에서는 "사랑"이 빠져 0점)', () => {
    expect(score(card({ ideal: '사랑을 믿어요' }), card({ ideal: '사랑이 중요해요' }))).toBeGreaterThan(0);
  });

  it('틀 문장만 같은 카드는 점수가 오르지 않는다', () => {
    const a = card({ personality: ['답변에서 먼저 다가가는 경향이 보여요.'] });
    const b = card({ personality: ['답변에서 생각을 정리한 뒤 이야기하는 경향이 보여요.'] });
    const c = card({ personality: ['먼저 다가가는'] });
    expect(score(a, b)).toBe(score(c, card({ personality: ['생각을 정리한 뒤 이야기하는'] })));
  });

  it('모든 카드에 나오는 글자 조각은 IDF가 0이라 점수에 영향이 없다', () => {
    const extra = ' 공통문구';
    const base = [card({ ideal: '전시 보고 카페' }), card({ ideal: '전시 보러 가요' }), card({ ideal: '등산하고 캠핑' })];
    const withExtra = base.map((c) => ({ ...c, ideal: c.ideal + extra }));
    const plain = keywordMatch(base[0], base[1], buildIdf(base)).score;
    const padded = keywordMatch(withExtra[0], withExtra[1], buildIdf(withExtra)).score;
    expect(plain).toBeGreaterThan(0);
    // 길이 정규화 때문에 완전히 같지는 않지만, 공통 문구 때문에 점수가 오르지는 않는다
    expect(padded).toBeLessThanOrEqual(plain);
  });

  it('새로 가입한 사람도 바로 계산된다: 기준 카드에 없던 글자 조각도 쓴다', () => {
    const me = card({ hobbies: ['스쿠버다이빙'], ideal: '바다에서 스쿠버다이빙' });
    const newcomer = card({ hobbies: ['스쿠버다이빙'] });
    const idf = buildIdf([...MOCKS, me, newcomer]);
    expect(keywordMatch(me, newcomer, idf).score).toBeGreaterThan(keywordMatch(me, MOCKS[0], idf).score);
  });

  it('0~100 범위, 같은 카드는 100', () => {
    for (const p of MOCKS.slice(0, 5)) {
      const s = score(MOCKS[0], p);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(100);
    }
    expect(score(MOCKS[2], MOCKS[2])).toBe(100);
  });
});

describe('공통점·차이점: 라벨 비교', () => {
  it('복합 라벨은 나누고, 상대 라벨 중 겹치는 것과 아닌 것을 돌려준다', () => {
    expect(cardLabels(card({ hobbies: ['운동·산책', '여행'], values: ['배려'] }))).toEqual(['운동', '산책', '여행', '배려']);
    const m = keywordMatch(card({ hobbies: ['산책', '독서'], values: ['배려'] }), card({ hobbies: ['운동·산책', '여행'], values: ['배려'] }));
    expect(m.common).toEqual(['산책', '배려']);
    expect(m.different).toEqual(['운동', '여행']);
  });

  it('문장에서 새어 나온 조각("말을", "받는" 등)은 공통 키워드가 되지 않는다', () => {
    const a = MOCK_PROFILES.find((p) => p.nickname === '이영희')!.persona;
    const b = MOCK_PROFILES.find((p) => p.nickname === '흥부')!.persona;
    const { common } = keywordMatch(a, b);
    for (const k of common) expect(cardLabels(b)).toContain(k);
  });
});

describe('추천 순서', () => {
  it('일치도 높은 순이고 넘긴 프로필은 빠진다', () => {
    const me = MOCKS[2];
    const ranked = rankProfiles(me, MOCK_PROFILES, [MOCK_PROFILES[0].id]);
    expect(ranked.find((r) => r.profileId === MOCK_PROFILES[0].id)).toBeUndefined();
    for (let i = 1; i < ranked.length; i++) expect(ranked[i - 1].score).toBeGreaterThanOrEqual(ranked[i].score);
  });
});
