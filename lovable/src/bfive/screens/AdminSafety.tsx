import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, type AdminCursor, type AdminModerationRecord, type AdminReportRecord, type Api } from '../api';
import { REPORT_REASONS } from '../data/reportReasons';

export type AdminSafetyKind = 'reports' | 'moderation';
type SafetyRecord = AdminReportRecord | AdminModerationRecord;

const timeFormat = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const SOURCE_LABELS: Record<string, string> = {
  message: '대화 메시지',
  opener: '토키 첫마디',
  intro: '상태 메시지',
};

const CATEGORY_LABELS: Record<string, string> = {
  sexual: '성적인 내용',
  'sexual/minors': '미성년자 성적인 내용',
  harassment: '괴롭힘',
  'harassment/threatening': '위협적 괴롭힘',
  hate: '혐오',
  'hate/threatening': '위협적 혐오',
  violence: '폭력',
  'violence/graphic': '노골적 폭력',
  'self-harm': '자해',
  'self-harm/intent': '자해 의도',
  'self-harm/instructions': '자해 방법',
  illicit: '불법 행위',
  'illicit/violent': '불법 폭력 행위',
};

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : '기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';
}

function reasonLabel(id: string): string {
  return REPORT_REASONS.find((reason) => reason.id === id)?.label ?? id;
}

function statusLabel(status: string): string {
  if (status === 'open') return '확인 전';
  if (status === 'resolved') return '처리 완료';
  if (status === 'dismissed') return '반려';
  return status;
}

function roomLabel(roomId: string | null): string {
  return roomId ? `대화방 ${roomId.slice(0, 8)}` : '대화방 정보 없음';
}

export function AdminSafety({
  api,
  kind,
  password,
  onLocked,
}: {
  api: Api;
  kind: AdminSafetyKind;
  password: string;
  onLocked: (message: string) => void;
}) {
  const [records, setRecords] = useState<SafetyRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<AdminCursor | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSeq = useRef(0);

  const load = useCallback(
    async (cursor: AdminCursor | null, append: boolean) => {
      const seq = ++requestSeq.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const page = kind === 'reports' ? await api.adminReports(password, cursor) : await api.adminModeration(password, cursor);
        if (seq !== requestSeq.current) return;
        setRecords((current) => (append ? [...current, ...page.items] : page.items));
        setNextCursor(page.nextCursor);
        setTotal(page.total);
      } catch (err) {
        if (seq !== requestSeq.current) return;
        if (err instanceof ApiError && (err.status === 403 || err.status === 429)) onLocked(errorMessage(err));
        else setError(errorMessage(err));
      } finally {
        if (seq === requestSeq.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [api, kind, onLocked, password],
  );

  useEffect(() => {
    void load(null, false);
    return () => {
      requestSeq.current++;
    };
  }, [load]);

  const title = kind === 'reports' ? '신고 내역' : '자동 감지 기록';
  return (
    <section className="admin-safety" aria-label={title}>
      <div className="admin-safety__toolbar">
        <p className="admin-safety__count">총 {total}건 · 최신순</p>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load(null, false)} disabled={loading || loadingMore}>
          {loading && records.length > 0 ? '새로고치는 중…' : '새로고침'}
        </button>
      </div>
      <p className="admin__source">
        {kind === 'reports'
          ? '신고 사유와 상세 내용, 신고자와 신고 대상을 확인해요.'
          : '자동 검사에서 감지된 기록이에요. 대화 메시지는 감지된 해당 메시지만 보여 줘요.'}
      </p>
      {error && (
        <div className="admin-safety__error" role="alert">
          <p>{error}</p>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load(null, false)}>
            다시 시도
          </button>
        </div>
      )}
      {loading && records.length === 0 ? (
        <p className="admin__empty" role="status">기록을 불러오는 중…</p>
      ) : records.length === 0 && !error ? (
        <div className="admin-card admin-safety__empty">
          <p>{kind === 'reports' ? '아직 접수된 신고가 없어요.' : '아직 자동 감지 기록이 없어요.'}</p>
        </div>
      ) : (
        <div className="admin-safety__list">
          {records.map((record) =>
            kind === 'reports' ? (
              <ReportCard key={record.id} record={record as AdminReportRecord} />
            ) : (
              <ModerationCard key={record.id} record={record as AdminModerationRecord} />
            ),
          )}
        </div>
      )}
      {nextCursor && (
        <button type="button" className="btn btn--ghost btn--block" onClick={() => void load(nextCursor, true)} disabled={loadingMore}>
          {loadingMore ? '이전 기록을 불러오는 중…' : '이전 기록 50개 더 보기'}
        </button>
      )}
    </section>
  );
}

function ReportCard({ record }: { record: AdminReportRecord }) {
  return (
    <article className="admin-card admin-record">
      <div className="admin-record__head">
        <h2 className="admin-record__title">{reasonLabel(record.reason)}</h2>
        <span className={`admin-record__status${record.status === 'open' ? ' is-open' : ''}`}>{statusLabel(record.status)}</span>
      </div>
      <p className="admin-record__meta">
        {timeFormat.format(record.createdAt)} · {record.reporterNickname} → {record.targetNickname}
      </p>
      {record.detail ? <p className="admin-record__body">{record.detail}</p> : <p className="admin-record__muted">상세 내용 없음</p>}
      <p className="admin-record__foot">{roomLabel(record.roomId)}</p>
    </article>
  );
}

function ModerationCard({ record }: { record: AdminModerationRecord }) {
  return (
    <article className="admin-card admin-record">
      <div className="admin-record__head">
        <h2 className="admin-record__title">{SOURCE_LABELS[record.source] ?? record.source}</h2>
        <span className="admin-record__status is-open">자동 감지</span>
      </div>
      <p className="admin-record__meta">
        {timeFormat.format(record.createdAt)} · {record.userNickname}
      </p>
      <ul className="admin-record__tags" aria-label="감지 분류">
        {record.categories.map((category) => (
          <li key={category}>{CATEGORY_LABELS[category] ?? category}</li>
        ))}
      </ul>
      {record.messageBody ? (
        <div className="admin-record__message">
          <span>감지된 메시지</span>
          <p>{record.messageBody}</p>
        </div>
      ) : (
        <p className="admin-record__muted">
          {record.messageId ? '원문 메시지를 찾을 수 없어요.' : '이 출처는 원문을 따로 저장하지 않아요.'}
        </p>
      )}
      <p className="admin-record__foot">{roomLabel(record.roomId)}</p>
    </article>
  );
}
