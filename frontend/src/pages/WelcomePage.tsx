import { APP_NAME, TAGLINE } from "../config/copy";
import { ANIMAL_LOOKS } from "../config/animals";
import { Button } from "../components/ui/Button";
import { useRouter } from "../lib/router";

/** 서비스 흐름 3단계 소개 (가입 질문 수는 backend/src/domain/questions.ts의 6개) */
const STEPS = [
  { title: "가입 질문에 답하기", body: "5~10분 동안 6가지 질문에 답하면 성격·말투·취미가 담긴 내 AI 페르소나가 만들어져요." },
  { title: "상대 AI 페르소나와 먼저 대화", body: "마음에 드는 프로필의 AI 페르소나와 최대 5번까지 부담 없이 이야기해 봐요." },
  { title: "같은 방에서 진짜 대화로", body: "‘대화하기’를 누르면 같은 채팅방에서 실제 상대와 대화를 이어 가요." },
];

export function WelcomePage() {
  const { navigate } = useRouter();
  const animals = Object.values(ANIMAL_LOOKS).slice(0, 5);
  return (
    <main className="page">
      <div className="welcome">
        <div className="stack stack--lg">
          <div className="welcome__animals" aria-hidden>
            {animals.map((a) => (
              <span key={a.emoji}>{a.emoji}</span>
            ))}
          </div>
          <h1 className="welcome__logo">{APP_NAME}</h1>
          <p className="text-center pre-line muted">{TAGLINE}</p>
        </div>
        <ol className="welcome__steps" style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {STEPS.map((step, i) => (
            <li key={step.title} className="welcome__step">
              <span className="welcome__step-num">{i + 1}</span>
              <div>
                <p style={{ fontWeight: 700 }}>{step.title}</p>
                <p className="small muted">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
        <div className="stack">
          <Button variant="primary" block onClick={() => navigate("/signup")}>
            시작하기
          </Button>
          <Button variant="ghost" block onClick={() => navigate("/login")}>
            이미 계정이 있어요
          </Button>
          <p className="xsmall subtle text-center">만 19세 이상만 이용할 수 있어요. 위치 정보는 수집하지 않아요.</p>
        </div>
      </div>
    </main>
  );
}
