import { useLayoutEffect, useRef, type KeyboardEvent, type MutableRefObject, type TextareaHTMLAttributes } from 'react';

/** 입력창이 늘어나는 최대 높이(px). 이보다 길어지면 입력창 안에서 세로로 스크롤된다 (약 5줄) */
const MAX_HEIGHT = 132;

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'rows'> & {
  value: string;
  /** Enter로 보낼 때 부르는 함수. Shift+Enter는 줄바꿈만 한다 */
  onSend: () => void;
  /** 바깥에서 포커스를 다루고 싶을 때 (가입 질문 화면은 보낸 뒤에도 키보드를 열어 둔다) */
  inputRef?: MutableRefObject<HTMLTextAreaElement | null>;
};

/**
 * 채팅 입력창: 한 줄로 시작해서, 글이 길어지거나 Shift+Enter로 줄을 바꾸면 세로로 늘어난다.
 * - Enter: 보내기
 * - Shift+Enter: 줄바꿈
 * - 한글 조합 중(IME)에 누른 Enter는 보내지 않는다 (마지막 글자가 두 번 들어가는 문제 방지)
 */
export function ComposerInput({ value, onSend, inputRef, className, onKeyDown, ...rest }: Props) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);

  // 내용이 바뀔 때마다 높이를 다시 잰다: 먼저 auto로 줄였다가 실제 내용 높이(scrollHeight)만큼 늘린다
  useLayoutEffect(() => {
    const el = localRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const next = Math.min(el.scrollHeight + 2, MAX_HEIGHT); // +2: 위아래 테두리
    el.style.height = `${next}px`;
    el.style.overflowY = el.scrollHeight + 2 > MAX_HEIGHT ? 'auto' : 'hidden';
  }, [value]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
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
      value={value}
      className={`input composer__input composer__textarea${className ? ` ${className}` : ''}`}
      onKeyDown={handleKeyDown}
    />
  );
}
