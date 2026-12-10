/** 꼬리 질문으로 넘어갈 때 그 질문 칸에서 먼저 채우는 비율 (1/6칸의 40% ≈ 6.7%) */
export const FOLLOW_UP_PARTIAL = 0.4;

/**
 * 가입 질문 학습 정도(0~100).
 * 대표 질문 하나가 마무리될 때마다 한 칸(100/질문 수)씩 찬다.
 * 꼬리 질문으로 넘어가면 그 칸의 일부만 먼저 채우고, 꼬리 질문에 답하면 나머지를 채운다.
 * @param mainAnswered 답을 보낸 대표 질문 수 (꼬리 질문 대기 중인 질문 포함)
 * @param inFollowUp 지금 꼬리 질문에 답할 차례인지
 */
export function onboardingProgress(mainAnswered: number, inFollowUp: boolean, total: number): number {
  if (total <= 0) return 0;
  const settled = Math.max(mainAnswered - (inFollowUp ? 1 : 0), 0);
  const value = ((settled + (inFollowUp ? FOLLOW_UP_PARTIAL : 0)) / total) * 100;
  return Math.min(Math.max(value, 0), 100);
}

/** 16.666… → "16.7%", 50 → "50%" */
export const formatPercent = (n: number) => `${Number(n.toFixed(1))}%`;
