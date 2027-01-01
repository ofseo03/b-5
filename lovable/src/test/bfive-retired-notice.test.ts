import { describe, expect, it } from 'vitest';
import { isRetiredNotice, type MessageRow } from '@/server/bfive/helpers';

const row = (over: Partial<MessageRow>): MessageRow => ({
  id: 1,
  room_id: 'r',
  sender_type: 'user',
  sender_user_id: 'a',
  persona_user_id: null,
  phase: 'persona',
  kind: null,
  audience_id: null,
  body: '안녕',
  created_at: '2026-12-15T00:00:00Z',
  ...over,
});

const TOKI_NOTICE =
  "지금은 상대의 AI 토키와 대화 중이에요. AI 토키는 실제 상대와 다를 수 있어요. 이 대화는 '대화하기'로 실제 대화를 요청하기 전까지 상대에게 보이지 않아요. 내가 쓴 말에서 드러난 내 이야기는 내 토키가 배워요.";
const REQUEST_NOTICE =
  '정하기 전에 요청한 상대의 AI 토키와 이야기해 볼 수 있어요. AI 토키는 실제 상대와 다를 수 있어요. 이 대화는 내가 수락하기 전까지 상대에게 보이지 않아요. 내가 쓴 말에서 드러난 내 이야기는 내 토키가 배워요.';

describe('지운 토키 안내 기록', () => {
  it('두 안내 기록은 어느 대화방에서나 불러오지 않는다', () => {
    expect(isRetiredNotice(row({ sender_type: 'system', body: TOKI_NOTICE }))).toBe(true);
    expect(isRetiredNotice(row({ sender_type: 'system', body: REQUEST_NOTICE }))).toBe(true);
  });

  it('사람이 같은 문장을 보내면 지우지 않는다', () => {
    expect(isRetiredNotice(row({ body: TOKI_NOTICE }))).toBe(false);
    expect(isRetiredNotice(row({ sender_type: 'persona', body: REQUEST_NOTICE }))).toBe(false);
  });

  it('다른 시스템 안내와 토키 첫마디는 그대로 남긴다', () => {
    expect(isRetiredNotice(row({ sender_type: 'system', body: '실제 대화로 전환됐어요' }))).toBe(false);
    expect(isRetiredNotice(row({ sender_type: 'persona', body: '안녕하세요! 만나서 반가워요' }))).toBe(false);
  });
});
