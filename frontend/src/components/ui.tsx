import { useEffect, type ReactNode } from 'react';
import { getAnimal } from '../data/animals';
import { SAFETY_TIPS } from '../lib/safety';
import type { AnimalId, PersonaCard } from '../types';

export function AnimalAvatar({ animal, size = 48 }: { animal: AnimalId; size?: number }) {
  const a = getAnimal(animal);
  return (
    <span
      className="avatar"
      style={{ width: size, height: size, fontSize: size * 0.58, background: a.color }}
      role="img"
      aria-label={a.name}
    >
      {a.emoji}
    </span>
  );
}

export function AiBadge({ fixed = false }: { fixed?: boolean }) {
  return (
    <span className={`ai-badge${fixed ? ' ai-badge--fixed' : ''}`} aria-label="AI 페르소나">
      🤖 AI 페르소나
    </span>
  );
}

export function Notice({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'warn' | 'safe';
  title?: string;
  children: ReactNode;
}) {
  return (
    <div className={`notice notice--${tone}`} role={tone === 'warn' ? 'alert' : 'note'}>
      {title && <strong className="notice__title">{title}</strong>}
      <div>{children}</div>
    </div>
  );
}

export function Sheet({
  open,
  title,
  onClose,
  children,
  centerTitle,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** 시트 제목을 가운데 정렬한다 (기본: 왼쪽) */
  centerTitle?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet__handle" />
        <h2 className={centerTitle ? 'sheet__title sheet__title--center' : 'sheet__title'}>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function SafetyTipList() {
  return (
    <ul className="safety-list">
      {SAFETY_TIPS.map((t) => (
        <li key={t}>{t}</li>
      ))}
    </ul>
  );
}

export function Tags({ items, variant }: { items: string[]; variant: 'common' | 'diff' | 'plain' }) {
  if (items.length === 0) return null;
  return (
    <ul className="tags">
      {items.map((t) => (
        <li key={t} className={`tag tag--${variant}`}>
          {variant === 'common' ? '✓ ' : variant === 'diff' ? '＋ ' : '#'}
          {t}
        </li>
      ))}
    </ul>
  );
}

/** 카드 전체에 흩뿌린 흰 별빛 — 위치는 고정 공식으로 정해 리렌더에도 흔들리지 않는다 */
export function StarDust({ count = 12 }: { count?: number }) {
  const dots = Array.from({ length: count }, (_, i) => ({
    left: 5 + ((i * 61.8) % 90),
    top: 6 + ((i * 47.3) % 88),
    size: 3 + (i % 2),
    delay: (i % 7) * 0.45,
    duration: 2.8 + (i % 5) * 0.6,
  }));
  return (
    <span className="star-dust" aria-hidden>
      {dots.map((d, i) => (
        <span
          key={i}
          className="star-dust__dot"
          style={{
            left: `${d.left}%`,
            top: `${d.top}%`,
            width: d.size,
            height: d.size,
            animationDelay: `${d.delay}s`,
            animationDuration: `${d.duration}s`,
          }}
        />
      ))}
    </span>
  );
}

export function PersonaCardView({
  persona,
  nickname,
  animal,
}: {
  persona: PersonaCard;
  nickname: string;
  animal: AnimalId;
}) {
  return (
    <article className="persona-card">
      <StarDust />
      <header className="persona-card__head">
        <AnimalAvatar animal={animal} size={64} />
        <h3 className="persona-card__name">{nickname}</h3>
      </header>
      <section className="persona-card__section">
        <h4>🧡 성격</h4>
        <ul>
          {persona.personality.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </section>
      <section className="persona-card__section">
        <h4>💬 말투</h4>
        <p>{persona.tone}</p>
      </section>
      <section className="persona-card__section">
        <h4>🎈 취미</h4>
        <Tags items={persona.hobbies} variant="plain" />
      </section>
      <section className="persona-card__section">
        <h4>🌱 관계 가치관</h4>
        <Tags items={persona.values} variant="plain" />
      </section>
      <section className="persona-card__section">
        <h4>✨ 이상적인 하루</h4>
        <p>{persona.ideal}</p>
      </section>
    </article>
  );
}

/** 둘러보기 미리보기: 상하 스와이프로 둘러보기로 돌아갈 때 점점 드러나는 내용 */
export function ExplorePeek({ nickname, animal, intro }: { nickname: string; animal: AnimalId; intro: string }) {
  return (
    <div className="nav-preview__me">
      <AnimalAvatar animal={animal} size={56} />
      <strong className="nav-preview__name">{nickname}</strong>
      <span className="nav-preview__status">{intro}</span>
    </div>
  );
}
