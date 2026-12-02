import { useRef, useState, type CSSProperties } from 'react';
import { ANIMALS, getAnimal } from '../data/animals';
import { AnimalAvatar, StarDust } from '../components/ui';
import type { AnimalId } from '../types';

const NICK_MIN = 2;
const NICK_MAX = 10;
const PASSWORD_MIN = 6;
const PASSWORD_MAX = 64;
/** 상하 스와이프 판정 */
const NAV_THRESHOLD = 90;
const REVEAL_MAX = 200;
const VERT_DEAD = 24;

function onlyDigits(value: string): string {
  return value.replace(/\D+/g, '').slice(0, PASSWORD_MAX);
}

export function Onboarding({
  onSignUp,
  onLogin,
}: {
  onSignUp: (nickname: string, animal: AnimalId, password: string) => Promise<void> | void;
  onLogin: (nickname: string, password: string) => Promise<void> | void;
}) {
  const [step, setStep] = useState<'intro' | 'signup' | 'login'>('intro');
  const [nickname, setNickname] = useState('');
  const [animal, setAnimal] = useState<AnimalId | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [navDx, setNavDx] = useState(0);
  const [snapping, setSnapping] = useState(false);
  /** 스와이프로 넘어갈 때 패널이 밀려온 방향 — 전환 애니메이션과 제스처를 잇는다 */
  const [panelFrom, setPanelFrom] = useState<'left' | 'right' | null>(null);
  /** 돌아가기로 인트로 복귀 시 미끄러져 들어오는 방향 */
  const [returnFrom, setReturnFrom] = useState<'left' | 'right' | null>(null);
  const navStart = useRef<number | null>(null);
  const screenRef = useRef<HTMLElement | null>(null);
  const heroRef = useRef<HTMLDivElement | null>(null);
  /** 히어로 텍스트가 화면 밖으로 잘리지 않는 최대 이동폭 */
  const heroMaxShift = useRef(REVEAL_MAX);
  const selectedAnimal = animal ? getAnimal(animal) : null;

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
  const canSignUp = lengthOk && animal !== null && passwordOk;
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
    const signupReveal = navDx > VERT_DEAD ? progress * REVEAL_MAX : 0; // 오른쪽으로 밀기 → 왼쪽에서 회원가입 패널
    const loginReveal = navDx < -VERT_DEAD ? progress * REVEAL_MAX : 0; // 왼쪽으로 밀기 → 오른쪽에서 로그인 패널
    const revealOpacity = (px: number) => Math.min(1, px / 100);
    /** 드래그는 계속 반영되되, 텍스트는 잘리지 않는 선까지만 이동 */
    const heroDx = Math.max(-heroMaxShift.current, Math.min(heroMaxShift.current, navDx));
    return (
      <main
        ref={screenRef}
        className={`screen screen--center tab-body--vnav${returnFrom ? ` tr-return--${returnFrom}` : ''}`}
        onPointerDown={(e) => {
          navStart.current = e.clientX;
          measureHeroShift();
          setSnapping(false);
          setNavDx(0);
        }}
        onPointerMove={(e) => {
          if (navStart.current !== null) setNavDx(e.clientX - navStart.current);
        }}
        onPointerUp={() => {
          if (navStart.current === null) return;
          const d = navDx;
          navStart.current = null;
          setNavDx(0);
          if (d > NAV_THRESHOLD) {
            setPanelFrom('left'); // 오른쪽으로 밀기 → 왼쪽 패널(회원가입)이 그대로 밀려온다
            setStep('signup');
          } else if (d < -NAV_THRESHOLD) {
            setPanelFrom('right');
            setStep('login');
          } else if (d !== 0) setSnapping(true); // 놓친 드래그는 스프링처럼 제자리 복귀
        }}
        onPointerCancel={() => {
          navStart.current = null;
          setNavDx(0);
        }}
      >
        <StarDust />
        <div
          className="nav-preview nav-preview--right"
          style={{
            clipPath: `inset(0 0 0 calc(100% - ${loginReveal}px))`,
            opacity: revealOpacity(loginReveal),
          }}
          aria-hidden
        >
          <span className="nav-preview__title">로그인</span>
        </div>
        <div
          className="nav-preview nav-preview--left"
          style={{
            clipPath: `inset(0 calc(100% - ${signupReveal}px) 0 0)`,
            opacity: revealOpacity(signupReveal),
          }}
          aria-hidden
        >
          <span className="nav-preview__title">회원가입</span>
        </div>
        <div
          className="hero__orbit"
          aria-hidden
          style={{ opacity: 0.9 - 0.75 * progress /* 드래그 중 궤도가 페이드아웃 — 미리보기 패널과 겹치지 않게 */ }}
        >
          <span className="hero__orbit-pos" style={{ '--step': '0' } as CSSProperties}>
            <span className="hero__orbit-item">🐱</span>
          </span>
          <span className="hero__orbit-pos" style={{ '--step': '1' } as CSSProperties}>
            <span className="hero__orbit-item">🐶</span>
          </span>
          <span className="hero__orbit-pos" style={{ '--step': '2' } as CSSProperties}>
            <span className="hero__orbit-item">🐰</span>
          </span>
          <span className="hero__orbit-pos" style={{ '--step': '3' } as CSSProperties}>
            <span className="hero__orbit-item">🦊</span>
          </span>
          <span className="hero__orbit-pos" style={{ '--step': '4' } as CSSProperties}>
            <span className="hero__orbit-item">🐻</span>
          </span>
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
        </div>
      </main>
    );
  }

  if (step === 'login') {
    return (
      <main className={`screen${panelFrom === 'right' ? ' tr-panel--right' : ''}`}>
        <button
          className="link-btn"
          type="button"
          onClick={() => {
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
            <input
              className="input"
              type="password"
              inputMode="numeric"
              value={password}
              placeholder="숫자만 입력"
              onChange={(e) => setPassword(onlyDigits(e.target.value))}
              autoComplete="current-password"
            />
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
    <main className={`screen${panelFrom === 'left' ? ' tr-panel--left' : ''}`}>
      <button
        className="link-btn"
        type="button"
        onClick={() => {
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
          if (!canSignUp || !animal || busy) return;
          run(() => onSignUp(trimmed, animal, password));
        }}
      >
        <label className="field">
          <span className="field__label">닉네임</span>
          <input
            className="input"
            value={nickname}
            maxLength={NICK_MAX}
            placeholder="예: 산책하는 수달"
            onChange={(e) => setNickname(e.target.value)}
            autoComplete="off"
          />
          <span className="field__help">
            별명으로 {NICK_MIN}~{NICK_MAX}자 ({trimmed.length}/{NICK_MAX})
          </span>
        </label>

        <fieldset className="field">
          <legend className="field__label">동물 캐릭터</legend>
          <div className={`animal-wheel${selectedAnimal ? ' has-selection' : ''}`} role="radiogroup" aria-label="동물 캐릭터 선택">
            <span className="animal-wheel__ring" aria-hidden />
            <div className="animal-wheel__center" aria-hidden>
              {selectedAnimal ? (
                <div key={selectedAnimal.id} className="animal-wheel__center-pick">
                  <AnimalAvatar animal={selectedAnimal.id} size={78} />
                  <span className="animal-wheel__center-name">{selectedAnimal.name}</span>
                </div>
              ) : (
                <div className="animal-wheel__placeholder">
                  <span className="animal-wheel__placeholder-mark">?</span>
                  <span className="animal-wheel__center-name muted">선택</span>
                </div>
              )}
            </div>
            {ANIMALS.map((a, i) => {
              const selected = animal === a.id;
              return (
                <button
                  type="button"
                  key={a.id}
                  role="radio"
                  aria-checked={selected}
                  aria-label={a.name}
                  title={a.name}
                  className={`animal-wheel__item${selected ? ' is-selected' : ''}`}
                  style={{ '--angle': `${(360 / ANIMALS.length) * i}deg` } as CSSProperties}
                  onClick={() => setAnimal(a.id)}
                >
                  <AnimalAvatar animal={a.id} size={40} />
                </button>
              );
            })}
          </div>
        </fieldset>

        <label className="field">
          <span className="field__label">비밀번호</span>
          <input
            className="input"
            type="password"
            inputMode="numeric"
            value={password}
            placeholder="숫자만 입력"
            onChange={(e) => setPassword(onlyDigits(e.target.value))}
            autoComplete="new-password"
          />
          <span className="field__help">숫자 {PASSWORD_MIN}자 이상 ({password.length}자)</span>
        </label>

        {serverError && <p className="field__help field__help--error">{serverError}</p>}
        <button className="btn btn--primary btn--block" type="submit" disabled={!canSignUp || busy}>
          다음: 페르소나 질문
        </button>
      </form>
    </main>
  );
}
