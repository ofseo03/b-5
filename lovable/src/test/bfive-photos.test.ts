import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MOCK_PROFILES } from '@/bfive/data/mockProfiles';
import { PHOTOS, avatarTint, findPhoto, photosFor, randomPhoto } from '@/bfive/data/photos';

const publicDir = `${process.cwd()}/public`;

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

describe('서버 가입 사진 규칙', () => {
  it('남성은 M, 여성은 F 사진만 고를 수 있다', async () => {
    const { isPhotoFor } = await import('@/server/bfive/photos');
    expect(isPhotoFor('/profiles/M01.webp', 'male')).toBe(true);
    expect(isPhotoFor('/profiles/F01.webp', 'male')).toBe(false);
    expect(isPhotoFor('/profiles/F30.webp', 'female')).toBe(true);
    expect(isPhotoFor('/profiles/F31.webp', 'female')).toBe(false);
  });
});
