import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { AnimalId, Gender, PersonaCard } from '../domain/types.js';

/**
 * 가상 프로필의 원본은 database/seeds/mock_profiles.json 하나다 (PostgreSQL에는 `npm run seed`로 넣는다).
 * 백엔드에는 사본을 두지 않는다. DB 없이 띄울 때(메모리 저장소)와 테스트에서만 그 파일을 읽어 온다.
 */
export interface SeedProfile {
  /** DB의 users.id (고정 UUID) */
  id: string;
  /** 프론트엔드 데모가 쓰는 id (예: mock-hong) */
  key: string;
  nickname: string;
  animal: AnimalId;
  gender: Gender;
  /** 프로필 사진 경로 (예: /profiles/M01.webp). 없으면 동물 캐릭터 */
  photo?: string | null;
  intro: string;
  /** 토키가 상대에게 건넬 첫마디 */
  opener: string;
  persona: PersonaCard;
  /** 카드로 줄이기 전의 페르소나 문서 원문 (일부 프로필에만 있다) */
  doc?: string | null;
}

const SEED_FILE = fileURLToPath(new URL('../../../database/seeds/mock_profiles.json', import.meta.url));

/** 파일이 없으면 (백엔드만 따로 배포한 경우) 빈 목록 */
export function loadSeedProfiles(file = SEED_FILE): SeedProfile[] {
  if (!existsSync(file)) return [];
  return JSON.parse(readFileSync(file, 'utf8')) as SeedProfile[];
}
