import { afterEach, describe, expect, it, vi } from 'vitest';

const fixtures = vi.hoisted(() => ({
  rows: {} as Record<string, unknown[]>,
  totals: {} as Record<string, number>,
  calls: [] as { table: string; method: string; args: unknown[] }[],
  tables: [] as string[],
}));

vi.mock('@/server/bfive/helpers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/server/bfive/helpers')>();
  return {
    ...actual,
    requireUser: async () => ({ id: 'admin-user' }),
    getDb: async () => ({
      from: (table: string) => {
        fixtures.tables.push(table);
        const q: Record<string, unknown> = {};
        let countRequested = false;
        for (const method of ['select', 'order', 'limit', 'or', 'in']) {
          q[method] = (...args: unknown[]) => {
            if (method === 'select') countRequested = Boolean((args[1] as { head?: boolean } | undefined)?.head);
            fixtures.calls.push({ table, method, args });
            return q;
          };
        }
        q['then'] = (resolve: (value: unknown) => unknown) => Promise.resolve({
          data: countRequested ? null : fixtures.rows[table] ?? [],
          error: null,
          count: countRequested ? fixtures.totals[table] ?? 0 : null,
        }).then(resolve);
        return q;
      },
    }),
  };
});

import { adminModeration, adminReports } from '@/server/bfive/adminRecords';

const reportRow = (index: number) => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  created_at: new Date(Date.UTC(2026, 11, 16, 0, 0, 0, -index)).toISOString(),
  reason: 'abuse',
  detail: `신고 ${index}`,
  status: 'open',
  reporter_id: 'reporter',
  target_id: 'target',
  room_id: null,
});

afterEach(() => {
  vi.unstubAllEnvs();
  fixtures.rows = {};
  fixtures.totals = {};
  fixtures.calls = [];
  fixtures.tables = [];
});

describe('관리자 안전 기록', () => {
  it('잘못된 관리자 비밀번호는 데이터베이스를 읽기 전에 거부한다', async () => {
    vi.stubEnv('ADMIN_PASSWORD', 'right-password');
    await expect(adminReports('token', 'wrong-password')).rejects.toMatchObject({ status: 403 });
    expect(fixtures.tables).toEqual([]);
  });

  it('신고는 50건씩 읽고 생성 시각과 id로 다음 페이지를 이어 간다', async () => {
    vi.stubEnv('ADMIN_PASSWORD', 'right-password');
    fixtures.rows['reports'] = Array.from({ length: 51 }, (_, index) => reportRow(index + 1));
    fixtures.rows['users'] = [
      { id: 'reporter', nickname: '신고자' },
      { id: 'target', nickname: '신고대상' },
    ];
    fixtures.totals['reports'] = 51;

    const first = await adminReports('token', 'right-password');
    expect(first.items).toHaveLength(50);
    expect(first.items[0]).toMatchObject({ reporterNickname: '신고자', targetNickname: '신고대상', reason: 'abuse' });
    expect(first.total).toBe(51);
    expect(first.nextCursor).toEqual({ createdAt: reportRow(50).created_at, id: reportRow(50).id });

    await adminReports('token', 'right-password', first.nextCursor);
    const cursorCall = fixtures.calls.find((call) => call.table === 'reports' && call.method === 'or');
    expect(cursorCall?.args[0]).toContain('created_at.lt.');
    expect(cursorCall?.args[0]).toContain(`id.lt.${reportRow(50).id}`);
  });

  it('자동 감지는 연결된 해당 메시지 원문만 읽고 첫마디의 원문은 만들지 않는다', async () => {
    vi.stubEnv('ADMIN_PASSWORD', 'right-password');
    fixtures.rows['moderation_flags'] = [
      { id: 2, created_at: '2026-12-16T00:00:02.000Z', user_id: 'user-1', room_id: 'room-1', message_id: 20, source: 'message', categories: ['harassment'] },
      { id: 1, created_at: '2026-12-16T00:00:01.000Z', user_id: 'user-1', room_id: null, message_id: null, source: 'opener', categories: ['sexual'] },
    ];
    fixtures.rows['users'] = [{ id: 'user-1', nickname: '사용자' }];
    fixtures.rows['messages'] = [{ id: 20, body: '감지된 메시지 원문' }];
    fixtures.totals['moderation_flags'] = 2;

    const page = await adminModeration('token', 'right-password');
    expect(page.items).toEqual([
      expect.objectContaining({ id: '2', messageBody: '감지된 메시지 원문', userNickname: '사용자' }),
      expect.objectContaining({ id: '1', messageBody: null, source: 'opener' }),
    ]);
    expect(fixtures.calls.find((call) => call.table === 'messages' && call.method === 'in')?.args[1]).toEqual([20]);
  });
});
