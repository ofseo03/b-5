import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { GuideHelpButton, GuideTour } from '../components/GuideTour';
import { ME_STEPS } from '../components/guideSteps';
import { ProfileAvatar, ExplorePeek, Notice, Sheet, StarDust, ThemeGlyph } from '../components/ui';
import { StatusMessage } from '../components/StatusMessage';
import { markGuideSeen, shouldShowGuide } from '../lib/guide';
import { avatarTint } from '../data/photos';
import {
  DRAG_SLOP,
  REVEAL_MAX,
  SWIPE_THRESHOLD,
  beginGesture,
  freshVelocity,
  haptic,
  isSwipeTriggered,
  rubberBand,
  setGestureContinuation,
  updateGestureVelocity,
  type GestureTrack,
} from '../lib/motion';
import { THEME_EVENT, THEME_OPTIONS, getThemePref, setThemePref, type Appearance } from '../lib/theme';
import type { Api, BlockedProfile, PublicProfile } from '../api';
import type { AnimalId } from '../types';


export function MyPage({
  nickname,
  animal,
  photo,
  exploreProfile,
  introApi,
  onBack,
  onReset,
  onLogout,
  onAdmin,
  loadBlocks,
  onUnblock,
  accounts,
  onChangePassword,
}: {
  /** 서버 모드처럼 비밀번호로 로그인하는 계정이면 true */
  accounts: boolean;
  onChangePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  loadBlocks: () => Promise<BlockedProfile[]>;
  onUnblock: (profileId: string) => Promise<void>;
  nickname: string;
  animal: AnimalId | null;
  /** 가입할 때 고른 사람 캐릭터 사진 (없으면 동물 캐릭터) */
  photo?: string | null | undefined;
  /** 둘러보기 미리보기용 현재 프로필 */
  exploreProfile: PublicProfile | null;
  /** 상태 메시지(한 줄 소개) 불러오기·AI 추천·저장 */
  introApi: Pick<Api, 'mode' | 'getIntro' | 'suggestIntros' | 'setIntro'>;
  /** 아래로 스와이프하면 둘러보기로 돌아간다 */
  onBack: () => void;
  /** 탈퇴. 실패하면 오류를 던진다 (시트에 그대로 보여 준다) */
  onReset: () => Promise<void>;
  /** 로그아웃: 이 기기에서만 나간다 (계정은 그대로) */
  onLogout: () => void;
  /** 관리자 모드 열기 (비밀번호를 넣어야 설문 결과가 보인다) */
  onAdmin: () => void;
}) {
  /** 처음 들어올 때 한 번: 내 카드 화면 사용법 */
  const [showGuide, setShowGuide] = useState(() => shouldShowGuide('me'));
  const [confirm, setConfirm] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [logoutOpen, setLogoutOpen] = useState(false);

  /** 탈퇴: 두 번 눌러도 한 번만 보내고, 처리 중에는 시트를 닫지 못하게 한다 */
  const submitReset = () => {
    if (resetBusy) return;
    setResetBusy(true);
    setResetError(null);
    onReset()
      .catch((err: unknown) => setResetError(err instanceof Error ? err.message : '탈퇴하지 못했어요. 잠시 뒤 다시 해 주세요.'))
      .finally(() => setResetBusy(false));
  };
  const [themePref, setThemePrefState] = useState<Appearance>(() => getThemePref());
  useEffect(() => {
    const sync = () => setThemePrefState(getThemePref());
    window.addEventListener(THEME_EVENT, sync);
    return () => window.removeEventListener(THEME_EVENT, sync);
  }, []);
  const [pwOpen, setPwOpen] = useState(false);
  const [pw, setPw] = useState({ current: '', next: '', again: '' });
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwDone, setPwDone] = useState(false);

  // 가입과 같은 정책: 숫자만 6~64자
  const pwProblem = !/^\d{6,64}$/.test(pw.next)
    ? '새 비밀번호는 숫자로만 6자리 이상 정해 주세요.'
    : pw.next !== pw.again
      ? '새 비밀번호가 서로 달라요.'
      : pw.next === pw.current
        ? '지금과 다른 비밀번호로 정해 주세요.'
        : null;

  const openPw = () => {
    setPw({ current: '', next: '', again: '' });
    setPwError(null);
    setPwDone(false);
    setPwOpen(true);
  };

  const submitPw = () => {
    if (pwProblem || !pw.current || pwBusy) return;
    setPwBusy(true);
    setPwError(null);
    onChangePassword(pw.current, pw.next)
      .then(() => setPwDone(true))
      .catch((err: unknown) => setPwError(err instanceof Error ? err.message : '바꾸지 못했어요.'))
      .finally(() => setPwBusy(false));
  };

  const pwField = (key: 'current' | 'next' | 'again', label: string, autoComplete: string) => (
    <label className="field">
      <span className="field__label">{label}</span>
      <input
        className="input"
        type="password"
        inputMode="numeric"
        maxLength={64}
        value={pw[key]}
        autoComplete={autoComplete}
        // 아이폰 '강력한 암호'가 숫자만 만들도록 (가입 화면과 같은 규칙)
        {...(autoComplete === 'new-password' ? { passwordrules: 'required: digit; allowed: digit; minlength: 6;' } : {})}
        onChange={(e) => {
          setPwError(null);
          setPw((p) => ({ ...p, [key]: e.target.value.replace(/\D/g, '') }));
        }}
      />
    </label>
  );
  const [blocksOpen, setBlocksOpen] = useState(false);
  const [blocks, setBlocks] = useState<BlockedProfile[] | null>(null);
  const [blocksError, setBlocksError] = useState<string | null>(null);

  const openBlocks = () => {
    setBlocks(null);
    setBlocksError(null);
    setBlocksOpen(true);
    loadBlocks()
      .then(setBlocks)
      .catch((err: unknown) => setBlocksError(err instanceof Error ? err.message : '불러오지 못했어요.'));
  };

  const unblock = (id: string) => {
    setBlocksError(null);
    onUnblock(id)
      .then(() => setBlocks((list) => (list ? list.filter((b) => b.profile.id !== id) : list)))
      .catch((err: unknown) => setBlocksError(err instanceof Error ? err.message : '풀지 못했어요.'));
  };
  const [dy, setDy] = useState(0);
  const [snapping, setSnapping] = useState(false);
  const gestureRef = useRef<GestureTrack | null>(null);
  const suppressClickRef = useRef(false);
  const sectionRef = useRef<HTMLElement | null>(null);
  /** 내용이 화면보다 길어 스크롤이 필요한지 (작은 휴대폰). 대화방 목록과 같은 방식 */
  const [scrollable, setScrollable] = useState(false);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const measure = () => {
      const totalH = Math.max(el.scrollHeight, document.documentElement.scrollHeight);
      setScrollable(totalH > window.innerHeight + 2);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  // 스크롤되는 화면에서는 맨 위에서 아래로 당길 때만 브라우저 스크롤 대신 '둘러보기로 돌아가기'를 우선한다
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || !scrollable) return;
    let startY = 0;
    let startedAtTop = false;
    const onTouchStart = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (e.touches.length !== 1 || !touch) return;
      startY = touch.clientY;
      startedAtTop = window.scrollY <= 0;
    };
    const onTouchMove = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (e.touches.length !== 1 || !touch) return;
      if (startedAtTop && touch.clientY > startY + 4 && e.cancelable) e.preventDefault();
    };
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
    };
  }, [scrollable]);

  /** 아래로 드래그: 화면이 아래로 밀리며 위쪽에서 둘러보기가 점점 드러난다 */
  const revealPx = dy > 24 ? rubberBand(dy, REVEAL_MAX) : 0;
  const offsetY = revealPx;
  const dragging = revealPx > 0;
  const navReady = dy >= SWIPE_THRESHOLD;

  return (
    <section
      ref={sectionRef}
      // 내용이 화면보다 길면 손가락 스크롤을 브라우저에 맡긴다 (늘 막아 두면 작은 휴대폰에서 아래 버튼에 닿지 못한다)
      className={`tab-body tab-body--center${scrollable ? '' : ' tab-body--vnav'}`}
      onPointerDown={(e) => {
        if (!e.isPrimary || gestureRef.current !== null) return;
        // 시트·사용법 안내 위에서 시작한 끌기는 화면 넘기기로 보지 않는다 (시트를 끌어 닫을 때 내 카드까지 닫히지 않게).
        // 포털로 띄운 안내·시트도 React 이벤트는 여기로 올라오므로 실제 DOM 위치로 가린다
        const target = e.target as Element;
        if (!e.currentTarget.contains(target) || target.closest('.sheet-backdrop')) return;
        // 스크롤되는 화면에서는 맨 위에 있을 때만 아래로 당겨 돌아간다
        if (scrollable && window.scrollY > 0) return;
        setSnapping(false);
        gestureRef.current = beginGesture(e);
        setDy(0);
      }}
      onPointerMove={(e) => {
        const g = gestureRef.current;
        if (!g || g.id !== e.pointerId) return;
        if (e.pointerType === 'mouse' && e.buttons === 0) {
          gestureRef.current = null;
          setDy(0);
          return;
        }
        const { dx, dy: nextDy } = updateGestureVelocity(g, e.clientX, e.clientY);
        if (!g.captured && Math.hypot(dx, nextDy) > DRAG_SLOP) {
          try {
            e.currentTarget.setPointerCapture?.(e.pointerId);
            g.captured = true;
          } catch {
            /* ignore */
          }
        }
        const crossed = nextDy >= SWIPE_THRESHOLD;
        if (crossed && !g.crossedThreshold) {
          g.crossedThreshold = true;
          haptic(10);
        } else if (!crossed) {
          g.crossedThreshold = false;
        }
        setDy(nextDy);
      }}
      onPointerUp={(e) => {
        const g = gestureRef.current;
        if (!g || g.id !== e.pointerId) return;
        const d = e.clientY - g.startY;
        const { vy } = freshVelocity(g);
        const wasDragged = g.dragged;
        gestureRef.current = null;
        setDy(0);
        if (wasDragged) {
          suppressClickRef.current = true;
          window.setTimeout(() => {
            suppressClickRef.current = false;
          }, 0);
        }
        if (d > 0 && isSwipeTriggered(d, vy)) {
          const currentReveal = d > 24 ? rubberBand(d, REVEAL_MAX) : 0;
          setGestureContinuation(currentReveal);
          haptic(12);
          onBack();
        } else if (d > 24) {
          setSnapping(true);
        }
      }}
      onPointerCancel={(e) => {
        const g = gestureRef.current;
        if (!g || g.id !== e.pointerId) return;
        gestureRef.current = null;
        setDy(0);
      }}
      onClickCapture={(e) => {
        if (suppressClickRef.current) {
          e.stopPropagation();
          e.preventDefault();
        }
      }}
    >
      {dragging && (
        <div
          className={`nav-preview nav-preview--top nav-preview--fixed${navReady ? ' is-ready' : ''}`}
          style={{ clipPath: `inset(0 0 calc(100% - ${revealPx}px) 0)` }}
          aria-hidden
        >
          <span className="nav-preview__title">둘러보기</span>
          {exploreProfile && (
            <ExplorePeek
              nickname={exploreProfile.nickname}
              animal={exploreProfile.animal}
              photo={exploreProfile.photo}
              intro={exploreProfile.intro}
            />
          )}
        </div>
      )}
      <div
        className={`nav-content${snapping ? ' nav-content--snap' : ''}`}
        style={{ transform: `translateY(${offsetY}px)` }}
      >
        <div
          className="my-profile"
          style={{ '--card-tint': avatarTint(photo, animal) } as CSSProperties}
        >
          <StarDust />
          <GuideHelpButton tour="me-help" onClick={() => setShowGuide(true)} />
          <ProfileAvatar animal={animal} photo={photo} size={96} />
          <h2 className="my-profile__name">{nickname}</h2>
          {/* 상태 메시지: 다른 사람이 보는 내 프로필 사진 아래 한 줄. AI 추천 기본값 + 직접 수정 */}
          <StatusMessage api={introApi} />
        </div>

        <div className="theme-picker" data-tour="me-theme">
          <span className="theme-picker__label" id="theme-picker-label">
            화면 테마
          </span>
          {/* B안: '기기 설정' 없이 해/달 두 칸만 있는 캡슐 세그먼트 */}
          <div className="seg seg--pill" role="radiogroup" aria-labelledby="theme-picker-label">
            {THEME_OPTIONS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={themePref === t.id}
                aria-label={t.label}
                title={t.label}
                className={`seg__opt seg__opt--icon${themePref === t.id ? ' is-on' : ''}`}
                onClick={() => {
                  haptic(6);
                  setThemePref(t.id);
                }}
              >
                <ThemeGlyph kind={t.id === 'light' ? 'sun' : 'moon'} />
              </button>
            ))}
          </div>
        </div>

        <div className="bottom-actions bottom-actions--stack">
          {/* 내 토키와 대화하는 버튼('토키와 더 이야기하기')은 두지 않는다. 토키는 가입 질문으로만 만든다 */}
          <button className="btn btn--ghost btn--block" onClick={openBlocks}>
            차단한 사람
          </button>
          {accounts && (
            <button className="btn btn--ghost btn--block" onClick={openPw}>
              비밀번호 바꾸기
            </button>
          )}
          {accounts && (
            <button className="btn btn--ghost btn--block" data-tour="me-logout" onClick={() => setLogoutOpen(true)}>
              로그아웃
            </button>
          )}
          <button
            className="btn btn--danger-ghost btn--block"
            onClick={() => {
              setResetError(null);
              setConfirm(true);
            }}
          >
            {accounts ? '탈퇴하기' : '모든 데이터 지우고 처음부터'}
          </button>
          {/* 관리자 모드: 설문 결과와 신고·자동 감지 기록 확인 (비밀번호 필요) */}
          <button className="link-btn admin-entry" onClick={onAdmin}>
            관리자 모드
          </button>
          <button
            type="button"
            className="round-close"
            data-tour="me-close"
            onClick={onBack}
            aria-label="닫고 프로필 둘러보기로 돌아가기"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden>
              <line x1="6" y1="6" x2="18" y2="18" />
              <line x1="18" y1="6" x2="6" y2="18" />
            </svg>
          </button>
        </div>
      </div>

      <GuideTour
        open={showGuide}
        steps={ME_STEPS}
        label="내 카드 화면 사용법"
        onClose={() => {
          markGuideSeen('me');
          setShowGuide(false);
        }}
      />

      <Sheet open={blocksOpen} title="차단한 사람" onClose={() => setBlocksOpen(false)}>
        {blocks === null && !blocksError && <p className="muted center">불러오는 중…</p>}
        {blocks?.length === 0 && <p className="muted center">차단한 사람이 없어요.</p>}
        {blocks && blocks.length > 0 && (
          <>
            <p className="muted small">
              차단을 풀면 그 사람이 다시 추천에 나올 수 있어요. 이미 닫힌 대화방은 다시 열리지 않아요. 상대에게는 알리지 않아요.
            </p>
            <ul className="blocked-list">
              {blocks.map((b) => (
                <li key={b.profile.id} className="blocked-item">
                  <ProfileAvatar animal={b.profile.animal} photo={b.profile.photo} size={40} />
                  <div className="blocked-item__body">
                    <strong>{b.profile.nickname}</strong>
                    {b.profile.intro && <p className="muted small">{b.profile.intro}</p>}
                  </div>
                  <button className="btn btn--ghost btn--sm" onClick={() => unblock(b.profile.id)}>
                    차단 풀기
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {blocksError && <Notice tone="warn">{blocksError}</Notice>}
        <button className="btn btn--ghost btn--block" onClick={() => setBlocksOpen(false)}>
          닫기
        </button>
      </Sheet>

      <Sheet open={pwOpen} title="비밀번호 바꾸기" onClose={() => setPwOpen(false)}>
        {pwDone ? (
          <>
            <Notice tone="safe">비밀번호를 바꿨어요. 다른 기기에서는 다시 로그인해야 해요.</Notice>
            <button className="btn btn--primary btn--block" onClick={() => setPwOpen(false)}>
              확인
            </button>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitPw();
            }}
          >
            {pwField('current', '지금 비밀번호', 'current-password')}
            {pwField('next', '새 비밀번호 (숫자 6자리 이상)', 'new-password')}
            {pwField('again', '새 비밀번호 한 번 더', 'new-password')}
            {(pwError || (pw.next && pwProblem)) && (
              <p className="field__help field__help--error">{pwError ?? pwProblem}</p>
            )}
            <div className="bottom-actions bottom-actions--stack">
              <button className="btn btn--primary btn--block" type="submit" disabled={!!pwProblem || !pw.current || pwBusy}>
                {pwBusy ? '바꾸는 중…' : '바꾸기'}
              </button>
              <button type="button" className="btn btn--ghost btn--block" onClick={() => setPwOpen(false)}>
                취소
              </button>
            </div>
          </form>
        )}
      </Sheet>

      <Sheet open={logoutOpen} title="로그아웃할까요?" onClose={() => setLogoutOpen(false)}>
        <p>이 기기에서만 로그아웃돼요. 계정과 토키, 대화방은 그대로 있고 같은 닉네임과 비밀번호로 다시 들어올 수 있어요.</p>
        <div className="bottom-actions bottom-actions--stack">
          <button className="btn btn--primary btn--block" onClick={onLogout}>
            로그아웃
          </button>
          <button className="btn btn--ghost btn--block" onClick={() => setLogoutOpen(false)}>
            취소
          </button>
        </div>
      </Sheet>

      <Sheet
        open={confirm}
        title={accounts ? '탈퇴할까요?' : '모든 데이터를 지울까요?'}
        onClose={() => {
          // 처리 중에는 닫지 않는다 (닫고 앱을 쓰다가 갑자기 첫 화면으로 튕기지 않게)
          if (!resetBusy) setConfirm(false);
        }}
      >
        {accounts ? (
          <ul className="plain-list">
            <li>계정과 토키 카드, 넘긴 기록이 지워지고 다시 로그인할 수 없어요.</li>
            <li>열려 있던 대화방은 모두 닫히고, 상대에게는 방이 닫힌 것으로 보여요.</li>
            <li>이미 주고받은 대화와 설문 응답은 서버 기록에 남아요. 앱에서는 다시 볼 수 없어요.</li>
            <li>되돌릴 수 없어요.</li>
          </ul>
        ) : (
          <p>이 기기에 저장된 닉네임, 토키 카드, 넘긴 기록, 모든 대화방이 지워져요. 되돌릴 수 없어요.</p>
        )}
        {resetError && <Notice tone="warn">{resetError}</Notice>}
        <div className="bottom-actions bottom-actions--stack">
          <button className="btn btn--danger btn--block" onClick={submitReset} disabled={resetBusy}>
            {resetBusy ? '지우는 중…' : accounts ? '탈퇴하기' : '모두 지우기'}
          </button>
          <button className="btn btn--ghost btn--block" onClick={() => setConfirm(false)} disabled={resetBusy}>
            취소
          </button>
        </div>
      </Sheet>
    </section>
  );
}
