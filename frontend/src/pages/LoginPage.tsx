import { useState, type FormEvent } from "react";
import { PageHeader } from "../components/PageHeader";
import { Button } from "../components/ui/Button";
import { TextField } from "../components/ui/Field";
import { useAuth } from "../context/AuthContext";
import { api, errorMessage } from "../lib/api";
import { Link, useRouter } from "../lib/router";

/** 닉네임 + 숫자 비밀번호 로그인 (POST /api/auth/login) */
export function LoginPage() {
  const { setMe } = useAuth();
  const { navigate, search } = useRouter();
  const [nickname, setNickname] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.login(nickname.trim(), password);
      setMe(res.me);
      const next = search.get("next");
      const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : null;
      navigate(res.me.persona_ready ? safeNext ?? "/discover" : "/onboarding", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="page">
      <PageHeader title="로그인" back="/" />
      <form className="page__body" onSubmit={submit}>
        <TextField label="닉네임" value={nickname} onChange={setNickname} autoComplete="username" required />
        <TextField label="비밀번호" type="password" inputMode="numeric" value={password} onChange={setPassword} autoComplete="current-password" required error={error} />
        <Button type="submit" variant="primary" block loading={busy} disabled={!nickname || !password}>
          로그인
        </Button>
        <p className="small muted text-center">
          처음이신가요? <Link to="/signup">가입하기</Link>
        </p>
      </form>
    </main>
  );
}
