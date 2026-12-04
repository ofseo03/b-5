import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { TokenSigner } from '../src/auth.js';
import { icebreakers, MAX_ICEBREAKERS } from '../src/domain/icebreakers.js';
import { MOCK_PROFILES } from '../src/domain/mockProfiles.js';
import { detectPersonalInfo, hasAssertiveLabel, isCounselingQuestion } from '../src/domain/safety.js';
import { MockPersonaEngine } from '../src/persona/engine.js';
import { BFiveService } from '../src/service.js';
import { MemoryStore } from '../src/store/memoryStore.js';
import { HONG, makeCardWriter, onboard } from './helpers.js';

const card = (hobbies: string[], values: string[] = []) => ({ hobbies, values, personality: ['차분한 편'], tone: '다정한 말투', ideal: '' });

describe('첫 마디 추천 규칙', () => {
  it('모든 가상 프로필 조합에서 3개, 평가·상담·개인정보·만남 요구·단정 표현이 없다', () => {
    for (const a of MOCK_PROFILES) {
      for (const b of MOCK_PROFILES) {
        const lines = icebreakers(a.persona, b.persona);
        expect(lines).toHaveLength(MAX_ICEBREAKERS);
        expect(new Set(lines).size).toBe(lines.length);
        for (const line of lines) {
          expect(isCounselingQuestion(line)).toBe(false);
          expect(detectPersonalInfo(line)).toEqual([]);
          expect(hasAssertiveLabel(line)).toBe(false);
          expect(line).not.toMatch(/(연락처|번호|카톡|인스타|주소|어디 살|만나|만날|나이|직장|학교)/);
        }
      }
    }
  });

  it('겹치는 취미를 먼저, 그다음 상대 취미, 마지막은 취미가 아닌 질문', () => {
    const lines = icebreakers(card(['카페 탐방', '게임']), card(['여행', '카페 탐방', '독서'], ['유머']));
    expect(lines[0]).toMatch(/^저도 카페 탐방 좋아해요!/);
    expect(lines[1]).toMatch('여행지');
    expect(lines[2]).toMatch('웃었던');
  });

  it('묶인 라벨은 낱개로 비교하고, 실제로 겹치는 쪽을 말한다', () => {
    const lines = icebreakers(card(['산책']), card(['운동·산책', '독서']));
    expect(lines[0]).toMatch(/^저도 산책 좋아해요!/);
    expect(icebreakers(card(['홈카페']), card(['카페 탐방']))[0]).not.toMatch(/^저도 /);
  });

  it('직접 적은 취미에도 자연스러운 질문을 만든다', () => {
    expect(icebreakers(null, card(['보드게임']))[0]).toBe('보드게임 좋아하신다고 봤어요! 어떻게 시작하게 됐어요?');
  });
});

describe('첫 마디 추천 API', () => {
  it('내 방에서만 받을 수 있다', async () => {
    const app = createApp(new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter(), { mockReplyDelayMs: 0 }), new TokenSigner('t'));
    const me = await onboard(app, '산책하는 수달');
    const stranger = await onboard(app, '지나가는 곰');
    const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true }).expect(201);
    const res = await request(app).get(`/api/rooms/${body.room.id}/icebreakers`).set(me.auth).expect(200);
    expect(res.body.items).toHaveLength(MAX_ICEBREAKERS);
    await request(app).get(`/api/rooms/${body.room.id}/icebreakers`).set(stranger.auth).expect(404);
  });

  it('실제 대화로 넘어간 방에서는 추천하지 않는다', async () => {
    const app = createApp(new BFiveService(new MemoryStore(), new MockPersonaEngine(), makeCardWriter(), { mockReplyDelayMs: 0 }), new TokenSigner('t'));
    const me = await onboard(app, '산책하는 수달');
    const { body } = await request(app).post('/api/swipes').set(me.auth).send({ targetId: HONG, liked: true }).expect(201);
    // 가상 프로필 상대는 요청하면 곧바로 실제 대화가 시작된다
    const switched = await request(app).post(`/api/rooms/${body.room.id}/switch`).set(me.auth).expect(200);
    expect(switched.body.room.mode).toBe('real');
    const res = await request(app).get(`/api/rooms/${body.room.id}/icebreakers`).set(me.auth).expect(200);
    expect(res.body.items).toEqual([]);
  });
});
