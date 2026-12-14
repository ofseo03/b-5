import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LocalApi } from '../../api/local';
import { MOCK_PROFILES } from '../../data/mockProfiles';
import {
  FOLLOWUP_MESSAGE_THRESHOLD,
  POST_MESSAGE_THRESHOLD,
  PHASE_ITEMS,
  SURVEY_MATCH_LIMIT,
  SURVEY_QUESTIONS,
  decidePartnerStudyGroup,
  decideStudyGroup,
  dueSurveyPhases,
  isSurveyEligible,
  phaseCopy,
  reverseScore,
  sampleSurveyData,
  pearson,
  summarizeSurvey,
} from '../survey';

const ANSWERS: [string, string][] = [
  ['weekend', '주말엔 카페에서 책을 읽고, 가끔 전시를 보러 가요'],
  ['social', '천천히 친해지는 편이에요'],
  ['newhobby', '도자기 공방에 가 보고 싶어요. 손으로 뭘 만드는 게 재밌어 보여서요'],
  ['values', '배려와 대화, 취향 공유를 소중하게 생각해요'],
  ['conflict', '생각을 정리한 뒤 이야기하는 편이에요'],
  ['ideal', '전시 보고 카페에서 천천히 이야기 나누기'],
];

/** 데모 사용자를 만든다 (남성 → 여성 가상 프로필 추천). 그룹은 매칭에서 한 행동으로 정해진다 */
async function member() {
  const api = new LocalApi({ persona: 0, partner: 0, accept: 0 });
  await api.deleteAll();
  await api.signUp('설문 수달', '/profiles/M01.webp', '123456', 'male');
  for (const [questionId, text] of ANSWERS) await api.answerOnboarding({ questionId, text });
  return api;
}
const FEMALES = MOCK_PROFILES.filter((p) => p.gender === 'female').map((p) => p.id);
const MALES = MOCK_PROFILES.filter((p) => p.gender === 'male').map((p) => p.id);

/** 실제 대화 메시지(두 사람 합)가 n개 이상이 될 때까지 보낸다 (가상 상대는 지연 0으로 바로 답한다) */
async function chatUntil(api: LocalApi, roomId: string, n: number) {
  for (let i = 1; (await api.getSurvey(roomId)).realMessageCount < n; i++) await api.send(roomId, `실제 메시지 ${i}`);
}

