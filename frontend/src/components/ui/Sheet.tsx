import { useEffect, useRef, type ReactNode } from "react";

interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  actions?: ReactNode;
  /** 바깥을 눌러도 닫히지 않게 (중요한 확인 창) */
  persistent?: boolean;
}

/** 화면 아래에서 올라오는 창. 모바일에서 모달 대신 쓴다. */
export function Sheet({ open, onClose, title, children, actions, persistent }: SheetProps) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const persistentRef = useRef(persistent);
  persistentRef.current = persistent;

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !persistentRef.current) closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    const first = ref.current?.querySelector<HTMLElement>("textarea, input, button:not([disabled])");
    first?.focus({ preventScroll: true });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      prev?.focus?.({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;
  return (
    <div
      className="sheet-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !persistent) onClose();
      }}
    >
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="sheet__handle" aria-hidden />
        {title ? <h2 className="sheet__title">{title}</h2> : null}
        <div className="sheet__body">{children}</div>
        {actions ? <div className="sheet__actions">{actions}</div> : null}
      </div>
    </div>
  );
}
