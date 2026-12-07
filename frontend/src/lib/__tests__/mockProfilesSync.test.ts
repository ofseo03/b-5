import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MOCK_PROFILES } from '../../data/mockProfiles';

/**
 * 가상 프로필의 원본은 DB 시드(database/seeds/mock_profiles.json)다.
 * 데모 모드(서버 없이 브라우저만)에서 쓰는 사본이 원본과 어긋나지 않는지 본다.
 */
describe('가상 프로필: 데모 사본과 DB 시드', () => {
  const seedFile = fileURLToPath(new URL('../../../../database/seeds/mock_profiles.json', import.meta.url));
  const seed = JSON.parse(readFileSync(seedFile, 'utf8')) as Array<Record<string, unknown>>;

  it('같은 사람들이 같은 내용으로 들어 있다', () => {
    const demo = MOCK_PROFILES.map((p) => ({
      key: p.id,
      nickname: p.nickname,
      animal: p.animal,
      gender: p.gender,
      photo: p.photo ?? null,
      intro: p.intro,
      opener: p.opener,
      persona: p.persona,
    }));
    const fromSeed = seed.map(({ key, nickname, animal, gender, photo, intro, opener, persona }) => ({
      key,
      nickname,
      animal,
      gender,
      photo: photo ?? null,
      intro,
      opener,
      persona,
    }));
    expect(demo).toEqual(fromSeed);
  });
});
