import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MOCK_PROFILES } from '../../data/mockProfiles';
import { PHOTOS, avatarTint, findPhoto, photosFor, randomPhoto } from '../../data/photos';
import { LocalApi } from '../../api/local';

const publicDir = fileURLToPath(new URL('../../../public', import.meta.url));

describe('프로필 사진 (사람 캐릭터)', () => {
  it('남녀 30장씩이고, 경로는 백엔드·DB와 같은 규칙(M01~M30, F01~F30)이다', () => {
    expect(PHOTOS).toHaveLength(60);
    for (const gender of ['male', 'female'] as const) {
      const list = photosFor(gender);
      expect(list).toHaveLength(30);
      const prefix = gender === 'male' ? 'M' : 'F';
      expect(list.map((p) => p.id).sort()).toEqual(Array.from({ length: 30 }, (_, i) => `${prefix}${String(i + 1).padStart(2, '0')}`));
      for (const p of list) expect(p.path).toMatch(/^\/profiles\/[MF](0[1-9]|[12][0-9]|30)\.webp$/);
    }
  });

  it('모든 사진 파일이 public/profiles에 있다 (작은 WebP)', () => {
    for (const p of PHOTOS) {
      const file = `${publicDir}${p.path}`;
      expect(existsSync(file), p.path).toBe(true);
      const bytes = readFileSync(file);
      expect(bytes.subarray(8, 12).toString('ascii')).toBe('WEBP');
      expect(bytes.length).toBeLessThan(60 * 1024);
    }
  });

  it('가상 프로필은 모두 성별에 맞는 서로 다른 사진을 쓴다', () => {
    expect(new Set(MOCK_PROFILES.map((p) => p.photo)).size).toBe(MOCK_PROFILES.length);
    for (const p of MOCK_PROFILES) expect(findPhoto(p.photo)?.gender).toBe(p.gender);
  });

  it('랜덤 고르기는 그 성별의 사진만 내고, 지금 고른 사진은 다시 내지 않는다', () => {
    for (let i = 0; i < 200; i++) {
      expect(findPhoto(randomPhoto('male'))?.gender).toBe('male');
      expect(randomPhoto('female', '/profiles/F05.webp')).not.toBe('/profiles/F05.webp');
    }
    // 무작위 값이 양 끝이어도 목록 안에서 고른다
    expect(randomPhoto('female', null, () => 0)).toBe('/profiles/F01.webp');
    expect(randomPhoto('female', null, () => 0.999999)).toBe('/profiles/F30.webp');
    expect(randomPhoto('female', '/profiles/F01.webp', () => 0)).toBe('/profiles/F02.webp');
  });

  it('카드 색조는 사진 배경색, 사진이 없는 이전 가입자는 동물 캐릭터 색이다', () => {
    expect(avatarTint('/profiles/M01.webp', null)).toBe(findPhoto('/profiles/M01.webp')?.tint);
    expect(avatarTint(null, 'otter')).toBe('#dff3e4');
  });
});

describe('데모 모드 가입: 동물 캐릭터 대신 사진을 고른다', () => {
  it('고른 사진이 세션에 남고, 다른 성별의 사진이나 없는 사진은 거절한다', async () => {
    const api = new LocalApi({ persona: 0, partner: 0 });
    await api.deleteAll();
    await expect(api.signUp('사진수달', '/profiles/M01.webp', '123456', 'female')).rejects.toMatchObject({ code: 'invalid_photo' });
    await expect(api.signUp('사진수달', '/profiles/F31.webp', '123456', 'female')).rejects.toMatchObject({ code: 'invalid_photo' });
    await expect(api.signUp('사진수달', 'otter', '123456', 'female')).rejects.toMatchObject({ code: 'invalid_photo' });
    const me = await api.signUp('사진수달', '/profiles/F12.webp', '123456', 'female');
    expect(me).toMatchObject({ photo: '/profiles/F12.webp', animal: null });
  });
});
