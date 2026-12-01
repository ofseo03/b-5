import { Fragment, type ReactNode } from "react";
import { AnimalAvatar } from "../../components/AnimalAvatar";
import { formatTime } from "../../lib/format";
import type { Message } from "../../lib/types";

interface Props {
  messages: Message[];
  partnerAnimal: string;
  /** 보내는 중인 내 메시지 (응답이 오기 전 흐리게 보여 준다) */
  pending?: string | null;
  /** 페르소나가 답을 쓰는 중 표시 */
  personaTyping?: boolean;
  footer?: ReactNode;
  /** 특정 메시지 바로 뒤에 붙일 내용 (예: 실제 대화 전환 안내 뒤의 안전 수칙 카드) */
  renderAfter?: (message: Message) => ReactNode;
}

const MINE = new Set(["me", "my_persona"]);

export function MessageList({ messages, partnerAnimal, pending, personaTyping, footer, renderAfter }: Props) {
  // 페르소나 대화와 실제 대화 사이에 구분선을 한 번 넣는다 (같은 방에서 이어지므로)
  const firstRealIdx = messages.findIndex((m) => m.phase === "real");
  const hasPersonaPhase = messages.some((m) => m.phase === "persona" && m.author !== "system");

  return (
    <>
      {messages.map((m, idx) => {
        const divider =
          idx === firstRealIdx && hasPersonaPhase ? (
            <div className="phase-divider" role="separator">
              여기부터 실제 대화예요
            </div>
          ) : null;

        if (m.author === "system") {
          // 역할 안내(role)는 강조, '나만 보기' 안내는 상대에게 보이지 않는다는 표시를 붙인다
          return (
            <Fragment key={m.id}>
              {divider}
              <div className={`msg-system ${m.kind === "role" ? "msg-system--warning" : ""}`}>
                {m.owner_only ? <span className="msg__tag">나만 보기 · </span> : null}
                {m.content}
              </div>
              {renderAfter?.(m)}
            </Fragment>
          );
        }
        const mine = MINE.has(m.author);
        const persona = m.author === "my_persona" || m.author === "partner_persona";
        return (
          <Fragment key={m.id}>
            {divider}
            <div className={`msg ${mine ? "msg--mine" : ""}`}>
              {!mine ? <AnimalAvatar animal={partnerAnimal} size="sm" /> : null}
              <div className="msg__body">
                {persona ? <span className="msg__tag">🤖 {m.author === "my_persona" ? "내 AI 페르소나" : "AI 페르소나"}</span> : null}
                <div className={`bubble ${persona ? "bubble--persona" : mine ? "bubble--me" : "bubble--partner"}`}>{m.content}</div>
                <span className="msg__time">{formatTime(m.created_at)}</span>
              </div>
            </div>
          </Fragment>
        );
      })}
      {pending ? (
        <div className="msg msg--mine" aria-live="polite">
          <div className="msg__body">
            <div className="bubble bubble--me" style={{ opacity: 0.6 }}>
              {pending}
            </div>
          </div>
        </div>
      ) : null}
      {personaTyping ? (
        <div className="msg">
          <AnimalAvatar animal={partnerAnimal} size="sm" />
          <div className="msg__body">
            <span className="msg__tag">🤖 AI 페르소나가 답하는 중</span>
            <div className="bubble bubble--persona typing" aria-label="입력 중">
              <span />
              <span />
              <span />
            </div>
          </div>
        </div>
      ) : null}
      {footer}
    </>
  );
}
