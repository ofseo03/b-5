import type { CSSProperties } from "react";
import { animalLook } from "../config/animals";

interface Props {
  animal: string | null | undefined;
  size?: "sm" | "md" | "lg" | "xl";
  /** 화면 낭독기용 이름 (없으면 '동물 캐릭터') */
  label?: string;
}

/** 동물 캐릭터 프로필. 그림으로 바꾸려면 config/animals.ts의 image만 채우면 된다. */
export function AnimalAvatar({ animal, size = "md", label }: Props) {
  const look = animalLook(animal);
  return (
    <span className={`avatar avatar--${size}`} style={{ "--avatar-bg": look.bg } as CSSProperties} role="img" aria-label={label ?? "동물 캐릭터"}>
      {look.image ? <img src={look.image} alt="" width="70%" height="70%" style={{ objectFit: "contain" }} /> : look.emoji}
    </span>
  );
}
