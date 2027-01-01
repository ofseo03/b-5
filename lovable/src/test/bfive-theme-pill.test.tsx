import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ThemeToggle } from '@/bfive/components/ui';
import { THEME_KEY, setThemePref } from '@/bfive/lib/theme';

describe('메인 화면 모드 선택', () => {
  beforeEach(() => setThemePref('light'));
  afterEach(cleanup);

  it('달과 해를 누르면 해당 모드를 선택하고 저장한다', () => {
    render(<ThemeToggle />);
    fireEvent.click(screen.getByRole('radio', { name: '다크 모드' }));
    expect(document.documentElement.dataset['appearance']).toBe('dark');
    expect(localStorage.getItem(THEME_KEY)).toBe('dark');
    fireEvent.click(screen.getByRole('radio', { name: '라이트 모드' }));
    expect(document.documentElement.dataset['appearance']).toBe('light');
    expect(localStorage.getItem(THEME_KEY)).toBe('light');
  });

  it('선택한 아이콘을 다시 눌러도 반대 모드로 바뀌지 않는다', () => {
    render(<ThemeToggle />);
    fireEvent.click(screen.getByRole('radio', { name: '라이트 모드' }));
    expect(document.documentElement.dataset['appearance']).toBe('light');
  });

  it('좌우 방향키로 모드와 초점을 함께 옮긴다', () => {
    render(<ThemeToggle />);
    const light = screen.getByRole('radio', { name: '라이트 모드' });
    const dark = screen.getByRole('radio', { name: '다크 모드' });
    fireEvent.keyDown(light, { key: 'ArrowRight' });
    expect(document.documentElement.dataset['appearance']).toBe('dark');
    expect(dark).toHaveFocus();
    fireEvent.keyDown(dark, { key: 'ArrowLeft' });
    expect(document.documentElement.dataset['appearance']).toBe('light');
    expect(light).toHaveFocus();
  });
});