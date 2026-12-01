// 가입: 닉네임 · 비밀번호 → 동물 캐릭터 → 확인.
// 백엔드(POST /api/users)는 닉네임·동물·비밀번호만 받는다. 페르소나에 필요 없는 개인정보(성별·나이·연락처 등)는 묻지 않는다.
import { useState } from "react";
import { AnimalPicker } from "../components/AnimalPicker";
import { PageHeader } from "../components/PageHeader";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Display";
import { Checkbox, TextField } from "../components/ui/Field";
import { PRIVACY_NOTICE } from "../config/copy";
import { useAuth } from "../context/AuthContext";
import { api, ApiError, errorMessage } from "../lib/api";
import { useRouter } from "../lib/router";
import type { AnimalId } from "../lib/types";

/** 백엔드 규칙과 같게 맞춘 입력 검사 (backend/src/service.ts createUser, password.ts) */
const NICK_MIN = 2;
const NICK_MAX = 10;
const PASSWORD_RE = /^\d{6,64}$/;
const STEP_TITLES = ["닉네임 정하기", "동물 캐릭터 고르기", "마지막으로 확인해요"];

export function SignupPage() {
  const { setMe } = useAuth();
  const { navigate } = useRouter();
  const [step, setStep] = useState(0);
  const [nickname, setNickname] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [animal, setAnimal] = useState<AnimalId | null>(null);
  // 아래 두 확인은 서버로 보내지 않는 화면 안의 동의 절차다
  const [adult, setAdult] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const nick = nickname.trim();
  const nickOk = nick.length >= NICK_MIN && nick.length <= NICK_MAX;
  const pwOk = PASSWORD_RE.test(password);
  const step0Ok = nickOk && pwOk && password === password2;
  const step2Ok = adult && privacy;

  const submit = async () => {
    if (!animal) return;
    setBusy(true);
    setErrors({});
    try {
      const res = await api.signup({ nickname: nick, password, animal });
      setMe(res.me);
      navigate("/onboarding", { replace: true });
    } catch (err) {
      // 닉네임 중복·형식 오류는 해당 단계로 돌아가 칸 아래에 보여 준다
      if (err instanceof ApiError && Object.keys(err.fields).length) {
        setErrors(err.fields);
        if (err.fields.nickname || err.fields.password) setStep(0);
        else if (err.fields.animal) setStep(1);
      } else {
        setErrors({ _: errorMessage(err) });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="page">
      <PageHeader
        title={STEP_TITLES[step]}
        back={step === 0 ? "/" : undefined}
        right={
          step > 0 ? (
            <Button variant="text" onClick={() => setStep(step - 1)}>
              이전
            </Button>
          ) : null
        }
      />
      <div className="page__body">
        <div className="step-dots" aria-label={`${step + 1}/3 단계`}>
          {[0, 1, 2].map((i) => (
            <span key={i} className={`step-dots__dot ${i === step ? "step-dots__dot--active" : ""}`} />
          ))}
        </div>

        {step === 0 ? (
          <div className="stack stack--lg">
            <Notice>닉네임만 다른 사람에게 보여요. 실명이나 연락처처럼 나를 알아볼 수 있는 정보는 넣지 마세요.</Notice>
            <TextField
              label="닉네임"
              value={nickname}
              onChange={(v) => {
                setNickname(v);
                if (errors.nickname) setErrors({});
              }}
              maxLength={NICK_MAX}
              placeholder="예: 산책하는 수달"
              autoComplete="username"
              error={errors.nickname ?? (nick && !nickOk ? `별명으로 ${NICK_MIN}~${NICK_MAX}자로 지어 주세요.` : null)}
              hint={`별명으로 ${NICK_MIN}~${NICK_MAX}자 (${nick.length}/${NICK_MAX})`}
            />
            <TextField
              label="비밀번호"
              type="password"
              inputMode="numeric"
              value={password}
              onChange={(v) => setPassword(v.replace(/\D/g, ""))}
              autoComplete="new-password"
              hint="숫자 6자 이상"
              error={errors.password ?? (password && !pwOk ? "숫자만 6자 이상으로 만들어 주세요." : null)}
            />
            <TextField
              label="비밀번호 확인"
              type="password"
              inputMode="numeric"
              value={password2}
              onChange={(v) => setPassword2(v.replace(/\D/g, ""))}
              autoComplete="new-password"
              error={password2 && password !== password2 ? "비밀번호가 서로 달라요." : null}
            />
            <Button variant="primary" block disabled={!step0Ok} onClick={() => setStep(1)}>
              다음
            </Button>
          </div>
        ) : null}

        {step === 1 ? (
          <div className="stack stack--lg">
            <p className="muted small">프로필 사진 대신 동물 캐릭터로 나를 표현해요.</p>
            <AnimalPicker animal={animal} onChange={setAnimal} />
            {errors.animal ? <p className="field__error">{errors.animal}</p> : null}
            <Button variant="primary" block disabled={!animal} onClick={() => setStep(2)}>
              다음
            </Button>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="stack stack--lg">
            <div className="stack">
              <Checkbox checked={adult} onChange={setAdult}>
                <strong>(필수)</strong> 만 19세 이상이에요.
              </Checkbox>
              <Checkbox checked={privacy} onChange={setPrivacy}>
                <strong>(필수)</strong> {PRIVACY_NOTICE}
              </Checkbox>
            </div>
            {errors._ ? <p className="field__error">{errors._}</p> : null}
            <Button variant="primary" block disabled={!step2Ok} loading={busy} onClick={submit}>
              가입하고 가입 질문 시작하기
            </Button>
          </div>
        ) : null}
      </div>
    </main>
  );
}
