import { useState } from 'react';
import { ANIMALS } from '../data/animals';
import { AnimalAvatar, Notice } from '../components/ui';
import { detectPersonalInfo } from '../lib/safety';
import type { AnimalId } from '../types';

const NICK_MIN = 2;
const NICK_MAX = 10;

export function Onboarding({ onDone }: { onDone: (nickname: string, animal: AnimalId) => Promise<void> | void }) {
  const [step, setStep] = useState<'intro' | 'form'>('intro');
  const [nickname, setNickname] = useState('');
  const [animal, setAnimal] = useState<AnimalId | null>(null);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const trimmed = nickname.trim();
  const pii = detectPersonalInfo(trimmed);
  const lengthOk = trimmed.length >= NICK_MIN && trimmed.length <= NICK_MAX;
  const canSubmit = lengthOk && pii.length === 0 && animal !== null;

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
          if (!canSubmit || !animal || busy) return;
          setBusy(true);
          setServerError(null);
          Promise.resolve(onDone(trimmed, animal))
            .catch((err: unknown) => setServerError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.'))
            .finally(() => setBusy(false));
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

        {serverError && <p className="field__help field__help--error">{serverError}</p>}
        <button className="btn btn--primary btn--block" type="submit" disabled={!canSubmit || busy}>
          다음: 페르소나 질문
        </button>
      </form>
    </main>
  );
}
