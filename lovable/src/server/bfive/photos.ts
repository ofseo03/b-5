import type { Gender } from '@/bfive/types';

/**
 * 프로필 사진 (사람 캐릭터 일러스트). 가입할 때 동물 캐릭터 대신 고른다.
 * 값은 프론트엔드 정적 파일 경로다: /profiles/M01.webp ~ M30 (남성), /profiles/F01.webp ~ F30 (여성).
 * DB도 같은 규칙을 제약으로 지킨다 (database/migrations/016_signup_photo.sql).
 */
export const PHOTO_COUNT = 30;

const PHOTO_RE = /^\/profiles\/([MF])(0[1-9]|[12][0-9]|30)\.webp$/;

/** 성별에 맞는 사진 경로 목록 (M01~M30 또는 F01~F30) */
export function photosFor(gender: Gender): string[] {
  const prefix = gender === 'male' ? 'M' : 'F';
  return Array.from({ length: PHOTO_COUNT }, (_, i) => `/profiles/${prefix}${String(i + 1).padStart(2, '0')}.webp`);
}

/** 그 성별이 고를 수 있는 사진인가 (남성은 M, 여성은 F) */
export function isPhotoFor(photo: unknown, gender: Gender): photo is string {
  if (typeof photo !== 'string') return false;
  const m = PHOTO_RE.exec(photo);
  return m !== null && m[1] === (gender === 'male' ? 'M' : 'F');
}
