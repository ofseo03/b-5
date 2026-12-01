import type { ReactNode } from "react";
import { PERSONA_NOTE } from "../config/copy";
import type { Persona } from "../lib/types";
import { AnimalAvatar } from "./AnimalAvatar";
import { AiBadge, Chips } from "./ui/Display";

interface Props {
  nickname: string;
  animal: string;
  persona: Persona;
  /** 카드 위쪽에 덧붙일 내용 */
  top?: ReactNode;
  /** 내 카드면 배지 문구가 '내 AI 페르소나'로 바뀐다 */
  mine?: boolean;
}

/**
 * 고정 형식의 페르소나 카드.
 * 성격·말투·취미를 먼저, 이어서 백엔드 카드의 가치관·이상적인 하루를 같은 순서로 보여 준다.
 * 카드 내용은 '답변에서 보인 경향'이므로 단정하는 문구를 덧붙이지 않는다.
 */
export function PersonaCard({ nickname, animal, persona, top, mine }: Props) {
  return (
    <article className="persona-card" aria-label={`${nickname}님의 페르소나 카드`}>
      <div className="persona-card__head">
        <AnimalAvatar animal={animal} size="lg" />
        <div className="stack" style={{ gap: 4, alignItems: "flex-start" }}>
          <span className="persona-card__name">{nickname}</span>
          <AiBadge mine={mine} />
        </div>
      </div>
      {top}
      <Section label="성격">
        {persona.personality.length ? <Chips items={persona.personality} tone="accent" /> : <Empty />}
      </Section>
      <Section label="말투">{persona.tone ? <p className="small">{persona.tone}</p> : <Empty />}</Section>
      <Section label="취미·관심사">{persona.hobbies.length ? <Chips items={persona.hobbies} tone="mint" /> : <Empty />}</Section>
      <Section label="관계에서 소중한 것">{persona.values.length ? <Chips items={persona.values} /> : <Empty />}</Section>
      <Section label="보내고 싶은 하루">{persona.ideal ? <p className="small">{persona.ideal}</p> : <Empty />}</Section>
      <p className="persona-card__note">{PERSONA_NOTE}</p>
    </article>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="persona-card__section">
      <span className="persona-card__label">{label}</span>
      {children}
    </div>
  );
}

/** 답변에서 아직 정리되지 않은 섹션 */
function Empty() {
  return <p className="small muted">아직 정리된 내용이 없어요.</p>;
}
