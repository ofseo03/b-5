import { useState } from 'react';
import { StarDust } from '../components/ui';
import { ADULT_AGE, isAdultAge, parseAge } from '../lib/age';
import type { Api, Me } from '../api';

/**
 * 연령 입력 화면.
 * 연령을 받기 전에 가입한 사람이 로그인하면 먼저 보는 화면이다. 성인 연령을 넣어야 계속 쓸 수 있다.
 */
export function AgeGate({
  api,
  nickname,
  onDone,
  onLogout,
}: {
  api: Api;
  nickname: string;
  /** 연령이 저장되면 바뀐 내 정보를 돌려준다 */
  onDone: (user: Me) => void;
  onLogout: () => void;
}) {
  const [ageText, setAgeText] = useState('');
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const age = parseAge(ageText);
  const ageOk = isAdultAge(age);
  const underage = age !== null && !ageOk;

  return (
    <main className="screen screen--center persona-create">
      <StarDust />
      <div className="persona-create__head">
        <p className="muted">{nickname} 님, 반가워요</p>
        <h1 className="screen__title">나이를 알려 주세요</h1>
        <p className="muted center">
          똑똑은 만 {ADULT_AGE}세 이상 성인만 이용할 수 있어요. 나이는 프로필에 공개되고, 비슷한 연령대를 먼저 추천해 드려요.
        </p>
      </div>

      <form
        className="hero__actions"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ageOk || age === null || busy) return;
          setBusy(true);
          setServerError(null);
          api
            .setAge(age)
            .then(onDone)
            .catch((err: unknown) => setServerError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.'))
            .finally(() => setBusy(false));
        }}
      >
        <label className="field">
          <span className="field__label">나이</span>
          <input
            className="input"
            inputMode="numeric"
            value={ageText}
            maxLength={2}
            placeholder="만 나이 (숫자만)"
            onChange={(e) => setAgeText(e.target.value.replace(/\D+/g, '').slice(0, 2))}
            autoComplete="off"
            aria-invalid={underage}
          />
          {underage && (
            <span className="field__help field__help--error">만 {ADULT_AGE}세 이상 성인만 이용할 수 있어요.</span>
          )}
          {serverError && <span className="field__help field__help--error">{serverError}</span>}
        </label>
        <button className="btn btn--primary btn--block" type="submit" disabled={!ageOk || busy}>
          계속하기
        </button>
        <button className="btn btn--ghost btn--block" type="button" onClick={onLogout}>
          로그아웃
        </button>
      </form>
    </main>
  );
}
