import { useEffect, useState, type ReactNode } from 'react';
import { HeartIcon, ThumbIcon } from '../components/icons';
import { getAnimal } from '../data/animals';
import type { BlockedProfile, PublicProfile, RoomView } from '../api';

type Segment = 'likedMe' | 'passed' | 'liked' | 'blocked';

const SEGMENTS: { id: Segment; label: string }[] = [
  { id: 'likedMe', label: '나를 좋아함' },
  { id: 'passed', label: '지나침' },
  { id: 'liked', label: '내가 좋아함' },
  { id: 'blocked', label: '차단됨' },
];

const HEADINGS: Record<Segment, string> = {
  likedMe: '나에게 좋아요를 보낸 페르소나',
  passed: '지나친 페르소나',
  liked: '좋아요를 보낸 페르소나',
  blocked: '차단한 페르소나',
};

/**
 * 좋아요 탭: 관계별로 프로필을 2열 카드로 모아 본다.
 * - 나를 좋아함: 상대가 내 AI 페르소나와 대화를 시작한 방 (role = partner)
 * - 내가 좋아함: 내가 Like를 눌러 시작한 방 (role = initiator)
 * - 지나침: 목록 API가 없어 '다시 보기'로 둘러보기에 되돌린다
 * - 차단됨: 차단 목록과 차단 해제
 */
export function Likes({
  rooms,
  onOpenRoom,
  loadBlocks,
  onUnblock,
  onResetPassed,
}: {
  rooms: RoomView[];
  onOpenRoom: (roomId: string) => void;
  loadBlocks: () => Promise<BlockedProfile[]>;
  onUnblock: (profileId: string) => Promise<void>;
  onResetPassed: () => Promise<void> | void;
}) {
  const [segment, setSegment] = useState<Segment>('liked');
  const [blocks, setBlocks] = useState<BlockedProfile[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (segment !== 'blocked') return;
    let alive = true;
    loadBlocks()
      .then((b) => alive && setBlocks(b))
      .catch(() => alive && setBlocks([]));
    return () => {
      alive = false;
    };
  }, [segment, loadBlocks]);

  const liked = rooms.filter((r) => r.role === 'initiator');
  const likedMe = rooms.filter((r) => r.role === 'partner');
  const count =
    segment === 'liked' ? liked.length : segment === 'likedMe' ? likedMe.length : segment === 'blocked' ? (blocks?.length ?? 0) : null;

  return (
    <section className="tab-body">
      <div className="segmented" role="tablist" aria-label="좋아요 목록">
        {SEGMENTS.map((s) => (
          <button
            key={s.id}
            role="tab"
            aria-selected={segment === s.id}
            className={`segmented__item${segment === s.id ? ' is-active' : ''}`}
            onClick={() => setSegment(s.id)}
          >
            {s.label}
          </button>
        ))}
      </div>

      <div className="section-head">
        <span className="section-head__icon">
          <ThumbIcon size={18} />
        </span>
        <h2 className="section-head__title">{HEADINGS[segment]}</h2>
        {count !== null && <span className="count-pill">{count}</span>}
      </div>

      {segment === 'liked' &&
        (liked.length ? (
          <ul className="persona-grid">
            {liked.map((r, i) => (
              <PersonaTile key={r.id} profile={r.partner} index={i} caption={roomCaption(r)} onClick={() => onOpenRoom(r.id)} />
            ))}
          </ul>
        ) : (
          <EmptyState emoji="💜" title="아직 좋아요를 보낸 페르소나가 없어요" body="둘러보기에서 마음에 드는 카드에 Like를 눌러 보세요." />
        ))}

      {segment === 'likedMe' &&
        (likedMe.length ? (
          <ul className="persona-grid">
            {likedMe.map((r, i) => (
              <PersonaTile key={r.id} profile={r.partner} index={i} caption={roomCaption(r)} onClick={() => onOpenRoom(r.id)} />
            ))}
          </ul>
        ) : (
          <EmptyState emoji="🌱" title="아직 도착한 좋아요가 없어요" body="누군가 내 AI 페르소나와 이야기를 시작하면 여기에 모여요." />
        ))}

      {segment === 'passed' && (
        <EmptyState
          emoji="🍃"
          title="지나친 프로필은 따로 모아 두지 않아요"
          body="부담 없이 넘길 수 있도록 목록으로 남기지 않아요. 다시 보고 싶다면 둘러보기로 되돌릴 수 있어요."
        >
          <button className="btn btn--primary" onClick={() => void onResetPassed()}>
            지나친 프로필 다시 보기
          </button>
        </EmptyState>
      )}

      {segment === 'blocked' &&
        (blocks === null ? (
          <p className="center muted">불러오는 중…</p>
        ) : blocks.length ? (
          <ul className="persona-grid">
            {blocks.map((b, i) => (
              <PersonaTile key={b.profile.id} profile={b.profile} index={i} muted caption="차단됨">
                <button
                  className="tile-action"
                  disabled={busy === b.profile.id}
                  onClick={async () => {
                    setBusy(b.profile.id);
                    try {
                      await onUnblock(b.profile.id);
                      setBlocks((list) => list?.filter((x) => x.profile.id !== b.profile.id) ?? null);
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  차단 해제
                </button>
              </PersonaTile>
            ))}
          </ul>
        ) : (
          <EmptyState emoji="🕊️" title="차단한 프로필이 없어요" body="불편한 프로필은 둘러보기나 대화방 메뉴에서 차단할 수 있어요." />
        ))}
    </section>
  );
}

function roomCaption(r: RoomView): string {
  if (r.mode === 'real') return '실제 대화 중';
  if (r.role === 'partner') return '대화 요청이 왔어요';
  return `AI 페르소나 대화 ${r.personaTurns}/${r.maxPersonaTurns}`;
}

function PersonaTile({
  profile,
  index,
  caption,
  muted = false,
  onClick,
  children,
}: {
  profile: PublicProfile;
  index: number;
  caption: string;
  muted?: boolean;
  onClick?: () => void;
  children?: ReactNode;
}) {
  const animal = getAnimal(profile.animal);
  // 2열 그리드: 왼쪽은 보라, 오른쪽은 민트
  const tone = muted ? 'muted' : index % 2 === 1 ? 'mint' : 'violet';
  const body = (
    <>
      {!muted && (
        <span className="persona-tile__heart" aria-hidden>
          <HeartIcon size={16} filled />
        </span>
      )}
      <span className="persona-tile__art" aria-hidden>
        {animal.emoji}
      </span>
      <span className="persona-tile__shade" aria-hidden />
      <span className="persona-tile__meta">
        <strong className="persona-tile__name">{profile.nickname}</strong>
        <span className="persona-tile__caption">{caption}</span>
      </span>
    </>
  );
  return (
    <li className={`persona-tile persona-tile--${tone}`}>
      {onClick ? (
        <button className="persona-tile__btn" onClick={onClick} aria-label={`${profile.nickname} · ${caption}`}>
          {body}
        </button>
      ) : (
        <div className="persona-tile__btn">{body}</div>
      )}
      {children}
    </li>
  );
}

function EmptyState({
  emoji,
  title,
  body,
  children,
}: {
  emoji: string;
  title: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty empty--card">
      <div className="empty__emoji">{emoji}</div>
      <h2>{title}</h2>
      <p className="muted">{body}</p>
      {children}
    </div>
  );
}
