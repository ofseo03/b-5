import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Api } from '@/bfive/api';
import { summarizeSurvey } from '@/bfive/lib/survey';
import { AdminSurvey } from '@/bfive/screens/AdminSurvey';

function fakeApi() {
  return {
    mode: 'remote',
    surveySummary: vi.fn(async () => summarizeSurvey('all', [], [])),
    adminReports: vi.fn(async () => ({
      items: [{
        id: 'report-1',
        createdAt: Date.parse('2026-12-16T00:00:00Z'),
        reason: 'abuse',
        detail: '신고 상세 내용',
        status: 'open',
        reporterNickname: '신고자',
        targetNickname: '신고대상',
        roomId: null,
      }],
      nextCursor: null,
      total: 1,
    })),
    adminModeration: vi.fn(async () => ({
      items: [{
        id: '2',
        createdAt: Date.parse('2026-12-16T00:00:00Z'),
        userNickname: '사용자',
        roomId: null,
        messageId: '20',
        source: 'message',
        categories: ['harassment'],
        messageBody: '감지된 메시지 원문',
      }],
      nextCursor: null,
      total: 1,
    })),
  } as unknown as Api;
}

describe('관리자 안전 기록 보기', () => {
  it('비밀번호 확인 뒤 신고와 자동 감지 버튼으로 각 기록을 연다', async () => {
    const api = fakeApi();
    render(<AdminSurvey api={api} onExit={() => {}} />);

    fireEvent.change(screen.getByLabelText('비밀번호'), { target: { value: 'admin-password' } });
    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    const reportsButton = await screen.findByRole('button', { name: '신고 내역' });

    fireEvent.click(reportsButton);
    expect(await screen.findByText('신고 상세 내용')).toBeInTheDocument();
    expect(screen.getByText('욕설·불쾌한 말')).toBeInTheDocument();
    expect(screen.getByText('확인 전')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '자동 감지' }));
    expect(await screen.findByText('감지된 메시지 원문')).toBeInTheDocument();
    expect(screen.getByText('괴롭힘')).toBeInTheDocument();
    expect(screen.getByText('자동 감지', { selector: '.admin-record__status' })).toBeInTheDocument();
  });
});
