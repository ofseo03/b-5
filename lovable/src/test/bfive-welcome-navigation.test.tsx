import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Onboarding } from '@/bfive/screens/Onboarding';

class TestPointerEvent extends MouseEvent {
  readonly pointerId = 1;
  readonly isPrimary = true;
  readonly pointerType: string;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerType = init.pointerType ?? 'touch';
  }
}

function swipe(target: HTMLElement, start: number, end: number) {
  fireEvent.pointerDown(target, { clientX: start, clientY: 130, button: 0 });
  fireEvent.pointerMove(target, { clientX: end, clientY: 130, buttons: 1 });
  fireEvent.pointerUp(target, { clientX: end, clientY: 130 });
}

describe('첫 화면 왕복 스와이프', () => {
  beforeEach(() => {
    vi.stubGlobal('PointerEvent', TestPointerEvent);
    const createRange = document.createRange.bind(document);
    vi.spyOn(document, 'createRange').mockImplementation(() => Object.assign(createRange(), {
      getBoundingClientRect: () => ({ x: 0, y: 0, width: 240, height: 20, top: 0, right: 240, bottom: 20, left: 0, toJSON: () => ({}) }),
    }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  for (const [heading, direction] of [['프로필 만들기', 1], ['로그인', -1]] as const) {
    const open = () => {
      render(<Onboarding onSignUp={vi.fn()} onLogin={vi.fn()} />);
      swipe(screen.getByRole('main'), 180, 180 + direction * 130);
      expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
    };

    it(`${heading}: 편집하지 않는 입력칸에서 반대로 밀면 메인으로 돌아간다`, () => {
      open();
      swipe(screen.getByRole('textbox', { name: /닉네임/ }), 180, 180 - direction * 130);
      expect(screen.getByRole('heading', { name: '똑똑' })).toBeInTheDocument();
    });

    it(`${heading}: 입력 중인 칸은 스와이프로 닫히지 않는다`, () => {
      open();
      const field = screen.getByRole('textbox', { name: /닉네임/ });
      field.focus();
      fireEvent.change(field, { target: { value: '입력확인' } });
      swipe(field, 180, 180 - direction * 130);
      expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
      expect(field).toHaveValue('입력확인');
    });

    it(`${heading}: 잘못된 방향으로 밀면 현재 화면에 남는다`, () => {
      open();
      swipe(screen.getByRole('main'), 180, 180 + direction * 130);
      expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
    });
  }
});