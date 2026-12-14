import { describe, expect, it } from 'vitest';
import { introFromCard } from '../src/domain/intro.js';
import { isSentence } from '../src/domain/josa.js';
import { buildIdf, keywordMatch } from '../src/domain/matching.js';
import { replyAsPersona } from '../src/domain/personaChat.js';
import { ONBOARDING_LIMITS, REFINE_LIMITS, appendToCard, appendWithin } from '../src/domain/refine.js';
import type { MockProfile, PersonaCard } from '../src/domain/types.js';
import { buildSystemPrompt } from '../src/persona/engine.js';
import { loadSeedProfiles } from '../src/store/seedProfiles.js';
import { CARD } from './helpers.js';

/** 문장으로 쓴 카드 (취미·성격·가치관은 문장 배열, 말투·하루는 문장 하나) */
const sentenceCard: PersonaCard = { ...CARD, personality: [CARD.personality] };
/** 예전 형식 카드 (취미·가치관은 라벨) */
const labelCard: PersonaCard = {
  hobbies: ['카페 탐방', '독서', '전시·공연'],
  personality: ['답변에서 천천히 다가가는 경향이 보여요.'],
  tone: '다정하고 부드러운 말투를 편하게 느끼는 것 같아요.',
  values: ['배려', '대화가 잘 통하는 것'],
  ideal: '전시 보고 카페에서 이야기 나누기',
};
const profileOf = (persona: PersonaCard): MockProfile => ({ ...loadSeedProfiles()[0], intro: introFromCard(persona), persona });

describe('문장 판별', () => {
  it('"~요"나 문장부호로 끝나면 문장, 낱말·라벨이면 아니다', () => {
    expect(isSentence('조용한 카페를 찾아다니는 걸 좋아해요.')).toBe(true);
    expect(isSentence('산책을 주로 해요')).toBe(true);
    expect(isSentence('카페 탐방')).toBe(false);
    expect(isSentence('전시·공연')).toBe(false);
  });
});

describe('한 줄 소개', () => {
  it('취미가 문장이면 첫 번째 취미 문장을 그대로 쓴다', () => {
    expect(introFromCard(sentenceCard)).toBe('조용한 카페를 찾아다니는 걸 좋아해요.');
    expect(introFromCard({ hobbies: ['산책을 주로 해요'] })).toBe('산책을 주로 해요.');
  });

  it('소개 칸(상태 메시지 60자)을 넘는 문장은 줄인다', () => {
    const intro = introFromCard({ hobbies: [`${'가'.repeat(120)}요.`] });
    expect(intro).toHaveLength(60);
    expect(intro.endsWith('…')).toBe(true);
  });

  it('예전 카드처럼 라벨이면 조사를 붙여 문장으로 만든다', () => {
    expect(introFromCard(labelCard)).toBe('카페 탐방이랑 독서를 좋아해요.');
    expect(introFromCard({ hobbies: ['독서'] })).toBe('독서를 좋아해요.');
    expect(introFromCard({ hobbies: [] })).toBe('');
  });
});

