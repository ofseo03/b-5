import { useState, type CSSProperties } from 'react';
import { ANIMALS } from '../data/animals';
import { AnimalAvatar } from '../components/ui';
import type { AnimalId } from '../types';

const NICK_MIN = 2;
const NICK_MAX = 10;
const PASSWORD_MIN = 6;
const PASSWORD_MAX = 64;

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
    return (
      <main className="screen screen--center">
        <div className="hero__orbit" aria-hidden>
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
        <div className="hero">
          <h1 className="hero__title">B-Five</h1>
          <p className="hero__sub">페르소나부터 만나는 새로운 시작</p>
        </div>
        <div className="hero__actions">
          <button className="btn btn--primary btn--block" onClick={() => setStep('signup')}>
            회원가입
          </button>
          <button className="btn btn--ghost btn--block" onClick={() => setStep('login')}>
            로그인
          </button>
        </div>
      </main>
    );
  }

  if (step === 'login') {
    return (
      <main className="screen">
        <button className="link-btn" type="button" onClick={() => setStep('intro')}>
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
    <main className="screen">
      <button className="link-btn" type="button" onClick={() => setStep('intro')}>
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
          <div className="animal-grid" role="radiogroup">
            {ANIMALS.map((a) => (
              <button
                type="button"
                key={a.id}
                role="radio"
                aria-checked={animal === a.id}
                className={`animal-option${animal === a.id ? ' is-selected' : ''}`}
                onClick={() => setAnimal(a.id)}
              >
                <AnimalAvatar animal={a.id} size={52} />
                <span>{a.name}</span>
              </button>
            ))}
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
