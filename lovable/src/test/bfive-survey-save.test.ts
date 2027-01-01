import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/bfive/api/types';
import type { SurveyAnswer, SurveyStatus } from '@/bfive/lib/survey';
import { saveSurvey } from '@/bfive/lib/surveySave';

const ANSWER: SurveyAnswer = { phase: 'post', skipped: false, q1: 2, q2: 4, q3: 5 };
const STATUS: SurveyStatus = { role: "initiator", group: 'A', eligible: true, due: [], realMessageCount: 0, myRealMessageCount: 0 };

describe('설문 응답 저장 (saveSurvey)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('저장되면 한 번만 보낸다', async () => {
    const submitSurvey = vi.fn(async () => STATUS);
    await saveSurvey({ submitSurvey }, 'r1', ANSWER, [10, 20]);
    await vi.advanceTimersByTimeAsync(100);
    expect(submitSurvey).toHaveBeenCalledTimes(1);
    expect(submitSurvey).toHaveBeenCalledWith('r1', ANSWER);
  });

  it('연결 문제로 실패해도 진행은 막지 않고, 뒤에서 다시 보내 저장한다', async () => {
    const submitSurvey = vi
      .fn<(roomId: string, answer: SurveyAnswer) => Promise<SurveyStatus>>()
      .mockRejectedValueOnce(new ApiError(0, 'network', '연결이 불안정해요.'))
      .mockRejectedValueOnce(new ApiError(503, 'error', '잠시 후 다시 시도해 주세요.'))
      .mockResolvedValue(STATUS);
    // 첫 시도가 끝나면 바로 돌아온다 (다음 화면으로 넘어갈 수 있다)
    await saveSurvey({ submitSurvey }, 'r1', ANSWER, [10, 20, 30]);
    expect(submitSurvey).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10);
    expect(submitSurvey).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(20);
    expect(submitSurvey).toHaveBeenCalledTimes(3);
    // 저장된 뒤에는 더 보내지 않는다
    await vi.advanceTimersByTimeAsync(100);
    expect(submitSurvey).toHaveBeenCalledTimes(3);
  });

  it('이미 답했거나 지금 받을 수 없는 설문(409)은 다시 보내지 않는다', async () => {
    const submitSurvey = vi.fn(async (): Promise<SurveyStatus> => {
      throw new ApiError(409, 'survey_not_due', '이미 답한 설문이에요.');
    });
    await saveSurvey({ submitSurvey }, 'r1', ANSWER, [10, 20]);
    await vi.advanceTimersByTimeAsync(100);
    expect(submitSurvey).toHaveBeenCalledTimes(1);
  });

  it('계속 실패하면 정해진 횟수만 다시 보내고 멈춘다', async () => {
    const submitSurvey = vi.fn(async (): Promise<SurveyStatus> => {
      throw new ApiError(0, 'network', '연결이 불안정해요.');
    });
    await saveSurvey({ submitSurvey }, 'r1', ANSWER, [10, 20]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(submitSurvey).toHaveBeenCalledTimes(3);
  });
});