describe('설문 규칙 (백엔드와 같다)', () => {
  it('문항·단계·기준값이 백엔드 domain/survey.ts와 같다', () => {
    const backend = readFileSync(fileURLToPath(new URL('../../../../backend/src/domain/survey.ts', import.meta.url)), 'utf8');
    for (const text of Object.values(SURVEY_QUESTIONS)) expect(backend).toContain(`'${text}'`);
    expect(backend).toContain(`SURVEY_MATCH_LIMIT = ${SURVEY_MATCH_LIMIT}`);
    expect(backend).toContain(`POST_MESSAGE_THRESHOLD = ${POST_MESSAGE_THRESHOLD}`);
    expect(backend).toContain(`FOLLOWUP_MESSAGE_THRESHOLD = ${FOLLOWUP_MESSAGE_THRESHOLD}`);
    expect(backend).toContain(`pre: ['q1', 'q2']`);
    expect(backend).toContain(`post: ['q1', 'q2', 'q3']`);
    expect(backend).toContain(`followup: ['q4']`);
    expect(PHASE_ITEMS).toEqual({ pre: ['q1', 'q2'], post: ['q1', 'q2', 'q3'], followup: ['q4'] });
  });

  it('그룹은 매칭에서 한 행동으로 정해지고(AI 대화 없음 A, 있음 B — 백엔드 decideStudyGroup과 같다), Q1은 역코딩한다', () => {
    const fresh = { studyGroup: null, personaTurns: 0, realRequestedAt: null };
    expect(decideStudyGroup(fresh)).toBeNull();
    expect(decideStudyGroup({ ...fresh, personaTurns: 1 })).toBe('B');
    expect(decideStudyGroup({ ...fresh, realRequestedAt: Date.now() })).toBe('A');
    expect(decideStudyGroup({ studyGroup: 'A', personaTurns: 3, realRequestedAt: Date.now() })).toBe('A');
    expect([1, 2, 3, 4, 5].map(reverseScore)).toEqual([5, 4, 3, 2, 1]);
  });

  it('띄울 단계: 사전은 대화하기 직전, 사후는 내가 보낸 실제 메시지 3개부터, 후속은 B 매칭 두 사람 합 10개부터 (백엔드 dueSurveyPhases와 같다)', () => {
    const persona = { mode: 'persona' as const, group: null, requested: false };
    const base = { eligible: true, recorded: [], role: 'initiator' as const, room: persona, realMessageCount: 0, myRealMessageCount: 0 };
    expect(dueSurveyPhases(base)).toEqual(['pre']);
    expect(dueSurveyPhases({ ...base, room: { ...persona, group: 'B' } })).toEqual(['pre']);
    expect(dueSurveyPhases({ ...base, room: { ...persona, group: 'A', requested: true } })).toEqual([]);
    const real = (group: 'A' | 'B') => ({ mode: 'real' as const, group, requested: true });
    // 사후 설문은 내가 보낸 메시지만 센다 (상대 메시지는 세지 않는다)
    expect(dueSurveyPhases({ ...base, recorded: ['pre'], room: real('A'), realMessageCount: 8, myRealMessageCount: 2 })).toEqual([]);
    expect(dueSurveyPhases({ ...base, recorded: ['pre'], room: real('A'), realMessageCount: 3, myRealMessageCount: 3 })).toEqual(['post']);
    expect(dueSurveyPhases({ ...base, recorded: ['pre', 'post'], room: real('B'), realMessageCount: 10 })).toEqual(['followup']);
    expect(dueSurveyPhases({ ...base, recorded: ['pre', 'post'], room: real('A'), realMessageCount: 30 })).toEqual([]);
  });

  it('요청을 받은 사람: 그룹은 본인 행동으로, 사전은 요청을 받은 뒤 수락 전, 대상은 받은 처음 3번의 요청 (백엔드와 같다)', () => {
    const fresh = { partnerStudyGroup: null, partnerPersonaTurns: 0 };
    expect(decidePartnerStudyGroup(fresh, false)).toBeNull();
    expect(decidePartnerStudyGroup({ ...fresh, partnerPersonaTurns: 1 }, false)).toBe('B');
    expect(decidePartnerStudyGroup(fresh, true)).toBe('A');
    expect(decidePartnerStudyGroup({ partnerStudyGroup: 'A', partnerPersonaTurns: 2 }, false)).toBe('A');

    const real = { isMock: false, initiatorIsMock: false };
    expect(isSurveyEligible({ ...real, matchIndex: 2 })).toBe(true);
    expect(isSurveyEligible({ ...real, matchIndex: 3 })).toBe(false);
    expect(isSurveyEligible({ ...real, matchIndex: null })).toBe(false);
    expect(isSurveyEligible({ isMock: false, initiatorIsMock: true, matchIndex: 0 })).toBe(false);

    const pending = { mode: 'persona' as const, group: null, requested: true };
    const base = { eligible: true, recorded: [], role: 'partner' as const, room: pending, realMessageCount: 0, myRealMessageCount: 0 };
    expect(dueSurveyPhases({ ...base, room: { ...pending, requested: false } })).toEqual([]);
    expect(dueSurveyPhases(base)).toEqual(['pre']);
    const accepted = (group: 'A' | 'B' | null) => ({ mode: 'real' as const, group, requested: true });
    expect(dueSurveyPhases({ ...base, room: accepted('A') })).toEqual([]);
    expect(dueSurveyPhases({ ...base, recorded: ['pre'], room: accepted('A'), realMessageCount: 12, myRealMessageCount: 3 })).toEqual(['post']);
    expect(dueSurveyPhases({ ...base, recorded: ['pre'], room: accepted('B'), realMessageCount: 12, myRealMessageCount: 3 })).toEqual(['post', 'followup']);
    // 이 기능 전에 수락된 방(그룹 없는 실제 대화)은 설문하지 않는다
    expect(dueSurveyPhases({ ...base, room: accepted(null), realMessageCount: 12, myRealMessageCount: 6 })).toEqual([]);

    // 문항은 같고 사전 설문의 머리말만 '수락 전'이다
    expect(phaseCopy('pre', 'initiator').title).toBe('대화 신청 전 짧은 설문');
    expect(phaseCopy('pre', 'partner').title).toBe('대화 수락 전 짧은 설문');
    expect(phaseCopy('post', 'partner')).toEqual(phaseCopy('post', 'initiator'));
  });
});