describe('카드에 덧붙이기', () => {
  /** n글자짜리 문장 */
  const sentence = (n: number, mark: string) => `${mark.repeat(n - 2)}요.`;

  it('모든 섹션의 한도는 글자 수다 (목록은 문장들의 글자 수를 더해서 센다)', () => {
    expect(REFINE_LIMITS).toEqual({ hobbies: 480, personality: 480, values: 400, tone: 200, ideal: 300 });
    expect(ONBOARDING_LIMITS).toEqual({ hobbies: 320, personality: 320, values: 240 });
    const card = { ...sentenceCard, hobbies: [sentence(80, '가')] };
    // 80자 문장 6개(480자)까지 들어가고, 한도를 넘기는 문장부터는 덧붙이지 않는다
    const more = ['나', '다', '라', '마', '바', '사'].map((mark) => sentence(80, mark));
    const next = appendToCard(card, 'hobbies', more);
    expect(next.hobbies).toEqual([card.hobbies[0], ...more.slice(0, 5)]);
    expect(next.hobbies.join('')).toHaveLength(480);
    // 짧은 문장은 여섯 개를 넘어도 글자 수 안이면 들어간다
    const short = ['등산을 좋아해요.', '요리를 즐겨요.', '러닝을 해요.', '여행을 좋아해요.', '캠핑을 가요.'];
    expect(appendToCard(sentenceCard, 'hobbies', short).hobbies).toEqual([...CARD.hobbies, ...short]);
    expect(appendToCard(sentenceCard, 'tone', sentence(200, '가')).tone).toBe(CARD.tone);
  });

  it('이미 있는 문장은 다시 넣지 않고, 기존 문장은 그대로 둔다', () => {
    const next = appendToCard(sentenceCard, 'hobbies', [CARD.hobbies[0], '등산을 좋아해요.', '등산을 좋아해요.']);
    expect(next.hobbies).toEqual([...CARD.hobbies, '등산을 좋아해요.']);
  });

  it('이미 한도보다 긴 예전 카드도 줄이지 않는다 (덧붙이지만 않는다)', () => {
    const old = { ...labelCard, hobbies: [sentence(250, '가'), sentence(250, '나')] };
    expect(appendToCard(old, 'hobbies', ['캠핑을 좋아해요.']).hobbies).toEqual(old.hobbies);
  });

  it('가입 질문 한도(appendWithin): 한도 안에서만 뒤에 덧붙인다', () => {
    const first = [sentence(80, '가'), sentence(80, '나')];
    const second = [sentence(80, '다'), sentence(80, '라'), sentence(80, '마')];
    expect(appendWithin(first, second, ONBOARDING_LIMITS.personality)).toEqual([...first, ...second.slice(0, 2)]);
    expect(appendWithin(first, [first[0]], ONBOARDING_LIMITS.personality)).toEqual(first);
  });
});

describe('문장 카드로 하는 일', () => {
  it('일치도: 겹치는 말이 많은 카드가 점수가 높다', () => {
    const near: PersonaCard = { ...sentenceCard, hobbies: ['카페에서 책을 읽으며 쉬는 걸 좋아해요.'] };
    const far: PersonaCard = {
      hobbies: ['주말마다 한강에서 러닝을 해요.'],
      personality: ['먼저 말을 거는 활발한 편이에요.'],
      tone: '장난기 있는 가벼운 말투가 좋아요.',
      values: ['각자의 시간을 지켜 주는 걸 중요하게 봐요.'],
      ideal: '같이 운동하고 맛있는 걸 먹는 하루',
    };
    const idf = buildIdf([...loadSeedProfiles().map((p) => p.persona), sentenceCard, near, far]);
    expect(keywordMatch(sentenceCard, near, idf).score).toBeGreaterThan(keywordMatch(sentenceCard, far, idf).score);
    expect(Object.keys(keywordMatch(sentenceCard, near, idf))).toEqual(['score']);
  });

  it('시스템 프롬프트: 목록 섹션은 한 줄에 한 문장씩 싣는다', () => {
    const prompt = buildSystemPrompt(profileOf(sentenceCard));
    expect(prompt).toContain(['- 취미:', ...CARD.hobbies.map((h) => `  - ${h}`)].join('\n'));
    expect(prompt).toContain(`- 말투: ${CARD.tone}`);
    expect(buildSystemPrompt(profileOf({ ...sentenceCard, values: [] }))).toContain('- 관계에서 소중히 여기는 것: 알려진 것 없음');
  });

  it('목업 답변: 카드 문장은 그대로 말하고, 라벨은 문장으로 만들어 말한다', () => {
    expect(replyAsPersona(profileOf(sentenceCard), '어떤 걸 중요하게 생각해요?', 0).text).toBe(`음, ${CARD.values[0]} 당신은 어때요?`);
    expect(replyAsPersona(profileOf(labelCard), '어떤 걸 중요하게 생각해요?', 0).text).toBe('음, 저는 관계에서 배려를 중요하게 생각하는 편이에요. 당신은 어때요?');
    expect(replyAsPersona(profileOf(sentenceCard), '그렇군요', 1).text).toBe(`그렇구나! ${CARD.hobbies[0]} 당신은 어때요?`);
    expect(replyAsPersona(profileOf(labelCard), '그렇군요', 1).text).toBe('그렇구나! 저는 카페 탐방 하면서 시간 보내는 걸 좋아해요. 당신은 어때요?');
  });
});
