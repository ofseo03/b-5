import { useAuth } from "../context/AuthContext";
import type { AnimalId } from "../lib/types";
import { AnimalAvatar } from "./AnimalAvatar";

interface Props {
  animal: AnimalId | null;
  onChange: (animal: AnimalId) => void;
}

/** 동물 고르기: 백엔드가 지원하는 8종(GET /api/meta) 중에서 고른다 */
export function AnimalPicker({ animal, onChange }: Props) {
  const { meta } = useAuth();
  return (
    <div className="animal-grid" role="group" aria-label="동물 캐릭터">
      {(meta?.animals ?? []).map((a) => (
        <button key={a.id} type="button" className="animal-option" aria-pressed={animal === a.id} onClick={() => onChange(a.id)}>
          <AnimalAvatar animal={a.id} size="md" label={a.label} />
          {a.label}
        </button>
      ))}
    </div>
  );
}
