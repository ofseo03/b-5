import { useLayoutEffect, useRef, type KeyboardEvent, type MutableRefObject, type TextareaHTMLAttributes } from 'react';

/** 입력창이 늘어나는 최대 높이(px). 이보다 길어지면 입력창 안에서 세로로 스크롤된다 (약 5줄) */
const MAX_HEIGHT = 132;

/**
 * 휴대폰·태블릿처럼 손가락으로 쓰는 기기인지.
 * 이런 기기의 화면 키보드에는 Shift+Enter가 없으므로, 엔터 키는 줄바꿈으로 쓰고 보내기는 '전송' 버튼으로 한다.
 */
function isTouchKeyboard(): boolean {
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'rows'> & {
  value: string;
  /** Enter로 보낼 때 부르는 함수. Shift+Enter는 줄바꿈만 한다 */
  onSend: () => void;
  /** 바깥에서 포커스를 다루고 싶을 때 (가입 질문 화면은 보낸 뒤에도 키보드를 열어 둔다) */
  inputRef?: MutableRefObject<HTMLTextAreaElement | null>;
};

/**
 * 채팅 입력창: 한 줄로 시작해서, 글이 길어지거나 줄을 바꾸면 세로로 늘어난다.
 * - 컴퓨터 키보드: Enter 보내기, Shift+Enter 줄바꿈
 * - 휴대폰 화면 키보드: 엔터 키는 줄바꿈, 보내기는 '전송' 버튼
 * - 한글 조합 중(IME)에 누른 Enter는 보내지 않는다 (마지막 글자가 두 번 들어가는 문제 방지)
 */
export function ComposerInput({ value, onSend, inputRef, className, onKeyDown, enterKeyHint, placeholder, ...rest }: Props) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);
  const touch = isTouchKeyboard();

  // 질문 예시가 늦게 도착하거나 화면 폭이 바뀔 때도 줄바꿈된 내용의 높이를 다시 잰다.
  useLayoutEffect(() => {
    const el = localRef.current;
    if (!el) return;
    const resize = () => {
      el.style.height = 'auto';
      const border = el.offsetHeight - el.clientHeight;
      const height = el.scrollHeight + border;
      el.style.height = `${Math.min(height, MAX_HEIGHT)}px`;
      el.style.overflowY = height > MAX_HEIGHT ? 'auto' : 'hidden';
    };
    resize();
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      resize();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [value, placeholder]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    // 휴대폰 화면 키보드의 엔터는 막지 않는다 → 기본 동작(줄바꿈)
    if (touch) return;
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    onSend();
  };

  return (
    <textarea
      {...rest}
      ref={(el) => {
        localRef.current = el;
        if (inputRef) inputRef.current = el;
      }}
      rows={1}
      // 휴대폰 키보드의 엔터 키 모양: 줄바꿈 기기에서는 '보내기'가 아니라 줄바꿈(↵)으로 보이게
      enterKeyHint={touch ? 'enter' : enterKeyHint}
      value={value}
      placeholder={placeholder}
      className={`input composer__input composer__textarea${className ? ` ${className}` : ''}`}
      onKeyDown={handleKeyDown}
    />
  );
}
