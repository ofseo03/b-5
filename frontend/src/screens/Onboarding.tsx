import { useRef, useState, type CSSProperties } from 'react';
import { findPhoto, photosFor, randomPhoto } from '../data/photos';
import { ProfileAvatar, StarDust, ThemeToggle, photoSrc } from '../components/ui';
import {
  DRAG_SLOP,
  REVEAL_MAX,
  SWIPE_THRESHOLD,
  beginGesture,
  freshVelocity,
  haptic,
  isSwipeTriggered,
  rubberBand,
  updateGestureVelocity,
  type GestureTrack,
} from '../lib/motion';
import type { Gender } from '../types';

/** 인트로 궤도를 도는 사람 캐릭터 (남녀 번갈아) */
const ORBIT_PHOTOS = ['/profiles/F01.webp', '/profiles/M01.webp', '/profiles/F23.webp', '/profiles/M21.webp', '/profiles/F07.webp'];

const NICK_MIN = 2;
const NICK_MAX = 10;
const PASSWORD_MIN = 6;
const PASSWORD_MAX = 64;
const VERT_DEAD = 24;

/** 회원가입 성별 선택지 */
const GENDER_OPTIONS: { id: Gender; label: string }[] = [
  { id: 'male', label: '남성' },
  { id: 'female', label: '여성' },
];

function onlyDigits(value: string): string {
  return value.replace(/\D+/g, '').slice(0, PASSWORD_MAX);
}

/** 비밀번호 보기 버튼 아이콘: 숨김 상태면 눈, 보이는 상태면 빗금 친 눈 (누르면 바뀔 상태를 보여 준다) */
function EyeIcon({ off }: { off: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      {off && <line x1="3" y1="3" x2="21" y2="21" />}
    </svg>
  );
}

