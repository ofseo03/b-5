import { PageHeader } from "../components/PageHeader";
import { Notice } from "../components/ui/Display";
import { SAFETY_TIPS } from "../config/copy";

export function SafetyPage() {
  return (
    <main className="page">
      <PageHeader title="만남 전 안전 수칙" back="/" />
      <div className="page__body">
        <Notice>앱 밖에서의 만남에는 B-Five가 관여할 수 없어요. 만나기 전에 아래 내용을 꼭 확인해 주세요.</Notice>
        <ol className="stack" style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {SAFETY_TIPS.map((tip, i) => (
            <li key={tip.title} className="card stack" style={{ gap: 4 }}>
              <p style={{ fontWeight: 700 }}>
                {i + 1}. {tip.title}
              </p>
              <p className="small muted">{tip.body}</p>
            </li>
          ))}
        </ol>
        <Notice tone="info" icon="📞">
          위급한 상황이면 경찰 112, 폭력·스토킹 피해 상담은 여성긴급전화 1366(24시간)에 연락하세요.
        </Notice>
      </div>
    </main>
  );
}
