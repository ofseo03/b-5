import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { TRANSITION_MS, consumeGestureContinuation, prefersReducedMotion } from '../lib/motion';

/**
 * 화면 전환 방향.
 * - forward / back: 좌우 push·pop (온보딩 → 질문 → 메인 → 채팅방)
 * - up / down: 탭 세로 push (위로 스와이프 → '마이', 아래로 → '채팅')
 * - up-back / down-back: 탭 복귀(pop)
 * - fade: 방향을 알 수 없거나 첫 로딩 — 애니메이션 없음
 */
export type TrDir =
  | 'forward'
  | 'back'
  | 'up'
  | 'down'
  | 'up-back'
  | 'down-back'
  | 'fade';

let exitSeq = 0;

/**
 * changeKey가 바뀌면 직전 화면을 exit 레이어로 잠깐 유지해
 * 새 화면과 슬라이드로 교차시키는 전환 래퍼.
 * iOS push/pop처럼 push 계열은 새 화면이, pop 계열은 옛 화면이 위에 뜬다.
 */
export function ScreenTransition({
  changeKey,
  dirOf,
  children,
}: {
  /** 전환 단위 키 (예: 뷰 이름, 탭 이름) */
  changeKey: string;
  /** 이전 키 → 새 키의 전환 방향 */
  dirOf: (from: string, to: string) => TrDir;
  children: ReactNode;
}) {
  const [exit, setExit] = useState<{ id: number; child: ReactNode; dir: TrDir; offset: number } | null>(null);
  const prevKey = useRef(changeKey);
  const prevChild = useRef<ReactNode>(children);

  // 키가 바뀌면 직전 children을 exit 레이어로 올린다 (dirOf에 이전 키 전달)
  useEffect(() => {
    if (prevKey.current === changeKey) return;
    const from = prevKey.current;
    prevKey.current = changeKey;
    const dir = dirOf(from, changeKey);
    const offset = consumeGestureContinuation();
    if (dir !== 'fade' && !prefersReducedMotion()) {
      setExit({ id: exitSeq++, child: prevChild.current, dir, offset });
    } else {
      setExit(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changeKey]);

  // 렌더링이 끝날 때마다 최신 children을 기억 (다음 전환의 exit용)
  useEffect(() => {
    prevChild.current = children;
  }, [children]);

  // exit 레이어는 애니메이션이 끝나면 제거
  useEffect(() => {
    if (!exit) return;
    const id = exit.id;
    const t = window.setTimeout(() => {
      setExit((cur) => (cur?.id === id ? null : cur));
    }, TRANSITION_MS + 80);
    return () => window.clearTimeout(t);
  }, [exit]);

  const stageStyle =
    exit && exit.offset > 0
      ? ({ '--tr-from-offset': `${exit.offset}px` } as CSSProperties)
      : undefined;

  return (
    <div className="tr-stage" data-dir={exit ? exit.dir : ''} style={stageStyle}>
      {exit && (
        <div
          key={exit.id}
          className={`tr-exit tr-exit--${exit.dir}`}
          aria-hidden
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget) {
              const id = exit.id;
              setExit((cur) => (cur?.id === id ? null : cur));
            }
          }}
        >
          {exit.child}
        </div>
      )}
      {/* 키가 바뀌면 새로 마운트해 enter 애니메이션을 다시 트리거 */}
      <div className="tr-live" key={changeKey}>
        {children}
      </div>
    </div>
  );
}
