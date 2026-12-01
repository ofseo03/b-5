// 날짜·문구 표시 도우미

export function parseDate(iso: string): Date {
  return new Date(iso);
}

/** 대화 목록용: 오늘이면 '오후 3:20', 어제면 '어제', 그 외 '11월 24일' */
export function formatListTime(iso: string): string {
  const d = parseDate(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return "어제";
  return d.toLocaleDateString("ko-KR", { month: "long", day: "numeric" });
}

export function formatTime(iso: string): string {
  return parseDate(iso).toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
}

/** 대화방 상태 이름 (백엔드 room.mode: persona → 페르소나 대화, real → 실제 대화) */
export const STATUS_LABEL: Record<string, string> = {
  persona: "AI 페르소나와 대화 중",
  active: "실제 대화 중",
};

export function ellipsis(text: string, max = 40): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}
