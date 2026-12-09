import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, type Api } from '../api';
import { ADMIN_KEY_MIN_LENGTH, demoAdminKeyHash, readAdminKey, verifyDemoAdminKey, writeAdminKey } from '../lib/adminKey';
import {
  SCALE_LABELS,
  SURVEY_QUESTIONS,
  SURVEY_RANGES,
  sampleSurveyData,
  summarizeSurvey,
  type Mean,
  type SurveyPhase,
  type SurveyRange,
  type SurveySummary,
} from '../lib/survey';

/**
 * 관리자 설문 결과 화면 (#admin). 관리자 키를 넣어야만 결과가 보인다.
 * 불확실성 감소 이론 A/B 실험의 집계만 보여 준다. 개별 응답이나 사용자 정보는 보이지 않는다.
 * - 서버 모드: 키를 X-Admin-Token 헤더로 보내 /api/admin/survey/summary를 받는다. 키 확인은 서버(ADMIN_TOKEN)가 한다.
 * - 데모 모드: 빌드할 때 넣은 VITE_ADMIN_KEY_HASH와 비교한 뒤, 이 기기에 저장된 설문 기록을 집계한다.
 *   해시가 없으면 화면을 열지 않는다. '예시 데이터'는 가짜 응답이며 화면에 그렇게 표시한다.
 * 키는 이 탭의 sessionStorage에만 둔다 (탭을 닫으면 사라짐).
 */

const PHASE_LABEL: Record<SurveyPhase, string> = { pre: '대화 전 (pre)', post: '실제 대화 전 (post)', followup: '후속 (followup)' };
/** 막대 길이의 기준: 0 ~ 5점 (막대는 항상 0에서 시작한다) */
const AXIS_MAX = 5;

/** 평균을 소수 둘째 자리까지. 응답이 없으면 '-' */
const fmt = (m: number | null) => (m === null ? '-' : m.toFixed(2));
const pct = (r: number | null) => (r === null ? '-' : `${Math.round(r * 1000) / 10}%`);

type Source = 'local' | 'sample';
/** 잠금 상태: 확인 중 / 잠김(키 입력) / 열림 / 이 환경에서는 열 수 없음(키 미설정) */
type Gate = 'checking' | 'locked' | 'open' | 'disabled';

