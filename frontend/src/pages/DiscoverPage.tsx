// 탐색: 키워드 일치도 순으로 추천된 프로필을 Yes/No로 고른다. Yes면 상대의 AI 페르소나와 대화방이 열린다.
import { useCallback, useEffect, useState } from "react";
import { AnimalAvatar } from "../components/AnimalAvatar";
import { PageHeader } from "../components/PageHeader";
import { SwipeDeck } from "../components/SwipeDeck";
import { Button, IconButton } from "../components/ui/Button";
import { AiBadge, Chips, EmptyState, ErrorState, Loading } from "../components/ui/Display";
import { Sheet } from "../components/ui/Sheet";
import { MATCH_RATE_NOTE, PERSONA_NOTE } from "../config/copy";
import { useToast } from "../context/ToastContext";
import { api, errorMessage } from "../lib/api";
import { useRouter } from "../lib/router";
import type { FeedCard } from "../lib/types";

export function DiscoverPage() {
  const { navigate } = useRouter();
  const toast = useToast();
  const [cards, setCards] = useState<FeedCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  /** Yes를 고른 카드: 대화 전 안내를 보여 준 뒤 확정한다 */
  const [pendingYes, setPendingYes] = useState<FeedCard | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.feed();
      setCards(res.cards);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (card: FeedCard, decision: "yes" | "no") => {
    // Yes는 바로 보내지 않고, AI 페르소나가 실제 상대와 다를 수 있다는 사전 안내를 먼저 보여 준다
    if (decision === "yes") {
      setPendingYes(card);
      return;
    }
    await send(card, "no");
  };

  const send = async (card: FeedCard, decision: "yes" | "no") => {
    setBusy(true);
    try {
      const res = await api.swipe(card.user.id, decision);
      setCards((prev) => prev.filter((c) => c.user.id !== card.user.id));
      if (decision === "yes" && res.room_id) navigate(`/chats/${res.room_id}`);
    } catch (err) {
      toast.show(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  /** No로 넘긴 프로필을 다시 추천에 넣는다 (DELETE /api/swipes/passed) */
  const resetPassed = async () => {
    setLoading(true);
    try {
      await api.resetPassed();
    } catch (err) {
      toast.show(errorMessage(err), "error");
    }
    await load();
  };

  return (
    <main className="page page--with-nav">
      <PageHeader
        title="탐색"
        right={
          <IconButton label="일치율이란?" onClick={() => setInfoOpen(true)}>
            ⓘ
          </IconButton>
        }
      />
      <div className="page__body">
        {loading ? (
          <Loading text="잘 맞을 것 같은 사람을 찾고 있어요" />
        ) : error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : cards.length === 0 ? (
          <EmptyState
            icon="🌙"
            title="지금은 새로운 추천이 없어요"
            action={
              <Button variant="ghost" size="sm" onClick={resetPassed}>
                넘긴 프로필 다시 보기
              </Button>
            }
          >
            새로 가입하는 사람이 생기면 보여 드릴게요.
          </EmptyState>
        ) : (
          <>
            <p className="small muted">오른쪽(♥)을 고르면 상대의 AI 페르소나와 먼저 대화할 수 있어요.</p>
            <SwipeDeck items={cards} getKey={(c) => c.user.id} disabled={busy} onDecide={decide} renderCard={(card) => <ProfileCard card={card} />} />
          </>
        )}
      </div>

      <Sheet
        open={infoOpen}
        onClose={() => setInfoOpen(false)}
        title="명사 일치율이란?"
        actions={
          <Button variant="primary" onClick={() => setInfoOpen(false)}>
            알겠어요
          </Button>
        }
      >
        <p className="small">{MATCH_RATE_NOTE}</p>
      </Sheet>

      {/* 대화 전 안내: AI 페르소나는 실제 상대와 다를 수 있고, 상담사가 아니다 */}
      <Sheet
        open={pendingYes !== null}
        onClose={() => setPendingYes(null)}
        title={`${pendingYes?.user.nickname ?? ""}님의 AI 페르소나와 대화해 볼까요?`}
        actions={
          <>
            <Button variant="ghost" onClick={() => setPendingYes(null)}>
              조금 더 고민할게요
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={async () => {
                const card = pendingYes;
                setPendingYes(null);
                if (card) await send(card, "yes");
              }}
            >
              대화 시작
            </Button>
          </>
        }
      >
        <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
          <li>
            먼저 상대의 <strong>AI 페르소나</strong>와 최대 5번 이야기할 수 있어요.
          </li>
          <li>AI 페르소나는 실제 상대와 다를 수 있어요.</li>
          <li>실제 대화를 시작하기 전까지 이 대화는 나만 볼 수 있어요.</li>
          <li>AI 페르소나는 연애·심리 상담사가 아니에요.</li>
        </ul>
      </Sheet>
    </main>
  );
}

/** 추천 카드: 백엔드 추천에는 페르소나 카드 전체가 아니라 소개 한 줄과 키워드만 온다 */
function ProfileCard({ card }: { card: FeedCard }) {
  const { user } = card;
  return (
    <article className="persona-card" aria-label={`${user.nickname}님 프로필`}>
      <div className="persona-card__head">
        <AnimalAvatar animal={user.animal} size="lg" />
        <div className="stack" style={{ gap: 4, alignItems: "flex-start" }}>
          <span className="persona-card__name">{user.nickname}</span>
          <AiBadge />
        </div>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        <div className="row row--between">
          <span className="match-pill">
            명사 일치율 <span className="match-pill__value">{card.match_rate}%</span>
          </span>
          <span className="xsmall subtle">참고용</span>
        </div>
      </div>
      {user.intro ? (
        <div className="persona-card__section">
          <span className="persona-card__label">소개</span>
          <p className="persona-card__intro">{user.intro}</p>
        </div>
      ) : null}
      {card.common_keywords.length ? (
        <div className="persona-card__section">
          <span className="persona-card__label">겹치는 말</span>
          <Chips items={card.common_keywords} tone="mint" />
        </div>
      ) : null}
      {card.different_keywords.length ? (
        <div className="persona-card__section">
          <span className="persona-card__label">다른 점</span>
          <Chips items={card.different_keywords} />
        </div>
      ) : null}
      {user.is_mock ? <p className="xsmall subtle">테스트용 가상 프로필</p> : null}
      <p className="persona-card__note">{PERSONA_NOTE}</p>
    </article>
  );
}
