import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError, type Api } from '../api';
import { AdminSafety, type AdminSafetyKind } from './AdminSafety';
import { ADMIN_PASSWORD_MIN, verifyDemoPassword } from '../lib/adminPassword';
import {
  SURVEY_RANGES,
  SURVEY_ROLES,
  sampleSurveyData,
  summarizeSurvey,
  type Mean,
  type SurveyPhase,
  type SurveyRange,
  type SurveyRole,
  type SurveySummary,
  type TurnsBucket,
} from '../lib/survey';

/**
 * 관리자 모드: 설문 결과 확인 (마이 → '관리자 모드').
 * 비밀번호를 넣으면 결과 칸이 바로 뜬다. 비밀번호는 이 화면이 열려 있는 동안 메모리에만 두고
 * 어디에도 저장하지 않으므로, 화면을 닫으면 다음에는 다시 입력해야 한다 (한 번만 보기).
 * - 서버 모드: 비밀번호를 서버가 확인한다 (로그인 + X-Admin-Password, 틀린 횟수 제한).
 * - 데모 모드: 비밀번호 해시와 비교한 뒤 이 기기에 저장된 설문 기록을 집계한다. '예시 데이터'는 가짜이며 그렇게 표시한다 (데모 모드에만 있다).
 * 설문은 개별 응답 대신 집계만 보여 주고, 신고·자동 감지는 별도 보기에서 읽는다.
 * 요청한 사람과 요청을 받은 사람의 응답은 섞지 않고 역할을 골라 따로 본다 (그룹도 역할마다 본인 행동으로 정해진다).
 */

/**
 * 역할마다 달라지는 문구. 두 역할 모두 A = 토키 대화 없음, B = 토키와 대화이고, 사전 설문의 위치만 다르다
 * (요청한 사람은 '대화하기'를 누를 때, 받은 사람은 '수락'을 누를 때)
 */
const ROLE_COPY: Record<
  SurveyRole,
  { pre: string; a: string; aNote: string; bNote: string; undecidedNote: string; preWhen: string; abSub: string; toki: string }
> = {
  initiator: {
    pre: '대화 신청 전 (pre)',
    a: '바로 대화하기',
    aNote: '토키 대화 없이 요청한 매칭',
    bNote: '토키에게 먼저 말을 건 매칭',
    undecidedNote: '사전 설문 뒤 아직 고르지 않음',
    preWhen: "'대화하기'를 누를 때",
    abSub: '토키 대화 없이 바로 요청한 A와 토키와 대화한 B의 post 평균 비교.',
    toki: '토키 대화 없이 바로 요청',
  },
  partner: {
    pre: '대화 수락 전 (pre)',
    a: '바로 수락하기',
    aNote: '토키 대화 없이 수락한 요청',
    bNote: '요청한 사람의 토키에게 말을 건 요청',
    // 토키와 대화하지 않고 거절해 닫힌 요청도 그룹이 없어 여기에 들어간다
    undecidedNote: '수락도 토키 대화도 하지 않은 요청',
    preWhen: "'수락'을 누를 때",
    abSub: '토키 대화 없이 바로 수락한 A와 요청한 사람의 토키와 대화한 B의 post 평균 비교.',
    toki: '토키 대화 없이 바로 수락',
  },
};
const phaseLabel = (phase: SurveyPhase, role: SurveyRole) =>
  phase === 'pre' ? ROLE_COPY[role].pre : phase === 'post' ? '내 메시지 3개 후 (post)' : '후속 (followup)';
/** 막대 길이의 기준: 0 ~ 5점 (막대는 항상 0에서 시작한다) */
const AXIS_MAX = 5;

/** 평균을 소수 둘째 자리까지. 응답이 없으면 '-' */
const fmt = (m: number | null) => (m === null ? '-' : m.toFixed(2));
const pct = (r: number | null) => (r === null ? '-' : `${Math.round(r * 1000) / 10}%`);


/** 오류를 화면 문구로 (비밀번호 틀림·시도 제한은 서버 문구를 그대로) */
function messageOf(err: unknown): string {
  if (err instanceof ApiError && err.status === 404) return '이 서버에서는 관리자 모드를 쓸 수 없어요.';
  return err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요.';
}