export function AdminSurvey({ api, onExit }: { api: Api; onExit: () => void }) {
  const remote = api.mode === 'remote';
  const [range, setRange] = useState<SurveyRange>('30d');
  const [source, setSource] = useState<Source>('local');
  /** 지금 쓰는 관리자 키 (탭을 닫기 전까지 기억) */
  const [key, setKey] = useState(readAdminKey);
  const [gate, setGate] = useState<Gate>('checking');
  const [draft, setDraft] = useState('');
  const [summary, setSummary] = useState<SurveySummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  /** 키를 버리고 잠금 화면으로 */
  const lock = (message: string | null) => {
    writeAdminKey(null);
    setKey('');
    setSummary(null);
    setGate('locked');
    setError(message);
  };

  // 1) 잠금 확인: 서버 모드는 키가 있으면 일단 열고(서버가 401로 거절하면 다시 잠금),
  //    데모 모드는 설정된 해시와 비교한다
  useEffect(() => {
    let alive = true;
    if (!remote && !demoAdminKeyHash()) {
      setGate('disabled');
      return;
    }
    if (!key) {
      setGate('locked');
      return;
    }
    if (remote) {
      setGate('open');
      return;
    }
    setGate('checking');
    verifyDemoAdminKey(key)
      .then((ok) => {
        if (!alive) return;
        if (ok) setGate('open');
        else lock('관리자 키가 맞지 않아요.');
      })
      .catch(() => alive && lock('이 브라우저에서는 관리자 키를 확인할 수 없어요. https 주소로 열어 주세요.'));
    return () => {
      alive = false;
    };
  }, [remote, key]);

  // 2) 열린 뒤: 기간·데이터 출처가 바뀔 때마다 집계를 다시 받는다
  useEffect(() => {
    if (gate !== 'open') return;
    let alive = true;
    setError(null);
    if (!remote && source === 'sample') {
      // 예시 데이터는 화면에서 바로 집계한다 (서버·저장소를 건드리지 않음)
      const { rows, matches } = sampleSurveyData();
      setSummary(summarizeSurvey(range, rows, matches));
      return;
    }
    setLoading(true);
    api
      .surveySummary(range, key)
      .then((s) => alive && setSummary(s))
      .catch((err) => {
        if (!alive) return;
        setSummary(null);
        if (err instanceof ApiError && err.status === 401) {
          lock('관리자 키가 맞지 않아요.');
        } else if (err instanceof ApiError && err.status === 404) {
          setGate('disabled');
        } else {
          setError(err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.');
        }
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, remote, gate, range, source, key]);

  const submitKey = (e: FormEvent) => {
    e.preventDefault();
    const k = draft.trim();
    if (k.length < ADMIN_KEY_MIN_LENGTH) return;
    writeAdminKey(k);
    setError(null);
    setDraft('');
    setKey(k);
  };

  return (
    <main className="screen admin">
      <header className="admin__head">
        <div>
          <p className="admin__eyebrow">관리자 · 연구용 설문</p>
          <h1 className="admin__title">설문 결과</h1>
          <p className="admin__lead">불확실성 감소 이론 A/B 실험. A는 토키와 먼저 대화, B는 프로필만 보고 바로 실제 대화.</p>
        </div>
        <button className="btn btn--ghost btn--sm" onClick={onExit}>
          앱으로
        </button>
      </header>

      {gate === 'disabled' && (
        <div className="admin__token" role="status">
          <p className="admin__locked-title">관리자 화면이 꺼져 있어요</p>
          <p className="field__help">
            {remote
              ? '서버에 관리자 키(ADMIN_TOKEN, 16자 이상)를 설정해야 설문 결과를 볼 수 있어요.'
              : '관리자 키가 설정되지 않은 데모예요. 빌드할 때 VITE_ADMIN_KEY_HASH(관리자 키의 SHA-256)를 넣어야 설문 결과를 볼 수 있어요.'}
          </p>
        </div>
      )}

      {gate === 'checking' && <p className="muted">관리자 키를 확인하는 중…</p>}

      {gate === 'locked' && (
        <form className="admin__token" onSubmit={submitKey}>
          <p className="admin__locked-title">관리자 키가 있어야 볼 수 있어요</p>
          <label className="field__label" htmlFor="admin-key">
            관리자 키
          </label>
          <input
            id="admin-key"
            className="input"
            type="password"
            autoComplete="off"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={`${ADMIN_KEY_MIN_LENGTH}자 이상`}
          />
          <p className="field__help">이 탭을 닫으면 입력한 키는 지워져요.</p>
          {error && <p className="field__help field__help--error">{error}</p>}
          <button className="btn btn--primary btn--block" type="submit" disabled={draft.trim().length < ADMIN_KEY_MIN_LENGTH}>
            결과 보기
          </button>
        </form>
      )}

      {gate === 'open' && (
        <>
          <div className="admin__filters">
            <div className="seg" role="radiogroup" aria-label="기간">
              {SURVEY_RANGES.map((r) => (
                <button
                  key={r.id}
                  role="radio"
                  aria-checked={range === r.id}
                  className={`seg__opt${range === r.id ? ' is-on' : ''}`}
                  onClick={() => setRange(r.id)}
                >
                  {r.label}
                </button>
              ))}
            </div>
            {!remote && (
              // 데모 모드: 이 기기 기록 / 예시 데이터 (가짜)
              <div className="seg seg--two" role="radiogroup" aria-label="데이터">
                {(['local', 'sample'] as const).map((s) => (
                  <button
                    key={s}
                    role="radio"
                    aria-checked={source === s}
                    className={`seg__opt${source === s ? ' is-on' : ''}`}
                    onClick={() => setSource(s)}
                  >
                    {s === 'local' ? '이 기기 기록' : '예시 데이터'}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button className="link-btn admin__logout" onClick={() => lock(null)}>
            잠그기 (관리자 키 지우기)
          </button>

          {!remote && source === 'sample' && (
            <p className="admin__banner" role="note">
              예시 데이터: 화면 확인용으로 만든 가짜 응답이에요. 실제 결과가 아니에요.
            </p>
          )}
          {error && <p className="field__help field__help--error">{error}</p>}
          {loading && !summary && <p className="muted">불러오는 중…</p>}
          {summary && <SummaryView s={summary} />}
        </>
      )}
    </main>
  );
}

/** 집계 본문: 차트 2개 → 지표 타일 → 응답 표 → 문항 안내 */
function SummaryView({ s }: { s: SurveySummary }) {
  const { pre, post } = s.prePost;
  const totalResponses = s.responses.reduce((a, r) => a + r.total, 0);
  return (
    <div className="admin__body">
      {totalResponses === 0 && <p className="admin__empty">이 기간에는 설문 응답이 아직 없어요.</p>}

      <section className="admin-card" aria-labelledby="chart-prepost">
        <h2 className="admin-card__title" id="chart-prepost">
          A그룹 · 토키 대화 전과 후
        </h2>
        <p className="admin-card__sub">같은 A그룹의 pre와 post 평균. 높을수록 상대를 더 잘 안다고 느낌.</p>
        <Legend items={[{ key: 'pre', label: '대화 전 (pre)' }, { key: 'a', label: '대화 후 (post)' }]} />
        <BarGroup label="Q1 (역코딩) 상대가 어떤 사람인지 안다" bars={[{ key: 'pre', name: 'pre', m: pre.q1r }, { key: 'a', name: 'post', m: post.q1r }]} />
        <BarGroup label="Q2 관심사와 성향을 파악했다" bars={[{ key: 'pre', name: 'pre', m: pre.q2 }, { key: 'a', name: 'post', m: post.q2 }]} />
      </section>

      <section className="admin-card" aria-labelledby="chart-ab">
        <h2 className="admin-card__title" id="chart-ab">
          A그룹과 B그룹 · 실제 대화 직전 (post)
        </h2>
        <p className="admin-card__sub">토키와 대화한 A와 프로필만 본 B의 post 평균 비교.</p>
        <Legend items={[{ key: 'a', label: 'A그룹 (토키 대화)' }, { key: 'b', label: 'B그룹 (바로 대화)' }]} />
        <BarGroup label="Q1 (역코딩) 상대가 어떤 사람인지 안다" bars={[{ key: 'a', name: 'A', m: s.postByGroup.A.q1r }, { key: 'b', name: 'B', m: s.postByGroup.B.q1r }]} />
        <BarGroup label="Q2 관심사와 성향을 파악했다" bars={[{ key: 'a', name: 'A', m: s.postByGroup.A.q2 }, { key: 'b', name: 'B', m: s.postByGroup.B.q2 }]} />
        <BarGroup label="Q3 무엇을 이야기할지 알 것 같다" bars={[{ key: 'a', name: 'A', m: s.postByGroup.A.q3 }, { key: 'b', name: 'B', m: s.postByGroup.B.q3 }]} />
      </section>

      <section className="admin-tiles" aria-label="주요 지표">
        <Tile label="A그룹 Q4 평균" value={fmt(s.followupQ4.mean)} unit="/ 5" note={`토키 대화 소재 활용 · 응답 ${s.followupQ4.n}`} />
        <Tile label="A그룹 실제 대화 메시지" value={fmt(s.messages.A.mean)} unit="개" note={`평균 · 대화 시작 ${s.messages.A.matches}건`} />
        <Tile label="B그룹 실제 대화 메시지" value={fmt(s.messages.B.mean)} unit="개" note={`평균 · 대화 시작 ${s.messages.B.matches}건`} />
      </section>

      <section className="admin-card" aria-labelledby="table-resp">
        <h2 className="admin-card__title" id="table-resp">
          단계별 응답과 건너뛰기
        </h2>
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">그룹 · 단계</th>
              <th scope="col">응답</th>
              <th scope="col">건너뜀</th>
              <th scope="col">건너뛰기 비율</th>
            </tr>
          </thead>
          <tbody>
            {s.responses.map((r) => (
              <tr key={`${r.group}-${r.phase}`}>
                <th scope="row">
                  {r.group} · {PHASE_LABEL[r.phase]}
                </th>
                <td>{r.total}</td>
                <td>{r.skipped}</td>
                <td>{pct(r.skipRate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="admin-card admin-notes" aria-labelledby="notes">
        <h2 className="admin-card__title" id="notes">
          문항과 계산 방법
        </h2>
        <ol className="admin-notes__list">
          <li>
            <b>Q1</b> {SURVEY_QUESTIONS.q1} <span className="muted">(역문항: 6 − 점수로 계산)</span>
          </li>
          <li>
            <b>Q2</b> {SURVEY_QUESTIONS.q2}
          </li>
          <li>
            <b>Q3</b> {SURVEY_QUESTIONS.q3}
          </li>
          <li>
            <b>Q4</b> {SURVEY_QUESTIONS.q4}
          </li>
        </ol>
        <p className="admin-notes__foot">
          5점 척도 (1 {SCALE_LABELS.low} ~ 5 {SCALE_LABELS.high}). 건너뛴 응답은 평균에서 빼고 건너뛰기 비율에만 넣어요. 메시지 수는 실제 대화가 시작된
          매치의 양쪽 메시지를 셉니다. 각 사용자의 첫 3번의 매치만 설문해요.
        </p>
      </section>
    </div>
  );
}

type SeriesKey = 'pre' | 'a' | 'b';

/** 범례: 색 + 이름 (색만으로 구분하지 않도록 막대에도 이름을 붙인다) */
function Legend({ items }: { items: { key: SeriesKey; label: string }[] }) {
  return (
    <ul className="admin-legend">
      {items.map((it) => (
        <li key={it.key}>
          <span className={`admin-swatch admin-swatch--${it.key}`} aria-hidden="true" />
          {it.label}
        </li>
      ))}
    </ul>
  );
}

/** 한 문항의 가로 막대 묶음. 0~5 축, 막대 끝에 평균과 응답 수를 직접 적는다 */
function BarGroup({ label, bars }: { label: string; bars: { key: SeriesKey; name: string; m: Mean }[] }) {
  return (
    <figure className="admin-bars">
      <figcaption className="admin-bars__label">{label}</figcaption>
      {bars.map((b) => {
        const width = b.m.mean === null ? 0 : (b.m.mean / AXIS_MAX) * 100;
        const tip = b.m.mean === null ? `${b.name}: 응답 없음` : `${b.name}: 평균 ${fmt(b.m.mean)} (응답 ${b.m.n})`;
        return (
          <div className="admin-bars__row" key={b.key} title={tip}>
            <span className="admin-bars__name">{b.name}</span>
            <div className="admin-bars__track" role="img" aria-label={tip}>
              {b.m.mean !== null && <div className={`admin-bars__fill admin-bars__fill--${b.key}`} style={{ width: `${width}%` }} />}
            </div>
            <span className="admin-bars__value">
              {fmt(b.m.mean)}
              <span className="admin-bars__n">n={b.m.n}</span>
            </span>
          </div>
        );
      })}
      <div className="admin-bars__axis" aria-hidden="true">
        {[0, 1, 2, 3, 4, 5].map((t) => (
          <span key={t} style={{ left: `${(t / AXIS_MAX) * 100}%` }}>
            {t}
          </span>
        ))}
      </div>
    </figure>
  );
}

function Tile({ label, value, unit, note }: { label: string; value: string; unit: string; note: string }) {
  return (
    <div className="admin-tile">
      <p className="admin-tile__label">{label}</p>
      <p className="admin-tile__value">
        {value}
        {value !== '-' && <span className="admin-tile__unit"> {unit}</span>}
      </p>
      <p className="admin-tile__note">{note}</p>
    </div>
  );
}
