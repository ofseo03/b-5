import { useRef, useState, type CSSProperties } from 'react';
import { ReportBlockSheets } from '../components/ReportBlockSheets';
import { CloseIcon, HeartIcon, InfoIcon, MoreIcon } from '../components/icons';
import { Notice, Sheet } from '../components/ui';
import { getAnimal } from '../data/animals';
import type { Api, DailyQuota, PublicProfile, Recommendation } from '../api';

const SWIPE_THRESHOLD = 90;

export function Explore({
  queue,
  onSwipe,
  onResetPassed,
  hasPassed,
  daily,
  api,
  onBlocked,
}: {
  api: Api;
  /** 신고·차단한 프로필을 목록에서 빼고 알림을 띄운다 */
  onBlocked: (profileId: string, message: string) => void;
  queue: Recommendation[];
  /** 오늘 남은 프로필 수 (제한이 없으면 null) */
  daily: DailyQuota | null;
  onSwipe: (profileId: string, liked: boolean) => void;
  onResetPassed: () => void;
  hasPassed: boolean;
}) {
  const [dx, setDx] = useState(0);
  const [leaving, setLeaving] = useState<'left' | 'right' | null>(null);
  const [pendingYes, setPendingYes] = useState<PublicProfile | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [safety, setSafety] = useState<null | 'menu' | 'report' | 'block'>(null);
  const start = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);

  const top = queue[0];
  const profile = top?.profile;

  const decide = (liked: boolean) => {
    if (!profile || leaving) return;
    setLeaving(liked ? 'right' : 'left');
    window.setTimeout(() => {
      setLeaving(null);
      setDx(0);
      if (liked) setPendingYes(profile);
      else onSwipe(profile.id, false);
    }, 220);
  };

  if (daily && daily.remaining === 0) {
    return (
      <section className="tab-body tab-body--center">
        <div className="empty">
          <div className="empty__emoji">🌙</div>
          <h2>오늘의 프로필을 모두 봤어요</h2>
          <p className="muted">
            하루에 {daily.limit}명까지 천천히 만나요. 내일 새 프로필을 보여 드릴게요. 그동안 대화방에서 이야기를 이어가
            보세요.
          </p>
        </div>
      </section>
    );
  }

  if (!top || !profile) {
    return (
      <section className="tab-body tab-body--center">
        <div className="empty">
          <div className="empty__emoji">🐾</div>
          <h2>지금은 더 볼 프로필이 없어요</h2>
          <p className="muted">대화방에서 이야기를 이어가거나, 넘긴 프로필을 다시 볼 수 있어요.</p>
          {hasPassed && (
            <button className="btn btn--primary" onClick={onResetPassed}>
              넘긴 프로필 다시 보기
            </button>
          )}
        </div>
      </section>
    );
  }

  const offset = leaving === 'left' ? -500 : leaving === 'right' ? 500 : dx;
  const hint = offset > 30 ? 'yes' : offset < -30 ? 'no' : null;

  const animal = getAnimal(profile.animal);

  return (
    <section className="tab-body tab-body--explore">
      <header className="topbar">
        <h1 className="topbar__title">
          페르소나 탐색
          {daily && (
            <span className="topbar__count">
              {daily.remaining}/{daily.limit}
            </span>
          )}
        </h1>
        <div className="topbar__actions">
          <button className="icon-btn" onClick={() => setInfoOpen(true)} aria-label="키워드 일치도 안내">
            <InfoIcon size={20} />
          </button>
          <button className="icon-btn" onClick={() => setSafety('menu')} aria-label="이 프로필 신고·차단">
            <MoreIcon size={20} />
          </button>
        </div>
      </header>

      <div className="deck">
        {queue[1] && <div className="hero-card hero-card--behind" aria-hidden />}
        <article
          className={`hero-card${dragging ? ' is-dragging' : ''}`}
          style={
            {
              transform: `translateX(${offset}px) rotate(${offset / 18}deg)`,
              '--animal': animal.color,
            } as CSSProperties
          }
          onPointerDown={(e) => {
            start.current = e.clientX;
            setDragging(true);
            (e.target as Element).setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (start.current !== null) setDx(e.clientX - start.current);
          }}
          onPointerUp={() => {
            const moved = dx;
            start.current = null;
            setDragging(false);
            if (moved > SWIPE_THRESHOLD) decide(true);
            else if (moved < -SWIPE_THRESHOLD) decide(false);
            else setDx(0);
          }}
          onPointerCancel={() => {
            start.current = null;
            setDragging(false);
            setDx(0);
          }}
          aria-label={`${profile.nickname} 프로필`}
        >
          {hint && <div className={`stamp stamp--${hint}`}>{hint === 'yes' ? 'LIKE' : 'PASS'}</div>}
          <span className="hero-card__art" aria-hidden>
            {animal.emoji}
          </span>
          <div className="hero-card__shade" aria-hidden />
          <div className="hero-card__meta">
            {profile.isMock && <span className="test-label test-label--on-dark">테스트용 가상 프로필</span>}
            <h2 className="hero-card__name">{profile.nickname}</h2>
            {profile.intro && <p className="hero-card__intro">{profile.intro}</p>}
          </div>
        </article>
      </div>

      <div className="chip-block">
        {top.common.length > 0 || top.different.length > 0 ? (
          <ul className="chips">
            {top.common.slice(0, 6).map((t) => (
              <li key={`c-${t}`} className="chip chip--common">
                <span aria-hidden>✓</span>
                {t}
              </li>
            ))}
            {top.different.slice(0, 3).map((t) => (
              <li key={`d-${t}`} className="chip">
                <span aria-hidden>＋</span>
                {t}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">아직 겹치는 키워드가 없어요</p>
        )}
        <p className="chip-legend">
          <span className="chip-legend__dot chip-legend__dot--common" />
          공통점
          <span className="chip-legend__dot" />
          차이점
        </p>
      </div>

      <div className="score score--compact">
        <div className="score__row">
          <span>키워드 일치도</span>
          <b>{top.score}%</b>
        </div>
        <div className="score__bar">
          <div style={{ width: `${top.score}%` }} />
        </div>
        <p className="score__note">참고용 · 키워드가 겹치는 정도일 뿐, 관계를 예측하지 않아요</p>
      </div>

      <div className="decide-bar">
        <button className="pill-btn pill-btn--pass" onClick={() => decide(false)} aria-label="Pass, No · 다음 프로필">
          Pass
          <CloseIcon size={22} />
        </button>
        <button className="pill-btn pill-btn--like" onClick={() => decide(true)} aria-label="Like, Yes · 관심 있어요">
          <HeartIcon size={22} filled />
          Like
        </button>
      </div>

      <Sheet open={safety === 'menu'} title={`${profile.nickname} 님 프로필`} onClose={() => setSafety(null)}>
        <div className="menu-list">
          <button className="menu-item menu-item--danger" onClick={() => setSafety('block')}>
            🚫 차단하기
          </button>
          <button className="menu-item menu-item--danger" onClick={() => setSafety('report')}>
            🚨 신고하기
          </button>
        </div>
      </Sheet>
      <ReportBlockSheets
        api={api}
        open={safety === 'report' || safety === 'block' ? safety : null}
        profile={profile}
        onClose={() => setSafety(null)}
        onDone={(message) => {
          setSafety(null);
          onBlocked(profile.id, message);
        }}
      />

      <Sheet open={infoOpen} title="키워드 일치도는 참고용이에요" onClose={() => setInfoOpen(false)}>
        <p>
          두 사람의 페르소나 카드(가입 질문 답변으로 만든 취미·성격·말투·가치관)에 같은 낱말이 얼마나 겹치는지 보여 주는
          숫자예요. 성격이나 관계의 결과를 예측하지 않으니, 가볍게 참고만 해 주세요.
        </p>
        <button className="btn btn--primary btn--block" onClick={() => setInfoOpen(false)}>
          확인
        </button>
      </Sheet>

      <Sheet
        open={pendingYes !== null}
        title={`${pendingYes?.nickname ?? ''} 님의 AI 페르소나와 대화해 볼까요?`}
        onClose={() => setPendingYes(null)}
      >
        <Notice title="대화 전 안내">
          <ul className="plain-list">
            <li>
              먼저 상대의 <b>AI 페르소나</b>와 최대 5번 이야기할 수 있어요.
            </li>
            <li>AI 페르소나는 실제 상대와 다를 수 있어요.</li>
            <li>실제 대화를 시작하기 전까지 이 대화는 나만 볼 수 있어요.</li>
            <li>AI 페르소나는 연애·심리 상담사가 아니에요.</li>
          </ul>
        </Notice>
        <div className="bottom-actions bottom-actions--stack">
          <button
            className="btn btn--primary btn--block"
            onClick={() => {
              const p = pendingYes;
              setPendingYes(null);
              if (p) onSwipe(p.id, true);
            }}
          >
            AI 페르소나와 대화 시작
          </button>
          <button className="btn btn--ghost btn--block" onClick={() => setPendingYes(null)}>
            조금 더 고민할게요
          </button>
        </div>
      </Sheet>
    </section>
  );
}