describe('설문 흐름 (데모 모드)', () => {
  it('가입할 때는 그룹이 없고, Yes 하면 누구나 토키 방이 열린다 (사전 설문은 대화하기를 누를 때)', async () => {
    const api = await member();
    expect((await api.restore())?.user).not.toHaveProperty('group');
    const room = (await api.swipe(FEMALES[0], true))!;
    expect(room.mode).toBe('persona');
    const { messages } = await api.getRoom(room.id);
    expect(messages.some((m) => m.sender === 'persona')).toBe(true);
    expect(await api.getSurvey(room.id)).toMatchObject({ group: null, eligible: true, due: ['pre'] });
  });

  it('B: 토키와 대화 → 대화하기에서 사전 → 내 실제 메시지 3개 뒤 사후 → 두 사람 합 10개 뒤 후속 (한 번만)', async () => {
    const api = await member();
    const room = (await api.swipe(FEMALES[0], true))!;
    await api.send(room.id, '주말에 뭐 하세요?');
    expect(await api.getSurvey(room.id)).toMatchObject({ group: 'B', due: ['pre'] });
    await expect(api.submitSurvey(room.id, { phase: 'pre', skipped: false, q1: 4 })).rejects.toMatchObject({ code: 'invalid_survey' });
    await api.submitSurvey(room.id, { phase: 'pre', skipped: false, q1: 4, q2: 2, q3: 5 });
    await expect(api.submitSurvey(room.id, { phase: 'post', skipped: false, q1: 2, q2: 4, q3: 5 })).rejects.toMatchObject({ code: 'survey_not_due' });
    await api.switchToReal(room.id);
    // 내가 2개 보냈을 때는 상대 답장이 있어도 아직 사후 설문이 없다
    await api.send(room.id, '실제 메시지 1');
    await api.send(room.id, '실제 메시지 2');
    let st = await api.getSurvey(room.id);
    expect(st.myRealMessageCount).toBe(2);
    expect(st.realMessageCount).toBeGreaterThanOrEqual(POST_MESSAGE_THRESHOLD);
    expect(st.due).toEqual([]);
    await api.send(room.id, '실제 메시지 3');
    st = await api.getSurvey(room.id);
    expect(st.myRealMessageCount).toBe(POST_MESSAGE_THRESHOLD);
    expect(st.due).toEqual(['post']);
    await api.submitSurvey(room.id, { phase: 'post', skipped: false, q1: 2, q2: 4, q3: 5 });
    expect((await api.getSurvey(room.id)).due).toEqual([]);
    await chatUntil(api, room.id, FOLLOWUP_MESSAGE_THRESHOLD);
    expect((await api.getSurvey(room.id)).due).toEqual(['followup']);
    await api.submitSurvey(room.id, { phase: 'followup', skipped: true });
    expect((await api.getSurvey(room.id)).due).toEqual([]);
    await expect(api.submitSurvey(room.id, { phase: 'followup', skipped: false, q4: 3 })).rejects.toMatchObject({ code: 'survey_not_due' });

    const summary = await api.surveySummary('all');
    expect(summary.choice).toEqual({ A: 0, B: 1, undecided: 0 });
    // 사전 Q1 원점수 4 → 역코딩 2
    expect(summary.prePost.B.pre).toEqual({ q1r: { mean: 2, n: 1 }, q2: { mean: 2, n: 1 } });
    expect(summary.prePost.B.post).toEqual({ q1r: { mean: 4, n: 1 }, q2: { mean: 4, n: 1 } });
    expect(summary.responses.find((r) => r.group === 'B' && r.phase === 'followup')).toMatchObject({ total: 1, skipped: 1, skipRate: 1 });
    expect(summary.messages.B.matches).toBe(1);
  });

  it('A: 토키와 대화하지 않고 바로 대화하기 → A (사전·사후 설문, 후속 없음, 토키 이야기 없음)', async () => {
    const api = await member();
    const room = (await api.swipe(FEMALES[0], true))!;
    await api.submitSurvey(room.id, { phase: 'pre', skipped: false, q1: 3, q2: 3 });
    const switched = await api.switchToReal(room.id);
    expect(switched.room.mode).toBe('real');
    expect(await api.getSurvey(room.id)).toMatchObject({ group: 'A', due: [] });
    await chatUntil(api, room.id, FOLLOWUP_MESSAGE_THRESHOLD);
    // 사후 설문은 A도 받는다. 후속 설문은 없다
    expect((await api.getSurvey(room.id)).due).toEqual(['post']);
    await api.submitSurvey(room.id, { phase: 'post', skipped: false, q1: 3, q2: 3, q3: 3 });
    expect((await api.getSurvey(room.id)).due).toEqual([]);
    const replies = (await api.getRoom(room.id)).messages.filter((m) => m.sender === 'partner').map((m) => m.text);
    expect(replies[0]).toContain('프로필 보고 먼저 말 걸어 주셔서');
    const summary = await api.surveySummary('all');
    expect(summary.choice).toEqual({ A: 1, B: 0, undecided: 0 });
    expect(summary.prePost.A.pre.q2).toEqual({ mean: 3, n: 1 });
  });

  it('성별과 상관없이 같은 규칙: 여성 회원도 토키 없이 요청하면 A, 토키와 대화하면 B', async () => {
    const api = new LocalApi({ persona: 0, partner: 0, accept: 0 });
    await api.deleteAll();
    await api.signUp('설문 토끼', '/profiles/F01.webp', '123456', 'female');
    for (const [questionId, text] of ANSWERS) await api.answerOnboarding({ questionId, text });
    const direct = (await api.swipe(MALES[0], true))!;
    const toki = (await api.swipe(MALES[1], true))!;
    expect(await api.getSurvey(direct.id)).toMatchObject({ group: null, eligible: true, due: ['pre'] });
    await api.switchToReal(direct.id);
    expect((await api.getSurvey(direct.id)).group).toBe('A');
    await api.send(toki.id, '안녕하세요');
    expect(await api.getSurvey(toki.id)).toMatchObject({ group: 'B', due: ['pre'] });
    await api.switchToReal(toki.id);
    await chatUntil(api, toki.id, FOLLOWUP_MESSAGE_THRESHOLD);
    expect((await api.getSurvey(toki.id)).due).toEqual(['post', 'followup']);
  });

  it('A로 정해진 뒤 수락을 기다리며 토키와 이야기해도 A로 남고, 사전 설문은 더 받지 않는다', async () => {
    const api = new LocalApi({ persona: 0, partner: 0, accept: 60_000 });
    await api.deleteAll();
    await api.signUp('기다리는 수달', '/profiles/M01.webp', '123456', 'male');
    for (const [questionId, text] of ANSWERS) await api.answerOnboarding({ questionId, text });
    const room = (await api.swipe(FEMALES[0], true))!;
    const { room: waiting } = await api.switchToReal(room.id);
    expect(waiting.mode).toBe('persona');
    await api.send(room.id, '기다리는 동안 토키에게');
    expect(await api.getSurvey(room.id)).toMatchObject({ group: 'A', due: [] });
  });

  it('처음 3번의 매칭에서만 (나간 방도 센다), 나간 방의 메시지 수와 그룹도 집계에 남는다', async () => {
    const api = await member();
    const rooms = [];
    for (const id of FEMALES.slice(0, 4)) rooms.push((await api.swipe(id, true))!);
    await api.send(rooms[0].id, '반가워요');
    await api.leave(rooms[0].id);
    await api.switchToReal(rooms[1].id);
    expect((await api.getSurvey(rooms[1].id)).eligible).toBe(true);
    expect(await api.getSurvey(rooms[3].id)).toMatchObject({ eligible: false, due: [] });
    const summary = await api.surveySummary('all');
    // 나간 방(B, 토키와 대화) 1, 바로 요청한 방(A) 1, 아직 아무것도 안 한 방 2
    expect(summary.choice).toEqual({ A: 1, B: 1, undecided: 2 });
    expect(summary.messages.A.matches).toBe(1);
  });
});

