import { useEffect, type ReactNode } from 'react';
import { getAnimal } from '../data/animals';
import { SAFETY_TIPS } from '../lib/safety';
import type { PersonaView } from '../api/types';
import type { AnimalId } from '../types';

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
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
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
        <h2 className="sheet__title">{title}</h2>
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

export function PersonaCardView({
  persona,
  nickname,
  animal,
}: {
  persona: PersonaView;
  nickname: string;
  animal: AnimalId;
}) {
  return (
    <article className="persona-card">
      <header className="persona-card__head">
        <AnimalAvatar animal={animal} size={64} />
        <div>
          <p className="persona-card__eyebrow">내 페르소나 카드</p>
          <h3 className="persona-card__name">{nickname}</h3>
          {persona.intro && <p className="persona-card__intro">{persona.intro}</p>}
        </div>
        <AiBadge />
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
      {persona.values.length > 0 && (
        <section className="persona-card__section">
          <h4>🤝 소중히 여기는 것</h4>
          <Tags items={persona.values} variant="plain" />
        </section>
      )}
      {persona.ideal && (
        <section className="persona-card__section">
          <h4>🌤️ 함께 보내고 싶은 하루</h4>
          <p>{persona.ideal}</p>
        </section>
      )}
      <p className="persona-card__foot">
        답변을 바탕으로 정리한 참고용 요약이에요. 실제 나와 다를 수 있어요.
      </p>
    </article>
  );
}