export function Onboarding({
  onSignUp,
  onLogin,
}: {
  onSignUp: (nickname: string, photo: string, password: string, gender: Gender) => Promise<void> | void;
  onLogin: (nickname: string, password: string) => Promise<void> | void;
}) {
  const [step, setStep] = useState<'intro' | 'signup' | 'login'>('intro');
  const [nickname, setNickname] = useState('');
  /** 고른 프로필 사진 경로 (예: /profiles/F12.webp). 성별을 고른 뒤 그 성별의 사진 중에서 고른다 */
  const [photo, setPhoto] = useState<string | null>(null);
  const [gender, setGender] = useState<Gender | null>(null);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [navDx, setNavDx] = useState(0);
  const [snapping, setSnapping] = useState(false);
  /** 스와이프로 넘어갈 때 패널이 밀려온 방향과 이미 열린 오프셋 — 전환 애니메이션과 제스처를 잇는다 */
  const [panelFrom, setPanelFrom] = useState<'left' | 'right' | null>(null);
  const [panelFromOffset, setPanelFromOffset] = useState(0);
  /** 돌아가기로 인트로 복귀 시 미끄러져 들어오는 방향 */
  const [returnFrom, setReturnFrom] = useState<'left' | 'right' | null>(null);
  const gestureRef = useRef<GestureTrack | null>(null);
  const screenRef = useRef<HTMLElement | null>(null);
  const heroRef = useRef<HTMLDivElement | null>(null);
  /** 히어로 텍스트가 화면 밖으로 잘리지 않는 최대 이동폭 */
  const heroMaxShift = useRef(REVEAL_MAX);

  const measureHeroShift = () => {
    const screen = screenRef.current;
    const hero = heroRef.current;
    if (!screen || !hero) return;
    /** 힌트 줄(hero__hint)은 드래그 중 페이드아웃되므로 한계 계산에서 제외 */
    const measured = Array.from(hero.children).filter(
      (el) => !(el as HTMLElement).classList.contains('hero__hint'),
    );
    let textW = 0;
    for (const el of measured) {
      const range = document.createRange();
      range.selectNodeContents(el);
      textW = Math.max(textW, range.getBoundingClientRect().width);
    }
    const free = (screen.clientWidth - textW) / 2 - 12;
    heroMaxShift.current = Math.max(0, free);
  };

  const trimmed = nickname.trim();
  const lengthOk = trimmed.length >= NICK_MIN && trimmed.length <= NICK_MAX;
  const passwordOk = password.length >= PASSWORD_MIN;
  const canSignUp = lengthOk && photo !== null && gender !== null && passwordOk;
  const canLogin = lengthOk && passwordOk;

  const run = (fn: () => Promise<void> | void) => {
    if (busy) return;
    setBusy(true);
    setServerError(null);
    Promise.resolve(fn())
      .catch((err: unknown) => setServerError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.'))
      .finally(() => setBusy(false));
  };

  if (step === 'intro') {
    /** 인트로 좌우 스와이프: 오른쪽=회원가입, 왼쪽=로그인.
        텍스트 이동 진행률과 패널 오픈을 동기화 — 텍스트가 끝에 닿으면 패널도 정확히 다 열린다 */
    const heroMax = Math.max(1, heroMaxShift.current);
    const progress = Math.min(Math.abs(navDx), heroMax) / heroMax; // 0 → 1
    /** 회원가입·로그인 글자: 미는 쪽 반대편 가장자리에서 밀려 들어오며 커지고 선명해진다 (0 → 1) */
    const signupProgress = navDx > VERT_DEAD ? progress : 0; // 오른쪽으로 밀기 → 왼쪽에서 '회원가입'
    const loginProgress = navDx < -VERT_DEAD ? progress : 0; // 왼쪽으로 밀기 → 오른쪽에서 '로그인'
    const wordStyle = (p: number, side: 'left' | 'right'): CSSProperties => ({
      opacity: p,
      transform: `translateY(-50%) translateX(${((side === 'left' ? -1 : 1) * (1 - p) * 48).toFixed(1)}px) scale(${(0.7 + 0.3 * p).toFixed(3)})`,
    });
    /** 한계선을 넘으면 러버밴드로 부드럽게 감쇠 */
    const heroDx = rubberBand(navDx, heroMaxShift.current, 10);
    const navReady = Math.abs(navDx) >= SWIPE_THRESHOLD;

    return (
      <main
        ref={screenRef}
        className={`screen screen--center tab-body--vnav${returnFrom ? ` tr-return--${returnFrom}` : ''}`}
        onPointerDown={(e) => {
          if (!e.isPrimary || gestureRef.current !== null) return;
          gestureRef.current = beginGesture(e);
          measureHeroShift();
          setSnapping(false);
          setNavDx(0);
        }}
        onPointerMove={(e) => {
          const g = gestureRef.current;
          if (!g || g.id !== e.pointerId) return;
          if (e.pointerType === 'mouse' && e.buttons === 0) {
            gestureRef.current = null;
            setNavDx(0);
            return;
          }
          const { dx, dy } = updateGestureVelocity(g, e.clientX, e.clientY);
          if (!g.captured && Math.hypot(dx, dy) > DRAG_SLOP) {
            try {
              e.currentTarget.setPointerCapture?.(e.pointerId);
              g.captured = true;
            } catch {
              /* ignore */
            }
          }
          const crossed = Math.abs(dx) >= SWIPE_THRESHOLD;
          if (crossed && !g.crossedThreshold) {
            g.crossedThreshold = true;
            haptic(10);
          } else if (!crossed) {
            g.crossedThreshold = false;
          }
          setNavDx(dx);
        }}
        onPointerUp={(e) => {
          const g = gestureRef.current;
          if (!g || g.id !== e.pointerId) return;
          const d = e.clientX - g.startX;
          const movedY = e.clientY - g.startY;
          const { vx } = freshVelocity(g);
          gestureRef.current = null;
          setNavDx(0);
          if (Math.abs(d) > Math.abs(movedY) * 0.8 && isSwipeTriggered(d, vx)) {
            const prog = Math.min(Math.abs(d), heroMax) / heroMax;
            const reveal = Math.abs(d) > VERT_DEAD ? Math.round(prog * REVEAL_MAX) : 0;
            haptic(12);
            setPanelFromOffset(reveal);
            if (d > 0) {
              setPanelFrom('left'); // 오른쪽으로 밀기 → 왼쪽 패널(회원가입)이 그대로 밀려온다
              setStep('signup');
            } else {
              setPanelFrom('right');
              setStep('login');
            }
          } else if (d !== 0) {
            setSnapping(true); // 놓친 드래그는 스프링처럼 제자리 복귀
          }
        }}
        onPointerCancel={(e) => {
          const g = gestureRef.current;
          if (!g || g.id !== e.pointerId) return;
          gestureRef.current = null;
          setNavDx(0);
        }}
      >
        <StarDust />
        <div
          className={`intro-word intro-word--right${snapping ? ' intro-word--snap' : ''}${navReady && navDx < 0 ? ' is-ready' : ''}`}
          style={wordStyle(loginProgress, 'right')}
          aria-hidden
        >
          <span className="intro-word__text">로그인</span>
        </div>
        <div
          className={`intro-word intro-word--left${snapping ? ' intro-word--snap' : ''}${navReady && navDx > 0 ? ' is-ready' : ''}`}
          style={wordStyle(signupProgress, 'left')}
          aria-hidden
        >
          <span className="intro-word__text">회원가입</span>
        </div>
        <div
          className={`hero__orbit${snapping ? ' nav-content--snap' : ''}`}
          aria-hidden
          style={{
            opacity: 0.9 - 0.75 * progress,
            transform: `translateX(${snapping ? 0 : (-heroDx * 0.28).toFixed(1)}px) scale(${snapping ? 1 : (1 - 0.06 * progress).toFixed(3)})`,
          }}
        >
          {ORBIT_PHOTOS.map((path, i) => (
            <span key={path} className="hero__orbit-pos" style={{ '--step': String(i) } as CSSProperties}>
              <span className="hero__orbit-item hero__orbit-item--photo" style={{ background: findPhoto(path)?.tint }}>
                <img src={photoSrc(path)} alt="" decoding="async" draggable={false} />
              </span>
            </span>
          ))}
          <span className="hero__orbit-ring" />
        </div>
        <div
          ref={heroRef}
          className={`hero nav-content${snapping ? ' nav-content--snap' : ''}`}
          style={{ transform: `translateX(${snapping ? 0 : heroDx}px)` }}
        >
          <h1 className="hero__title">B-Five</h1>
          <p className="hero__sub">페르소나부터 만나는 새로운 시작</p>
          <p
            className="muted small hero__hint"
            style={{ opacity: navDx === 0 || snapping ? 1 : Math.max(0, 1 - Math.abs(navDx) / 50) }}
          >
            오른쪽으로 밀어 회원가입 · 왼쪽으로 밀어 로그인
          </p>
          <ThemeToggle />
        </div>
      </main>
    );
  }

  const panelStyle =
    panelFromOffset > 0
      ? ({ '--panel-from-offset': `${panelFromOffset}px` } as CSSProperties)
      : undefined;

  if (step === 'login') {
    return (
      <main className={`screen${panelFrom === 'right' ? ' tr-panel--right' : ''}`} style={panelStyle}>
        <button
          className="link-btn"
          type="button"
          onClick={() => {
            setPanelFromOffset(0);
            setReturnFrom('left'); // 오른쪽 패널이 닫히며 인트로가 왼쪽에서 미끄러져 들어온다
            setStep('intro');
          }}
        >
          ← 돌아가기
        </button>
        <h1 className="screen__title">로그인</h1>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!canLogin || busy) return;
            run(() => onLogin(trimmed, password));
          }}
        >
          <label className="field">
            <span className="field__label">닉네임</span>
            <input
              className="input"
              value={nickname}
              maxLength={NICK_MAX}
              placeholder="닉네임"
              onChange={(e) => setNickname(e.target.value)}
              autoComplete="username"
            />
          </label>

          <label className="field">
            <span className="field__label">비밀번호</span>
            <div className="password-wrap">
              <input
                className="input"
                type={showPassword ? 'text' : 'password'}
                inputMode="numeric"
                value={password}
                placeholder="숫자만 입력"
                onChange={(e) => setPassword(onlyDigits(e.target.value))}
                autoComplete="current-password"
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 보기'}
                aria-pressed={showPassword}
              >
                <EyeIcon off={showPassword} />
              </button>
            </div>
            <span className="field__help">숫자 {PASSWORD_MIN}자 이상</span>
          </label>

          {serverError && <p className="field__help field__help--error">{serverError}</p>}
          <button className="btn btn--primary btn--block" type="submit" disabled={!canLogin || busy}>
            로그인
          </button>
        </form>
      </main>
    );
  }

  return (
    <main className={`screen${panelFrom === 'left' ? ' tr-panel--left' : ''}`} style={panelStyle}>
      <button
        className="link-btn"
        type="button"
        onClick={() => {
          setPanelFromOffset(0);
          setReturnFrom('right');
          setStep('intro');
        }}
      >
        ← 돌아가기
      </button>
      <h1 className="screen__title">프로필 만들기</h1>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!canSignUp || !photo || !gender || busy) return;
          run(() => onSignUp(trimmed, photo, password, gender));
        }}
      >
        <label className="field">
          <span className="field__label">닉네임</span>
          {/* 길이 안내는 입력창 안 오른쪽 글자 수로 (회원가입 화면을 덜 빽빽하게) */}
          <span className="input-wrap">
            <input
              className="input input--count"
              value={nickname}
              maxLength={NICK_MAX}
              placeholder="예: 산책하는 수달"
              onChange={(e) => setNickname(e.target.value)}
              autoComplete="off"
              aria-describedby="nick-rule"
            />
            <span className={`input-count${trimmed.length > 0 && !lengthOk ? ' is-bad' : ''}`} aria-hidden>
              {trimmed.length}/{NICK_MAX}
            </span>
          </span>
          <span id="nick-rule" className="sr-only">
            별명으로 {NICK_MIN}~{NICK_MAX}자, 지금 {trimmed.length}자
          </span>
        </label>

        <fieldset className="field">
          <legend className="field__label">성별</legend>
          <div className="gender-toggle" role="radiogroup" aria-label="성별 선택">
            {GENDER_OPTIONS.map((g) => (
              <button
                key={g.id}
                type="button"
                role="radio"
                aria-checked={gender === g.id}
                className={`gender-toggle__btn${gender === g.id ? ' is-selected' : ''}`}
                onClick={() => {
                  setGender(g.id);
                  // 사진은 성별마다 다르다: 다른 성별의 사진을 골라 두었으면 비운다
                  if (photo && !photosFor(g.id).some((p) => p.path === photo)) setPhoto(null);
                }}
              >
                {g.label}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="field">
          <legend className="field__label">프로필 사진</legend>
          {gender ? (
            <>
              {/* 고른 사진을 크게: 둘러보기·대화방에서 상대에게 이렇게 보인다 */}
              <div className="photo-pick__preview">
                {photo ? (
                  <span key={photo} className="photo-pick__preview-pick" aria-hidden>
                    <ProfileAvatar photo={photo} size={84} />
                  </span>
                ) : (
                  <span className="photo-pick__placeholder" aria-hidden>?</span>
                )}
                {/* 고르기 어려우면 그 성별의 사진 중 하나를 무작위로 (지금 고른 사진은 빼고) */}
                <button
                  type="button"
                  className="photo-pick__random"
                  onClick={() => {
                    haptic(8);
                    setPhoto(randomPhoto(gender, photo));
                  }}
                  aria-label="프로필 사진 랜덤으로 고르기"
                >
                  <span aria-hidden>🎲</span> 랜덤
                </button>
              </div>
              <div className={`photo-grid${photo ? ' has-selection' : ''}`} role="radiogroup" aria-label="프로필 사진 선택">
                {photosFor(gender).map((p, i) => {
                  const selected = photo === p.path;
                  return (
                    <button
                      type="button"
                      key={p.id}
                      role="radio"
                      aria-checked={selected}
                      aria-label={`사진 ${i + 1}`}
                      className={`photo-grid__item${selected ? ' is-selected' : ''}`}
                      style={{ background: p.tint }}
                      onClick={() => {
                        haptic(8);
                        setPhoto(p.path);
                      }}
                    >
                      <img src={photoSrc(p.path)} alt="" loading="lazy" decoding="async" draggable={false} />
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <p className="field__help">성별을 고르면 고를 수 있는 사진이 나와요.</p>
          )}
        </fieldset>

        <label className="field">
          <span className="field__label">비밀번호</span>
          <div className="password-wrap">
            <input
              className="input input--pw-count"
              type={showPassword ? 'text' : 'password'}
              inputMode="numeric"
              value={password}
              placeholder={`숫자 ${PASSWORD_MIN}자 이상`}
              onChange={(e) => setPassword(onlyDigits(e.target.value))}
              autoComplete="new-password"
              aria-describedby="pw-rule"
            />
            {/* 글자 수는 보기 버튼 바로 왼쪽 */}
            <span className={`input-count input-count--pw${password.length > 0 && !passwordOk ? ' is-bad' : ''}`} aria-hidden>
              {password.length}자
            </span>
            <button
              type="button"
              className="password-toggle"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 보기'}
              aria-pressed={showPassword}
            >
              <EyeIcon off={showPassword} />
            </button>
          </div>
          <span id="pw-rule" className="sr-only">
            숫자 {PASSWORD_MIN}자 이상, 지금 {password.length}자
          </span>
        </label>

        {serverError && <p className="field__help field__help--error">{serverError}</p>}
        <button className="btn btn--primary btn--block" type="submit" disabled={!canSignUp || busy}>
          다음: 페르소나 질문
        </button>
      </form>
    </main>
  );
}