describe('요청을 받은 사람의 설문 (데모 모드: 가상 프로필이 요청해 온 방)', () => {
  /** 토키를 만들고 첫마디를 쓰면 가상 프로필 한 명이 실제 대화를 요청해 온다 */
  async function received() {
    const api = await member();
    await api.setOpener('안녕하세요! 저는 산책을 좋아해요');
    const [request] = await api.listRooms();
    expect(request.role).toBe('partner');
    return { api, roomId: request.id };
  }

  it('B: 요청한 사람의 토키와 대화 → 수락할 때 사전 → 내 실제 메시지 3개 뒤 사후 → 두 사람 합 10개 뒤 후속', async () => {
    const { api, roomId } = await received();
    expect(await api.getSurvey(roomId)).toMatchObject({ role: 'partner', group: null, eligible: true, due: ['pre'] });
    await api.send(roomId, '어떤 분인지 궁금해요');
    expect(await api.getSurvey(roomId)).toMatchObject({ group: 'B', due: ['pre'] });
    await api.submitSurvey(roomId, { phase: 'pre', skipped: false, q1: 4, q2: 2 });
    expect((await api.getSurvey(roomId)).due).toEqual([]);
    await api.acceptReal(roomId);
    await expect(api.submitSurvey(roomId, { phase: 'pre', skipped: false, q1: 4, q2: 2 })).rejects.toMatchObject({ code: 'survey_not_due' });
    await api.send(roomId, '실제 메시지 1');
    await api.send(roomId, '실제 메시지 2');
    expect(await api.getSurvey(roomId)).toMatchObject({ myRealMessageCount: 2, due: [] });
    await api.send(roomId, '실제 메시지 3');
    expect((await api.getSurvey(roomId)).due).toEqual(['post']);
    await api.submitSurvey(roomId, { phase: 'post', skipped: false, q1: 2, q2: 4, q3: 5 });
    await chatUntil(api, roomId, FOLLOWUP_MESSAGE_THRESHOLD);
    expect(await api.getSurvey(roomId)).toMatchObject({ group: 'B', due: ['followup'] });
    await api.submitSurvey(roomId, { phase: 'followup', skipped: false, q4: 5 });
    expect((await api.getSurvey(roomId)).due).toEqual([]);

    // 집계는 역할별로 따로: 받은 사람 쪽에만 들어가고, 토키 대화 횟수는 내가 한 횟수(1회)로 묶는다
    const partner = await api.surveySummary('all', undefined, 'partner');
    expect(partner.choice).toEqual({ A: 0, B: 1, undecided: 0 });
    expect(partner.prePost.B.pre).toEqual({ q1r: { mean: 2, n: 1 }, q2: { mean: 2, n: 1 } });
    expect(partner.prePost.B.post).toEqual({ q1r: { mean: 4, n: 1 }, q2: { mean: 4, n: 1 } });
    expect(partner.followupQ4).toEqual({ mean: 5, n: 1 });
    expect(partner.turnsEffect.buckets[1].q3).toEqual({ mean: 5, n: 1 });
    const initiator = await api.surveySummary('all');
    expect(initiator.choice).toEqual({ A: 0, B: 0, undecided: 0 });
    expect(initiator.responses.every((r) => r.total === 0)).toBe(true);
  });

  it('A: 토키와 대화하지 않고 수락하면 A (사전·사후 설문, 후속 없음). 내가 연 매칭과 따로 센다', async () => {
    const { api, roomId } = await received();
    // 내가 연 매칭 3개를 다 써도 받은 요청은 따로 센다
    for (const id of FEMALES.slice(0, 3)) await api.swipe(id, true);
    expect(await api.getSurvey(roomId)).toMatchObject({ eligible: true, due: ['pre'] });
    await api.submitSurvey(roomId, { phase: 'pre', skipped: false, q1: 5, q2: 1 });
    expect((await api.getSurvey(roomId)).group).toBeNull();
    await api.acceptReal(roomId);
    expect(await api.getSurvey(roomId)).toMatchObject({ group: 'A', due: [] });
    await chatUntil(api, roomId, FOLLOWUP_MESSAGE_THRESHOLD);
    expect((await api.getSurvey(roomId)).due).toEqual(['post']);
    const partner = await api.surveySummary('all', undefined, 'partner');
    expect(partner.choice).toEqual({ A: 1, B: 0, undecided: 0 });
    expect(partner.prePost.A.pre).toEqual({ q1r: { mean: 1, n: 1 }, q2: { mean: 1, n: 1 } });
    expect((await api.surveySummary('all')).choice).toEqual({ A: 0, B: 0, undecided: 3 });
  });

  it('거절한 요청도 받은 요청으로 남는다 (집계의 매칭 수)', async () => {
    const { api, roomId } = await received();
    await api.send(roomId, '어떤 분인지 궁금해요');
    await api.declineReal(roomId);
    expect((await api.surveySummary('all', undefined, 'partner')).choice).toEqual({ A: 0, B: 1, undecided: 0 });
    expect((await api.surveySummary('all')).choice).toEqual({ A: 0, B: 0, undecided: 0 });
  });
});

