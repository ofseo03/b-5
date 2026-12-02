import { useState } from 'react';
import { AnimalAvatar, Notice, PersonaCardView, Sheet } from '../components/ui';
import type { BlockedProfile, Me, PersonaView } from '../api';

export function MyPage({
  user,
  persona,
  mode,
  onRetakeQuestions,
  onReset,
  onEdit,
  onChangePassword,
  loadBlocks,
  onUnblock,
}: {
  loadBlocks: () => Promise<BlockedProfile[]>;
  onUnblock: (profileId: string) => Promise<void>;
  user: Me;
  persona: PersonaView;
  mode: 'local' | 'remote';
  onRetakeQuestions: () => void;
  onReset: () => void;
  onEdit: () => void;
  onChangePassword: (currentPassword: string, newPassword: string) => Promise<void>;
}) {
  const [confirm, setConfirm] = useState(false);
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
        onChange={(e) => {
          setPwError(null);
          setPw((p) => ({ ...p, [key]: e.target.value.replace(/\D/g, '') }));
        }}
      />
    </label>
  );
  return (
    <section className="tab-body">
      <h1 className="screen__title">내 카드</h1>
      <PersonaCardView persona={persona} nickname={user.nickname} animal={user.animal} />

      <Notice title="AI 페르소나의 역할">
        AI 페르소나는 서로를 소개하고 미리 대화해 보기 위한 기능이에요. 연애·심리 상담사가 아니며, 관계의 결과를
        판단하지 않아요.
      </Notice>
      <Notice tone="safe" title="🔒 내 데이터">
        {mode === 'local'
          ? '데모 모드: 닉네임·동물 캐릭터·페르소나 카드·대화 기록은 이 기기의 브라우저에만 저장돼요.'
          : '닉네임·동물 캐릭터·페르소나 카드·대화 기록만 서버에 저장돼요.'}{' '}
        실명이나 연락처는 받지 않아요.
      </Notice>

      <div className="bottom-actions bottom-actions--stack">
        <button className="btn btn--primary btn--block" onClick={onEdit}>
          ✏️ 카드 고치기
        </button>
        <button className="btn btn--ghost btn--block" onClick={onRetakeQuestions}>
          질문 다시 답하고 페르소나 새로 만들기
        </button>
        {mode === 'remote' && (
          <button className="btn btn--ghost btn--block" onClick={openPw}>
            🔑 비밀번호 바꾸기
          </button>
        )}
        <button className="btn btn--ghost btn--block" onClick={openBlocks}>
          🚫 차단한 사람
        </button>
        <button className="btn btn--danger-ghost btn--block" onClick={() => setConfirm(true)}>
          모든 데이터 지우고 처음부터
        </button>
      </div>

      <Sheet open={pwOpen} title="비밀번호 바꾸기" onClose={() => setPwOpen(false)}>
        {pwDone ? (
          <>
            <Notice tone="safe">비밀번호를 바꿨어요. 다음 로그인부터 새 비밀번호를 쓰세요.</Notice>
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

      <Sheet open={blocksOpen} title="차단한 사람" onClose={() => setBlocksOpen(false)}>
        {blocks === null && !blocksError && <p className="muted center">불러오는 중…</p>}
        {blocks?.length === 0 && <p className="muted center">차단한 사람이 없어요.</p>}
        {blocks && blocks.length > 0 && (
          <>
            <p className="muted small">
              차단을 풀면 다시 추천에 나올 수 있어요. 이미 닫힌 대화방은 다시 열리지 않아요. 상대에게는 알리지 않아요.
            </p>
            <ul className="room-list">
              {blocks.map((b) => (
                <li key={b.profile.id} className="room-item">
                  <AnimalAvatar animal={b.profile.animal} size={40} />
                  <div className="room-item__body">
                    <strong>{b.profile.nickname}</strong>
                    {b.profile.intro && <p className="room-item__last">{b.profile.intro}</p>}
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
        <button className="btn btn--primary btn--block" onClick={() => setBlocksOpen(false)}>
          닫기
        </button>
      </Sheet>

      <Sheet open={confirm} title="모든 데이터를 지울까요?" onClose={() => setConfirm(false)}>
        <p>닉네임, 페르소나 카드, 스와이프 기록, 모든 대화방이 삭제돼요.</p>
        <div className="bottom-actions bottom-actions--stack">
          <button className="btn btn--danger btn--block" onClick={onReset}>
            모두 지우기
          </button>
          <button className="btn btn--ghost btn--block" onClick={() => setConfirm(false)}>
            취소
          </button>
        </div>
      </Sheet>
    </section>
  );
}
