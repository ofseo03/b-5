import { useState } from 'react';
import { ANIMALS } from '../data/animals';
import { AnimalAvatar, Notice } from '../components/ui';
import { detectPersonalInfo } from '../lib/safety';
import type { AnimalId } from '../types';

const NICK_MIN = 2;
const NICK_MAX = 10;
/** 백엔드 비밀번호 정책과 같다: 숫자만, 6~64자 */
const PW_MIN = 6;
const PW_MAX = 64;

export function Onboarding({
  onDone,
  onLogin,
  accounts = false,
}: {
  onDone: (nickname: string, animal: AnimalId, password: string) => Promise<void> | void;
  onLogin?: (nickname: string, password: string) => Promise<void> | void;
  /** true면 비밀번호로 가입하고, 다시 들어올 때 로그인한다 (서버 모드) */
  accounts?: boolean;
}) {
  const [step, setStep] = useState<'intro' | 'form' | 'login'>('intro');
  const [nickname, setNickname] = useState('');
  const [animal, setAnimal] = useState<AnimalId | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const trimmed = nickname.trim();
  const pii = detectPersonalInfo(trimmed);
  const lengthOk = trimmed.length >= NICK_MIN && trimmed.length <= NICK_MAX;
  const passwordOk =
    !accounts || (/^\d+$/.test(password) && password.length >= PW_MIN && password.length <= PW_MAX);
  const canSubmit = lengthOk && pii.length === 0 && animal !== null && passwordOk;

  const run = (fn: () => Promise<void> | void) => {
    if (busy) return;
    setBusy(true);
    setServerError(null);
    Promise.resolve()
      .then(fn)
      .catch((err: unknown) => setServerError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.'))
      .finally(() => setBusy(false));
  };

  const passwordField = (purpose: 'new' | 'current') => (
    <label className="field">
      <span className="field__label">비밀번호</span>
      <input
        className="input"
        type="password"
        inputMode="numeric"
        value={password}
        maxLength={PW_MAX}
        placeholder={`숫자 ${PW_MIN}자리 이상`}
        onChange={(e) => setPassword(e.target.value.replace(/\D/g, ''))}
        autoComplete={purpose === 'new' ? 'new-password' : 'current-password'}
        aria-describedby="pw-help"
      />
      <span id="pw-help" className="field__help">
        {purpose === 'new'
          ? `숫자로만 ${PW_MIN}자리 이상 · 다시 들어올 때 닉네임과 함께 써요`
          : '가입할 때 정한 숫자 비밀번호'}
      </span>
    </label>
  );

  if (step === 'login') {
    const canLogin = trimmed.length > 0 && password.length > 0;
    return (
      <main className="screen">
        <h1 className="screen__title">다시 들어오기</h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!canLogin || !onLogin) return;
            run(() => onLogin(trimmed, password));
          }}
        >
          <label className="field">
            <span className="field__label">닉네임</span>
            <input
              className="input"
              value={nickname}
              maxLength={NICK_MAX}
              onChange={(e) => setNickname(e.target.value)}
              autoComplete="username"
            />
          </label>
          {passwordField('current')}
          {serverError && <p className="field__help field__help--error">{serverError}</p>}
          <button className="btn btn--primary btn--block" type="submit" disabled={!canLogin || busy}>
            로그인
          </button>
        </form>
        <button
          className="btn btn--ghost btn--block"
          onClick={() => {
            setServerError(null);
            setStep('form');
          }}
        >
          처음이에요 · 새로 만들기
        </button>
      </main>
    );
  }

  if (step === 'intro') {
    return (
      <main className="screen screen--center">
        <div className="hero">
          <div className="hero__animals" aria-hidden>
            🐱🐶🐰🦊🐻
          </div>
          <h1 className="hero__title">B-Five</h1>
          <p className="hero__sub">
            AI 페르소나와 먼저 가볍게 이야기해 보고,
            <br />
            마음이 맞으면 같은 방에서 실제 대화를 이어가요.
          </p>
        </div>
        <ol className="steps">
          <li>
            <b>1</b> 닉네임과 동물 캐릭터로 익명 시작
          </li>
          <li>
            <b>2</b> 질문에 답하고 내 페르소나 카드 만들기 (5~10분)
          </li>
          <li>
            <b>3</b> 프로필을 넘기며 상대 AI 페르소나와 모의 대화
          </li>
          <li>
            <b>4</b> '대화하기'로 같은 방에서 실제 대화 시작
          </li>
        </ol>
        <Notice title="미리 알아 두세요">
          AI 페르소나는 답변을 바탕으로 만든 소개용 캐릭터라 <b>실제 상대와 다를 수 있어요.</b>
        </Notice>
        <button className="btn btn--primary btn--block" onClick={() => setStep('form')}>
          시작하기
        </button>
        {accounts && onLogin && (
          <button className="btn btn--ghost btn--block" onClick={() => setStep('login')}>
            이미 만들었어요 · 로그인
          </button>
        )}
      </main>
    );
  }

  return (
    <main className="screen">
      <h1 className="screen__title">익명 프로필 만들기</h1>

      <Notice tone="warn" title="🔒 개인정보는 입력하지 마세요">
        실명, 연락처, 주소, 학교·직장, SNS 아이디 등은 적지 말아 주세요. B-Five는 닉네임과 동물
        캐릭터만으로 이용할 수 있어요.
      </Notice>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!canSubmit || !animal) return;
          run(() => onDone(trimmed, animal, password));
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
            aria-describedby="nick-help"
          />
          <span id="nick-help" className={`field__help${pii.length ? ' field__help--error' : ''}`}>
            {pii.length > 0
              ? `${pii.join(', ')}(으)로 보이는 내용이 있어요. 개인정보 대신 별명을 써 주세요.`
              : `실명이 아닌 별명으로 ${NICK_MIN}~${NICK_MAX}자 (${trimmed.length}/${NICK_MAX})`}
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

        {accounts && passwordField('new')}

        {serverError && <p className="field__help field__help--error">{serverError}</p>}
        <button className="btn btn--primary btn--block" type="submit" disabled={!canSubmit || busy}>
          다음: 페르소나 질문
        </button>
      </form>
      {accounts && onLogin && (
        <button
          className="btn btn--ghost btn--block"
          onClick={() => {
            setServerError(null);
            setStep('login');
          }}
        >
          이미 만들었어요 · 로그인
        </button>
      )}
    </main>
  );
}
