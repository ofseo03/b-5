import { EmptyState } from "../components/ui/Display";
import { Link } from "../lib/router";

export function NotFoundPage() {
  return (
    <main className="page page__body--center">
      <EmptyState icon="🧭" title="없는 페이지예요" action={<Link to="/" className="btn btn--primary btn--sm">처음으로</Link>}>
        주소를 다시 확인해 주세요.
      </EmptyState>
    </main>
  );
}
