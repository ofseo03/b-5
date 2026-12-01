import type { ReactNode } from "react";

export function Spinner({ small, label = "불러오는 중" }: { small?: boolean; label?: string }) {
  return <span className={`spinner ${small ? "spinner--sm" : ""}`} role="status" aria-label={label} />;
}

export function Loading({ text = "불러오는 중이에요" }: { text?: string }) {
  return (
    <div className="center-fill">
      <Spinner />
      <p className="muted small">{text}</p>
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="empty">
      <div className="empty__icon" aria-hidden>
        😥
      </div>
      <p className="empty__title">{message}</p>
      {onRetry ? (
        <button type="button" className="btn btn--ghost btn--sm" onClick={onRetry}>
          다시 시도
        </button>
      ) : null}
    </div>
  );
}

export function EmptyState({ icon, title, children, action }: { icon: string; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty__icon" aria-hidden>
        {icon}
      </div>
      <p className="empty__title">{title}</p>
      {children ? <div className="small">{children}</div> : null}
      {action}
    </div>
  );
}

export function ProgressBar({ value, persona, label }: { value: number; persona?: boolean; label?: string }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <div className={`progress ${persona ? "progress--persona" : ""}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={label}>
      <div className="progress__bar" style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Badge({ tone, children }: { tone?: "persona" | "primary" | "success" | "warning" | "danger"; children: ReactNode }) {
  return <span className={`badge ${tone ? `badge--${tone}` : ""}`}>{children}</span>;
}

export function AiBadge({ mine }: { mine?: boolean }) {
  return <Badge tone="persona">🤖 {mine ? "내 AI 페르소나" : "AI 페르소나"}</Badge>;
}

export function Chips({ items, tone }: { items: string[]; tone?: "accent" | "mint" }) {
  if (!items.length) return null;
  return (
    <div className="chips">
      {items.map((item) => (
        <span key={item} className={`chip ${tone ? `chip--${tone}` : ""}`}>
          {item}
        </span>
      ))}
    </div>
  );
}

export function Notice({ tone = "warning", icon = "💡", children }: { tone?: "warning" | "info" | "persona"; icon?: string; children: ReactNode }) {
  return (
    <div className={`notice ${tone !== "warning" ? `notice--${tone}` : ""}`}>
      <span aria-hidden>{icon}</span>
      <div>{children}</div>
    </div>
  );
}
