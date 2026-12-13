import { describe, expect, it } from 'vitest';
import { LocalApi } from '../../api/local';
import { MOCK_PROFILES } from '../../data/mockProfiles';
import { INTRO_MAX, demoIntroSuggestions, introFromCard, introProblem, normalizeIntro } from '../intro';
import { buildPersona } from '../persona';

/** 상태 메시지(한 줄 소개) — 백엔드 domain/intro.ts, DB 018_status_message.sql과 같은 규칙 */
const ANSWERS: [string, string][] = [
  ['weekend', '주말엔 카페에서 책을 읽고, 가끔 전시를 보러 가요'],
  ['social', '천천히 친해지는 편이에요'],
  ['newhobby', '도자기 공방에 가 보고 싶어요. 손으로 뭘 만드는 게 재밌어 보여서요'],
  ['values', '배려와 대화, 취향 공유를 소중하게 생각해요'],
  ['conflict', '생각을 정리한 뒤 이야기하는 편이에요'],
  ['ideal', '전시 보고 카페에서 천천히 이야기 나누기'],
];

async function member() {
  const api = new LocalApi({ persona: 0, partner: 0, accept: 0 }, { assignGroup: () => 'A' });
  await api.deleteAll();
  await api.signUp('홍길동', '/profiles/M01.webp', '123456', 'male');
  for (const [questionId, text] of ANSWERS) await api.answerOnboarding({ questionId, text });
  return api;
}

describe('상태 메시지 규칙', () => {
  it('한 줄로 정리하고, 1~60자·단정 표현 금지', () => {
    expect(normalizeIntro('  카페를\n좋아해요   정말 ')).toBe('카페를 좋아해요 정말');
    expect(introProblem('   ')).not.toBeNull();
    expect(introProblem('가'.repeat(INTRO_MAX + 1))).not.toBeNull();
    expect(introProblem('가'.repeat(INTRO_MAX))).toBeNull();
    expect(introProblem('당신은 외향형입니다')).toContain('단정 표현');
  });

  it('취미 라벨에는 받침에 맞는 조사를 붙인다', () => {
    expect(introFromCard({ hobbies: ['카페 탐방', '독서'] })).toBe('카페 탐방이랑 독서를 좋아해요.');
    expect(introFromCard({ hobbies: ['요가'] })).toBe('요가를 좋아해요.');
    expect(introFromCard({ hobbies: ['아직 탐색 중'] })).toBe('');
  });

  it('데모 추천은 카드 내용으로 규칙에 맞는 문장을 3개까지, 겹치지 않게 만든다', () => {
    const card = buildPersona(ANSWERS.map(([questionId, text]) => ({ questionId, text })));
    const list = demoIntroSuggestions(card);
    expect(list.length).toBeGreaterThan(0);
    expect(list.length).toBeLessThanOrEqual(3);
    expect(new Set(list).size).toBe(list.length);
    for (const s of list) expect(introProblem(s)).toBeNull();
  });
});

describe('상태 메시지 (데모 모드)', () => {
  it('토키를 만들면 추천 첫 문장이 기본값으로 저장된다', async () => {
    const api = await member();
    const { intro, saved } = await api.getIntro();
    expect(saved).toBe(true);
    expect((await api.suggestIntros())[0]).toBe(intro);
  });

  it('직접 고치면 한 줄로 정리해 저장하고, 규칙에 어긋나면 422', async () => {
    const api = await member();
    expect(await api.setIntro('  주말엔\n전시 보러 가요 ')).toBe('주말엔 전시 보러 가요');
    expect(await api.getIntro()).toEqual({ intro: '주말엔 전시 보러 가요', saved: true });
    for (const bad of ['', '가'.repeat(INTRO_MAX + 1), '당신은 내향형입니다']) {
      await expect(api.setIntro(bad)).rejects.toMatchObject({ status: 422, code: 'invalid_intro' });
    }
    expect((await api.getIntro()).intro).toBe('주말엔 전시 보러 가요');
  });

  it('가상 프로필의 소개도 같은 규칙(60자 이하)에 맞는다', () => {
    for (const p of MOCK_PROFILES) expect(introProblem(p.intro)).toBeNull();
  });
});