describe('관리자 집계', () => {
  it('기간 필터: 7일 전보다 오래된 응답은 7일 결과에서 빠진다', () => {
    const now = Date.UTC(2026, 11, 9);
    const day = 24 * 60 * 60 * 1000;
    const row = (createdAt: number, q1: number) => ({
      userId: 'u',
      matchId: String(createdAt),
      group: 'B' as const,
      phase: 'post' as const,
      q1,
      q2: 3,
      q3: 3,
      q4: null,
      skipped: false,
      createdAt,
    });
    const rows = [row(now - 2 * day, 1), row(now - 20 * day, 5), row(now - 60 * day, 5)];
    expect(summarizeSurvey('7d', rows, [], now).postByGroup.B.q1r).toEqual({ mean: 5, n: 1 });
    expect(summarizeSurvey('30d', rows, [], now).postByGroup.B.q1r).toEqual({ mean: 3, n: 2 });
    expect(summarizeSurvey('all', rows, [], now).postByGroup.B.q1r.n).toBe(3);
  });

  it('토키 대화 횟수별 점수: 백엔드와 같은 계산 (A는 0회, B는 1~8회로 묶음, 미정은 뺀다)', () => {
    const now = Date.UTC(2026, 11, 9);
    const row = (matchId: string, q1: number, q2: number, q3: number, group: 'A' | 'B' | null = 'B') => ({
      userId: 'u', matchId, group, phase: 'post' as const, q1, q2, q3, q4: null, skipped: false, createdAt: now,
    });
    const match = (matchId: string, personaTurns: number, group: 'A' | 'B' | null = 'B') => ({ matchId, group, realStarted: true, realMessageCount: 0, personaTurns, createdAt: now });
    const s = summarizeSurvey(
      'all',
      [row('a0', 5, 1, 2, 'A'), row('m1', 4, 2, 3), row('m3', 3, 3, 3), row('m5a', 1, 5, 5), row('m5b', 2, 4, 5), row('u', 1, 5, 5, null)],
      // A가 요청한 뒤 토키와 2번 이야기했어도 0회로 본다
      [match('a0', 2, 'A'), match('m1', 1), match('m3', 3), match('m5a', 5), match('m5b', 5), match('u', 0, null)],
      now,
    );
    expect(s.turnsEffect.buckets[0]).toEqual({ turns: 0, q1r: { mean: 1, n: 1 }, q2: { mean: 1, n: 1 }, q3: { mean: 2, n: 1 } });
    expect(s.turnsEffect.buckets[5]).toEqual({ turns: 5, q1r: { mean: 4.5, n: 2 }, q2: { mean: 4.5, n: 2 }, q3: { mean: 5, n: 2 } });
    expect(s.turnsEffect.trend.n).toBe(5);
    expect(s.turnsEffect.trend.r).toBeGreaterThan(0.9);
    expect(pearson([1, 2, 3], [3, 2, 1])).toBe(-1);
  });

  it('예시 데이터는 늘 같은 결과가 나오고, 규칙(단계별 문항)을 지킨다', () => {
    const a = sampleSurveyData(0);
    const b = sampleSurveyData(0);
    expect(a).toEqual(b);
    const countOf = new Map(a.matches.map((m) => [m.matchId, m.realMessageCount]));
    for (const r of a.rows) {
      if (r.skipped) expect([r.q1, r.q2, r.q3, r.q4]).toEqual([null, null, null, null]);
      // 후속 설문은 B 매칭만, 그룹이 미정인 매칭(아직 대화하기 전)은 설문이 없다
      if (r.group === 'A') expect(r.phase).not.toBe('followup');
      expect(r.group).not.toBeNull();
      // 사후 설문은 내 메시지 3개 이상(주고받은 6개 이상), 후속은 두 사람 합 10개 이상
      if (r.phase === 'post') expect(countOf.get(r.matchId)).toBeGreaterThanOrEqual(POST_MESSAGE_THRESHOLD * 2);
      if (r.phase === 'followup') expect(countOf.get(r.matchId)).toBeGreaterThanOrEqual(FOLLOWUP_MESSAGE_THRESHOLD);
    }
    // A 매칭은 토키와 대화하지 않았다 (0회), B 매칭은 1회 이상
    for (const m of a.matches) {
      if (m.group === 'A') expect(m.personaTurns).toBe(0);
      if (m.group === 'B') expect(m.personaTurns).toBeGreaterThan(0);
    }
  });

  it('예시 데이터는 역할마다 따로 만든다 (받은 사람: 토키 없이 수락한 A는 모두 실제 대화가 시작됐다)', () => {
    const initiator = sampleSurveyData(0);
    const partner = sampleSurveyData(0, 'partner');
    expect(partner).toEqual(sampleSurveyData(0, 'partner'));
    expect(partner.matches.map((m) => m.matchId)).not.toEqual(initiator.matches.map((m) => m.matchId));
    expect(partner.matches.filter((m) => m.group === 'A').every((m) => m.realStarted && m.personaTurns === 0)).toBe(true);
    const s = summarizeSurvey('all', partner.rows, partner.matches, 0);
    expect(s.choice.A + s.choice.B + s.choice.undecided).toBe(partner.matches.length);
    expect(s.choice.A).toBeGreaterThan(0);
    expect(s.choice.B).toBeGreaterThan(0);
  });
});
