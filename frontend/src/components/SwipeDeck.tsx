import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";

interface Props<T> {
  items: T[];
  getKey: (item: T) => string | number;
  renderCard: (item: T) => ReactNode;
  onDecide: (item: T, decision: "yes" | "no") => void;
  disabled?: boolean;
}

const THRESHOLD = 110;

/** 오른쪽으로 밀면 Yes, 왼쪽으로 밀면 No. 버튼과 키보드(←/→)로도 고를 수 있다. */
export function SwipeDeck<T>({ items, getKey, renderCard, onDecide, disabled }: Props<T>) {
  const [drag, setDrag] = useState({ x: 0, y: 0, active: false });
  const [leaving, setLeaving] = useState<"yes" | "no" | null>(null);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const current = items[0];
  const next = items[1];

  const decide = (decision: "yes" | "no") => {
    if (!current || disabled || leaving) return;
    setLeaving(decision);
    window.setTimeout(() => {
      onDecide(current, decision);
      setLeaving(null);
      setDrag({ x: 0, y: 0, active: false });
    }, 220);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA"].includes(target.tagName)) return;
      if (e.key === "ArrowRight") decide("yes");
      if (e.key === "ArrowLeft") decide("no");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || leaving) return;
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!start.current || start.current.id !== e.pointerId) return;
    const dx = e.clientX - start.current.x;
    const dy = e.clientY - start.current.y;
    if (!drag.active && Math.abs(dx) < 8) return;
    if (!drag.active) e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ x: dx, y: dy * 0.2, active: true });
  };
  const onPointerUp = () => {
    if (!start.current) return;
    start.current = null;
    if (drag.x > THRESHOLD) decide("yes");
    else if (drag.x < -THRESHOLD) decide("no");
    else setDrag({ x: 0, y: 0, active: false });
  };

  if (!current) return null;
  const x = leaving === "yes" ? 520 : leaving === "no" ? -520 : drag.x;
  const rotate = x / 22;
  const stamp = x > 40 ? "yes" : x < -40 ? "no" : null;

  return (
    <div className="stack" style={{ flex: 1 }}>
      <div className="deck">
        {next ? (
          <div className="deck__card deck__card--behind" aria-hidden key={`n-${getKey(next)}`}>
            {renderCard(next)}
          </div>
        ) : null}
        <div
          key={`c-${getKey(current)}`}
          className={`deck__card ${drag.active ? "deck__card--dragging" : ""}`}
          style={{ transform: `translate(${x}px, ${leaving ? 0 : drag.y}px) rotate(${rotate}deg)`, opacity: leaving ? 0 : 1 }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {stamp === "yes" ? <span className="deck__stamp deck__stamp--yes">YES</span> : null}
          {stamp === "no" ? <span className="deck__stamp deck__stamp--no">NO</span> : null}
          {renderCard(current)}
        </div>
      </div>
      <div className="deck__actions">
        <button type="button" className="deck__action" aria-label="넘기기 (No)" onClick={() => decide("no")} disabled={disabled}>
          ✕
        </button>
        <button type="button" className="deck__action deck__action--yes" aria-label="페르소나와 대화해 보기 (Yes)" onClick={() => decide("yes")} disabled={disabled}>
          ♥
        </button>
      </div>
    </div>
  );
}