export function AdminSurvey({ api, onExit }: { api: Api; onExit: () => void }) {
  const remote = api.mode === 'remote';
  const [range, setRange] = useState<SurveyRange>('30d');
  /** 누구의 응답을 볼지: 요청한 사람 / 요청을 받은 사람 (섞어서 보여 주지 않는다) */
  const [role, setRole] = useState<SurveyRole>('initiator');
  /** 예시 데이터(가짜) 사용 여부. 기본은 꺼짐이고, 화면을 열 때마다 꺼진 상태로 시작한다 */
  const [useSample, setUseSample] = useState(false);
  /** 확인된 비밀번호. null이면 잠김 (이 화면을 닫으면 사라진다) */
  const [password, setPassword] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [checking, setChecking] = useState(false);
  /** 집계와 그 집계의 역할 (역할을 바꾼 직후 이전 역할의 숫자에 새 역할의 문구가 붙지 않게 함께 둔다) */
  const [summary, setSummary] = useState<{ role: SurveyRole; data: SurveySummary } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<'survey' | AdminSafetyKind>('survey');
  const lock = useCallback((message: string) => {
    setPassword(null);
    setSummary(null);
    setView('survey');
    setError(message);
  }, []);

  /** 집계 불러오기: 예시 데이터를 켜면 화면에서 바로 만든 가짜 집계, 끄면 실제 기록 (서버 모드는 비밀번호를 함께 보낸다) */
  const load = (pw: string, r: SurveyRange, sample: boolean, who: SurveyRole): Promise<SurveySummary> => {
    if (sample) {
      const { rows, matches } = sampleSurveyData(Date.now(), who);
      return Promise.resolve(summarizeSurvey(r, rows, matches));
    }
    return api.surveySummary(r, pw, who);
  };


  // 결과 칸이 열린 뒤: 기간·역할·데이터 출처를 바꾸면 다시 집계한다
  useEffect(() => {
    if (password === null) return;
    let alive = true;
    const who = role;
    load(password, range, useSample, who)
      .then((s) => {
        if (!alive) return;
        setSummary({ role: who, data: s });
        setError(null);
      })
      .catch((err) => {
        if (!alive) return;
        // 서버에서 비밀번호가 더는 통하지 않으면(변경·시도 제한) 다시 잠근다
        if (err instanceof ApiError && (err.status === 403 || err.status === 429)) {
          setPassword(null);
          setSummary(null);
        }
        setError(messageOf(err));
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [password, range, role, useSample]);

  /** 비밀번호 확인: 서버 모드는 첫 집계 요청으로 서버가 확인, 데모 모드는 해시 비교 */
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const pw = draft.trim();
    if (pw.length < ADMIN_PASSWORD_MIN || checking) return;
    setChecking(true);
    setError(null);
    try {
      if (!remote && !(await verifyDemoPassword(pw))) throw new Error('관리자 비밀번호가 맞지 않아요.');
      // 비밀번호 확인은 늘 실제 기록으로 한다 (서버 모드는 서버가 확인)
      setSummary({ role, data: await load(pw, range, false, role) });
      setPassword(pw);
      setDraft('');
    } catch (err) {
      setError(err instanceof TypeError ? '이 브라우저에서는 비밀번호를 확인할 수 없어요. https 주소로 열어 주세요.' : messageOf(err));
    } finally {
      setChecking(false);
    }
  };

  return (
    <main className="screen admin">
      <header className="admin__head">
        {/* 잠긴 화면은 참가자 누구나 열 수 있으므로, 실험이 무엇을 비교하는지는 비밀번호를 넣은 뒤에만 보여 준다 */}
        {password === null ? (
          <div>
            <p className="admin__eyebrow">관리자 모드</p>
            <h1 className="admin__title">관리자 확인</h1>
          </div>
        ) : (
          <div>
            <p className="admin__eyebrow">관리자 모드 · {view === 'survey' ? '연구용 설문' : '안전 기록'}</p>
            <h1 className="admin__title">{view === 'survey' ? '설문 결과' : view === 'reports' ? '신고 내역' : '자동 감지 기록'}</h1>
            {view === 'survey' && (
              <p className="admin__lead">
                불확실성 감소 이론 A/B 실험. A는 토키 대화 없이 바로 실제 대화, B는 토키와 먼저 대화. 요청한 사람과 요청을 받은 사람 모두 본인 행동으로 나뉘어요. 성별과 상관없이 같은 기준.
              </p>
            )}
          </div>
        )}
        <button className="btn btn--ghost btn--sm" onClick={onExit}>
          닫기
        </button>
      </header>

      {password === null ? (
        <form className="admin__token" onSubmit={submit}>
          <p className="admin__locked-title">관리자 비밀번호를 입력해 주세요</p>
          <label className="field__label" htmlFor="admin-password">
            비밀번호
          </label>
          <input
            id="admin-password"
            className="input admin__pin"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="비밀번호"
          />
          <p className="field__help">이번 한 번만 열려요. 화면을 닫으면 다시 입력해야 해요.</p>
          {error && (
            <p className="field__help field__help--error" role="alert">
              {error}
            </p>
          )}
          <button className="btn btn--primary btn--block" type="submit" disabled={draft.trim().length < ADMIN_PASSWORD_MIN || checking}>
            {checking ? '확인하는 중…' : '확인'}
          </button>
        </form>
      ) : (
        <>
          <div className="admin__view-switch" aria-label="관리자 기록 보기">
            {([
              ['survey', '설문 결과'],
              ['reports', '신고 내역'],
              ['moderation', '자동 감지'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`btn btn--ghost btn--sm${view === id ? ' is-on' : ''}`}
                aria-pressed={view === id}
                onClick={() => setView(id)}
              >
                {label}
              </button>
            ))}
          </div>
          {view !== 'survey' && <AdminSafety key={view} api={api} kind={view} password={password} onLocked={lock} />}
          {view === 'survey' && (
            <>
              <div className="admin__filters">
                <div className="seg seg--two" role="radiogroup" aria-label="응답자">
                  {SURVEY_ROLES.map((r) => (
                    <button
                      key={r.id}
                      role="radio"
                      aria-checked={role === r.id}
                      className={`seg__opt${role === r.id ? ' is-on' : ''}`}
                      onClick={() => setRole(r.id)}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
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
              </div>
              {/* 예시 데이터 사용 켜기/끄기: 켜면 가짜 응답으로 만든 화면 확인용 집계를 보여 준다.
                  데모 모드에서만 둔다: 실제 응답이 쌓이는 서버 모드에서는 꾸민 결과가 실제 결과처럼 쓰이지 않게 숨긴다 */}
              {!remote && (
                <button
                  type="button"
                  className={`admin-toggle${useSample ? ' is-on' : ''}`}
                  aria-pressed={useSample}
                  onClick={() => setUseSample((v) => !v)}
                >
                  <span className="admin-toggle__track" aria-hidden="true">
                    <span className="admin-toggle__knob" />
                  </span>
                  <span className="admin-toggle__text">
                    예시 데이터 사용 <b>{useSample ? '켜짐' : '꺼짐'}</b>
                  </span>
                </button>
              )}

              {useSample ? (
                <p className="admin__banner" role="note">
                  예시 데이터: 화면 확인용으로 만든 가짜 응답이에요. 실제 결과가 아니에요. 보고서나 발표에는 쓰지 마세요.
                </p>
              ) : (
                <p className="admin__source">{remote ? '서버에 저장된 실제 응답이에요.' : '이 기기에 저장된 실제 응답이에요.'}</p>
              )}
              {error && <p className="field__help field__help--error">{error}</p>}
              {summary && <SummaryView s={summary.data} role={summary.role} />}
            </>
          )}
        </>
      )}
    </main>
  );
}

/** 집계 본문: 그룹이 나뉜 방식 → 차트 2개 → 지표 타일 → 응답 표 */
function SummaryView({ s, role }: { s: SurveySummary; role: SurveyRole }) {
  const copy = ROLE_COPY[role];
  const { A, B } = s.prePost;
  const totalResponses = s.responses.reduce((a, r) => a + r.total, 0);
  /** 그룹별 pre → post 막대 4개 (pre는 같은 색, post는 그룹 색) */
  const prePostBars = (item: 'q1r' | 'q2') => [
    { key: 'pre' as const, id: 'a-pre', name: 'A 전', m: A.pre[item] },
    { key: 'a' as const, id: 'a-post', name: 'A 후', m: A.post[item] },
    { key: 'pre' as const, id: 'b-pre', name: 'B 전', m: B.pre[item] },
    { key: 'b' as const, id: 'b-post', name: 'B 후', m: B.post[item] },
  ];
  return (
    <div className="admin__body">
      {totalResponses === 0 && <p className="admin__empty">이 기간에는 설문 응답이 아직 없어요.</p>}

      {/* 그룹은 가입할 때 나누지 않고, 매칭에서 본인이 한 행동으로 정해진다 (받은 사람은 받은 요청 기준) */}
      <section className="admin-tiles" aria-label="그룹이 나뉜 매칭 수">
        <Tile label={`A · ${copy.a}`} value={String(s.choice.A)} unit="건" note={copy.aNote} />
        <Tile label="B · 토키와 대화" value={String(s.choice.B)} unit="건" note={copy.bNote} />
        <Tile label="아직 미정" value={String(s.choice.undecided)} unit="건" note={copy.undecidedNote} />
      </section>

      <section className="admin-card" aria-labelledby="chart-prepost">
        <h2 className="admin-card__title" id="chart-prepost">
          그룹별 · 사전(pre)과 사후(post)
        </h2>
        <p className="admin-card__sub">
          사전 설문은 {copy.preWhen}, 사후 설문은 실제 대화에서 내가 메시지를 3개 보낸 뒤에 받아요. 높을수록 상대를 더 잘 안다고 느낌.
        </p>
        <Legend items={[{ key: 'pre', label: '사전 (pre)' }, { key: 'a', label: 'A 사후' }, { key: 'b', label: 'B 사후' }]} />
        <BarGroup label="Q1 (역코딩) 상대가 어떤 사람인지 안다" bars={prePostBars('q1r')} />
        <BarGroup label="Q2 관심사와 성향을 파악했다" bars={prePostBars('q2')} />
      </section>

      <section className="admin-card" aria-labelledby="chart-ab">
        <h2 className="admin-card__title" id="chart-ab">
          A와 B · 내 메시지 3개 후 (post)
        </h2>
        <p className="admin-card__sub">{copy.abSub}</p>
        <Legend items={[{ key: 'a', label: `A (${copy.a})` }, { key: 'b', label: 'B (토키와 대화)' }]} />
        <BarGroup label="Q1 (역코딩) 상대가 어떤 사람인지 안다" bars={[{ key: 'a', name: 'A', m: s.postByGroup.A.q1r }, { key: 'b', name: 'B', m: s.postByGroup.B.q1r }]} />
        <BarGroup label="Q2 관심사와 성향을 파악했다" bars={[{ key: 'a', name: 'A', m: s.postByGroup.A.q2 }, { key: 'b', name: 'B', m: s.postByGroup.B.q2 }]} />
        <BarGroup label="Q3 무엇을 이야기할지 알 것 같다" bars={[{ key: 'a', name: 'A', m: s.postByGroup.A.q3 }, { key: 'b', name: 'B', m: s.postByGroup.B.q3 }]} />
      </section>

      <TurnsEffectCard effect={s.turnsEffect} role={role} />

      <section className="admin-tiles" aria-label="주요 지표">
        <Tile label="B Q4 평균" value={fmt(s.followupQ4.mean)} unit="/ 5" note={`토키 대화 소재 활용 · 응답 ${s.followupQ4.n}`} />
        <Tile label="A 실제 대화 메시지" value={fmt(s.messages.A.mean)} unit="개" note={`평균 · 대화 시작 ${s.messages.A.matches}건`} />
        <Tile label="B 실제 대화 메시지" value={fmt(s.messages.B.mean)} unit="개" note={`평균 · 대화 시작 ${s.messages.B.matches}건`} />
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
                  {r.group} · {phaseLabel(r.phase, role)}
                </th>
                <td>{r.total}</td>
                <td>{r.skipped}</td>
                <td>{pct(r.skipRate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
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
function BarGroup({ label, bars }: { label: string; bars: { key: SeriesKey; id?: string; name: string; m: Mean }[] }) {
  return (
    <figure className="admin-bars">
      <figcaption className="admin-bars__label">{label}</figcaption>
      {bars.map((b) => {
        const width = b.m.mean === null ? 0 : (b.m.mean / AXIS_MAX) * 100;
        const tip = b.m.mean === null ? `${b.name}: 응답 없음` : `${b.name}: 평균 ${fmt(b.m.mean)} (응답 ${b.m.n})`;
        return (
          <div className="admin-bars__row" key={b.id ?? b.key} title={tip}>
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

/** 묶음의 세 문항 평균 (Q1 역코딩·Q2·Q3). 응답이 없으면 null */
function compositeOf(b: TurnsBucket): number | null {
  const ms = [b.q1r.mean, b.q2.mean, b.q3.mean].filter((m): m is number => m !== null);
  return ms.length === 3 ? Math.round((ms.reduce((a, b) => a + b, 0) / 3) * 100) / 100 : null;
}

/** 상관계수를 말로: 크기 기준은 흔히 쓰는 0.1 / 0.3 / 0.5 */
function trendText(r: number | null, n: number): string {
  if (r === null) return `응답 ${n}개 · 응답이 더 모이면 경향을 계산해요`;
  const size = Math.abs(r) >= 0.5 ? '뚜렷한' : Math.abs(r) >= 0.3 ? '중간 정도의' : Math.abs(r) >= 0.1 ? '약한' : '거의 없는';
  const dir = Math.abs(r) < 0.1 ? '' : r > 0 ? ' (대화를 많이 할수록 점수가 높음)' : ' (대화를 많이 할수록 점수가 낮음)';
  return `상관계수 r = ${r.toFixed(2)} · ${size} 관계${dir} · 응답 ${n}개 · 참고용`;
}

/**
 * 추천 1순위 통계: 토키 대화 횟수(0~8회)별 post 점수. 0회는 A(토키 대화 없이 바로 요청·수락), 1~8회는 B.
 * 받은 사람 집계에서는 받은 사람이 요청한 사람의 토키와 대화한 횟수다.
 * 막대 = 세 문항 평균(Q1 역코딩·Q2·Q3, 0~5점), 막대 위 = 평균, 아래 = 횟수와 응답 수.
 * 아래 표에 문항별 평균을 함께 둔다 (그래프를 읽기 어려운 경우를 위한 표 보기).
 */
function TurnsEffectCard({ effect, role }: { effect: SurveySummary['turnsEffect']; role: SurveyRole }) {
  return (
    <section className="admin-card" aria-labelledby="chart-turns">
      <h2 className="admin-card__title" id="chart-turns">
        토키 대화 횟수별 점수
      </h2>
      <p className="admin-card__sub">
        내 메시지 3개 후(post) 세 문항 평균. 0회는 A({ROLE_COPY[role].toki}), 1~8회는 B. 토키와 많이 대화할수록 상대를 더 잘 안다고 느끼는지 봐요.
      </p>
      <div className="admin-turns" role="img" aria-label={`토키 대화 횟수별 세 문항 평균. ${trendText(effect.trend.r, effect.trend.n)}`}>
        {effect.buckets.map((b) => {
          const m = compositeOf(b);
          const n = b.q2.n;
          return (
            <div className="admin-turns__col" key={b.turns} title={m === null ? `${b.turns}회: 응답 없음` : `${b.turns}회: 평균 ${fmt(m)} (응답 ${n})`}>
              <span className="admin-turns__value">{fmt(m)}</span>
              <div className="admin-turns__track">
                {m !== null && <div className="admin-turns__fill" style={{ height: `${(m / AXIS_MAX) * 100}%` }} />}
              </div>
              <span className="admin-turns__label">{b.turns}회</span>
              <span className="admin-turns__n">n={n}</span>
            </div>
          );
        })}
      </div>
      <p className="admin-turns__trend">{trendText(effect.trend.r, effect.trend.n)}</p>
      <table className="admin-table admin-table--compact">
        <thead>
          <tr>
            <th scope="col">대화 횟수</th>
            <th scope="col">Q1 역코딩</th>
            <th scope="col">Q2</th>
            <th scope="col">Q3</th>
          </tr>
        </thead>
        <tbody>
          {effect.buckets.map((b) => (
            <tr key={b.turns}>
              <th scope="row">{b.turns}회</th>
              <td>{fmt(b.q1r.mean)}</td>
              <td>{fmt(b.q2.mean)}</td>
              <td>{fmt(b.q3.mean)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
