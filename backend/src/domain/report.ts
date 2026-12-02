/** 신고 사유 (DB reports.reason CHECK와 같은 목록) */
export const REPORT_REASONS = [
  { id: 'abuse', label: '욕설·불쾌한 말' },
  { id: 'sexual', label: '성적인 말이나 요구' },
  { id: 'personal_info', label: '연락처·개인정보를 계속 요구' },
  { id: 'money', label: '금전 요구·홍보·외부 링크' },
  { id: 'fake', label: '가짜 프로필·사칭' },
  { id: 'other', label: '기타' },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]['id'];

export const REPORT_DETAIL_MAX = 300;

export function isReportReason(value: string): value is ReportReason {
  return REPORT_REASONS.some((r) => r.id === value);
}
