import { ApiError, type Api } from '../api/types';
import type { SurveyAnswer } from './survey';

/** 저장을 다시 보내는 간격(ms). 잠깐의 연결 문제로 응답이 빠지지 않게 뒤에서 몇 번 더 보낸다 */
export const SURVEY_RETRY_DELAYS = [2000, 5000, 15000];

/**
 * 다시 보내 볼 만한 실패인지: 연결 문제(0)·잠깐의 제한(429)·서버 오류(5xx).
 * 규칙에 걸린 실패(이미 답함·지금은 받을 수 없음 등 4xx)는 다시 보내도 결과가 같다.
 */
function retryable(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true;
  return err.status === 0 || err.status === 429 || err.status >= 500;
}

/**
 * 설문 응답 저장. 첫 시도가 끝나면(성공이든 실패든) 돌아오므로 설문 때문에 다음 화면이 막히지 않는다.
 * 첫 시도가 연결 문제 등으로 실패하면 뒤에서 조용히 몇 번 더 보낸다 (실험 자료에 빈칸이 생기지 않게).
 * 응답만 놓치고 실제로는 저장된 경우, 다시 보낸 요청은 서버가 '이미 답한 설문'(409)으로 거절하므로 두 번 저장되지 않는다.
 */
export async function saveSurvey(
  api: Pick<Api, 'submitSurvey'>,
  roomId: string,
  answer: SurveyAnswer,
  delays: readonly number[] = SURVEY_RETRY_DELAYS,
): Promise<void> {
  try {
    await api.submitSurvey(roomId, answer);
    return;
  } catch (err) {
    if (!retryable(err)) return;
  }
  void (async () => {
    for (const delay of delays) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        await api.submitSurvey(roomId, answer);
        return;
      } catch (err) {
        if (!retryable(err)) return;
      }
    }
  })();
}
