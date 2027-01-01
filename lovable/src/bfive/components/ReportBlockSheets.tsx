import { useEffect, useState } from 'react';
import type { Api, PublicProfile } from '../api';
import { REPORT_DETAIL_MAX, REPORT_REASONS, type ReportReason } from '../data/reportReasons';
import { Notice, Sheet } from './ui';

/**
 * 신고·차단 시트 (대화방과 둘러보기에서 같이 쓴다).
 * 신고하면 차단도 함께 되고, 상대에게는 알리지 않는다.
 */
export function ReportBlockSheets({
  api,
  open,
  profile,
  roomId,
  onClose,
  onDone,
}: {
  api: Api;
  open: 'report' | 'block' | null;
  profile: Pick<PublicProfile, 'id' | 'nickname'>;
  /** 대화방에서 열었을 때만. 신고 근거로 남는다 */
  roomId?: string;
  onClose: () => void;
  /** 처리된 뒤 보여 줄 문구와 함께 */
  onDone: (message: string) => void;
}) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [detail, setDetail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // 열 때마다 새로 시작한다
  useEffect(() => {
    if (!open) return;
    setReason(null);
    setDetail('');
    setError(null);
  }, [open]);

  const submit = async (kind: 'report' | 'block') => {
    setError(null);
    setPending(true);
    try {
      if (kind === 'report') {
        if (!reason) return;
        await api.report({ targetId: profile.id, ...(roomId ? { roomId } : {}), reason, detail: detail.trim() });
      } else {
        await api.block(profile.id);
      }
      onDone(
        kind === 'report'
          ? `신고를 접수했어요. ${profile.nickname} 님은 차단되어 더 이상 서로 보이지 않아요.`
          : `${profile.nickname} 님을 차단했어요. 더 이상 서로 보이지 않아요.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <Sheet open={open === 'block'} title={`${profile.nickname} 님을 차단할까요?`} onClose={onClose}>
        <ul className="plain-list">
          {roomId && <li>이 대화방이 닫혀요.</li>}
          <li>서로 추천에 다시 나오지 않아요. 내 카드 탭에서 언제든 풀 수 있어요.</li>
          <li>상대에게는 차단했다고 알리지 않아요.</li>
        </ul>
        {error && <Notice tone="warn">{error}</Notice>}
        <div className="bottom-actions bottom-actions--stack">
          <button className="btn btn--danger btn--block" onClick={() => void submit('block')} disabled={pending}>
            차단하기
          </button>
          <button className="btn btn--ghost btn--block" onClick={onClose}>
            취소
          </button>
        </div>
      </Sheet>

      <Sheet open={open === 'report'} title={`${profile.nickname} 님 신고하기`} onClose={onClose}>
        <p className="muted small">어떤 점이 문제였나요? 신고하면 이 상대는 차단되고, 상대에게는 알리지 않아요.</p>
        <div className="choices" role="radiogroup" aria-label="신고 사유">
          {REPORT_REASONS.map((r) => (
            <button
              key={r.id}
              type="button"
              role="radio"
              aria-checked={reason === r.id}
              className={`choice${reason === r.id ? ' is-selected' : ''}`}
              onClick={() => setReason(r.id)}
            >
              {r.label}
            </button>
          ))}
        </div>
        <label className="field">
          <span className="field__label">자세한 내용 (선택)</span>
          <textarea
            className="input textarea"
            rows={3}
            maxLength={REPORT_DETAIL_MAX}
            value={detail}
            placeholder="있었던 일을 짧게 적어 주세요"
            onChange={(e) => setDetail(e.target.value)}
          />
          <span className="field__help">
            {detail.length}/{REPORT_DETAIL_MAX}
            {roomId ? ' · 이 대화방의 대화가 함께 검토될 수 있어요' : ''}
          </span>
        </label>
        {error && <Notice tone="warn">{error}</Notice>}
        <div className="bottom-actions bottom-actions--stack">
          <button className="btn btn--danger btn--block" onClick={() => void submit('report')} disabled={!reason || pending}>
            신고하고 차단하기
          </button>
          <button className="btn btn--ghost btn--block" onClick={onClose}>
            취소
          </button>
        </div>
      </Sheet>
    </>
  );
}
