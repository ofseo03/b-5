// 동물 캐릭터의 모습. 지금은 이모지지만, 그림 파일로 바꾸려면 image에 경로를 넣으면 된다.
//   예) fox: { emoji: "🦊", image: "/animals/fox.png", bg: "#FFE4D6" }
// id 목록은 백엔드(backend/src/domain/animals.ts ANIMALS)와 같아야 한다. 이름은 GET /api/meta에서 받아 온다.
import type { AnimalId } from "../lib/types";

export interface AnimalLook {
  emoji: string;
  bg: string;
  image?: string;
}

export const ANIMAL_LOOKS: Record<AnimalId, AnimalLook> = {
  cat: { emoji: "🐱", bg: "#FFF1C9" },
  dog: { emoji: "🐶", bg: "#FFE9D2" },
  rabbit: { emoji: "🐰", bg: "#FFE3EC" },
  fox: { emoji: "🦊", bg: "#FFE0D1" },
  bear: { emoji: "🐻", bg: "#F2E2D2" },
  penguin: { emoji: "🐧", bg: "#DFF0FA" },
  hamster: { emoji: "🐹", bg: "#FCE8D8" },
  otter: { emoji: "🦦", bg: "#EADFD3" },
};

/** 모르는 id가 오면 발자국으로 대신 보여 준다 */
export const FALLBACK_LOOK: AnimalLook = { emoji: "🐾", bg: "#EEE7E0" };

export function animalLook(id: string | undefined | null): AnimalLook {
  return (id && ANIMAL_LOOKS[id as AnimalId]) || FALLBACK_LOOK;
}
