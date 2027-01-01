import { describe, expect, it } from 'vitest';
import { formatPercent, onboardingProgress } from '@/bfive/lib/onboardingProgress';

describe('가입 질문 학습 정도', () => {
  it('대표 질문 하나가 마무리될 때마다 1/6칸씩 찬다', () => {
    expect(formatPercent(onboardingProgress(0, false, 6))).toBe('0%');
    expect(formatPercent(onboardingProgress(1, false, 6))).toBe('16.7%');
    expect(formatPercent(onboardingProgress(3, false, 6))).toBe('50%');
    expect(formatPercent(onboardingProgress(6, false, 6))).toBe('100%');
  });

  it('꼬리 질문 중에는 그 칸의 일부만 채우고, 답하면 칸을 다 채운다 (되돌아가지 않는다)', () => {
    const asked = onboardingProgress(1, true, 6); // 1번에 답했고 꼬리 질문 대기
    const settled = onboardingProgress(1, false, 6); // 꼬리 질문에 답함
    expect(formatPercent(asked)).toBe('6.7%');
    expect(asked).toBeGreaterThan(onboardingProgress(0, false, 6));
    expect(settled).toBeGreaterThan(asked);
    expect(formatPercent(onboardingProgress(3, true, 6))).toBe('40%');
  });
});
