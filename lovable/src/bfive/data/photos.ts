import type { AnimalId, Gender } from '../types';
import { getAnimal } from './animals';

/**
 * 프로필 사진 (사람 캐릭터 일러스트). 가입할 때 동물 캐릭터 대신 성별에 맞는 30장 중 하나를 고른다.
 * 파일은 public/profiles/에 있다 (원본 1376×768에서 인물을 가운데 두고 704px 정사각형으로 잘라 512px WebP로 저장).
 * 값은 경로 문자열이며 백엔드·DB도 같은 규칙으로 검사한다: /profiles/M01.webp ~ M30, /profiles/F01.webp ~ F30.
 */
export interface ProfilePhoto {
  /** M01 ~ M30, F01 ~ F30 */
  id: string;
  gender: Gender;
  /** 저장·전송하는 값 (예: /profiles/M01.webp) */
  path: string;
  /** 사진 배경색. 카드 색조와 사진을 불러오는 동안의 바탕에 쓴다 */
  tint: string;
}

/** 사진 배경색 (사진 왼쪽 위 모서리 평균) */
const TINTS: Record<string, string> = {
  F01: '#e2b0ad',
  F02: '#c5b0bc',
  F03: '#d7bda6',
  F04: '#73899e',
  F05: '#c5d3b8',
  F06: '#bc8288',
  F07: '#f3d3b7',
  F08: '#f1c3a9',
  F09: '#b7b18c',
  F10: '#7388a0',
  F11: '#c3cccb',
  F12: '#ebceca',
  F13: '#dbbc9b',
  F14: '#bdc7d1',
  F15: '#f1bd84',
  F16: '#c09690',
  F17: '#aea69e',
  F18: '#bccad4',
  F19: '#cabac6',
  F20: '#ceae87',
  F21: '#c6c4a9',
  F22: '#d6c4c3',
  F23: '#b8d1c4',
  F24: '#c77d64',
  F25: '#d4af7e',
  F26: '#e9dfcb',
  F27: '#788ea2',
  F28: '#e5e4ce',
  F29: '#d78274',
  F30: '#8f8c9f',
  M01: '#ccbba8',
  M02: '#647c93',
  M03: '#f4bf97',
  M04: '#9ead98',
  M05: '#d5c9d5',
  M06: '#be838e',
  M07: '#ecdcbc',
  M08: '#788ea2',
  M09: '#b8c7d2',
  M10: '#c77d64',
  M11: '#b3c2bb',
  M12: '#ccd0d5',
  M13: '#d1b67d',
  M14: '#beccba',
  M15: '#f7d5ba',
  M16: '#748aa0',
  M17: '#8fa8c4',
  M18: '#bcb492',
  M19: '#d6c0a0',
  M20: '#be7871',
  M21: '#b2cebc',
  M22: '#ebc19d',
  M23: '#e3a487',
  M24: '#edd8a6',
  M25: '#9da1b4',
  M26: '#e1c9bf',
  M27: '#eaddc6',
  M28: '#9babba',
  M29: '#c5bd9b',
  M30: '#c47a6c',
};

export const PHOTOS: ProfilePhoto[] = Object.entries(TINTS).map(([id, tint]) => ({
  id,
  gender: id.startsWith('M') ? 'male' : 'female',
  path: `/profiles/${id}.webp`,
  tint,
}));

/** 그 성별이 고를 수 있는 사진 (남성 M01~M30, 여성 F01~F30) */
export function photosFor(gender: Gender): ProfilePhoto[] {
  return PHOTOS.filter((p) => p.gender === gender);
}

export function findPhoto(path: string | null | undefined): ProfilePhoto | null {
  return (path && PHOTOS.find((p) => p.path === path)) || null;
}

/** 카드 색조: 사진이 있으면 사진 배경색, 없으면(이전 가입자) 동물 캐릭터 색 */
export function avatarTint(photo: string | null | undefined, animal: AnimalId | null | undefined): string {
  return findPhoto(photo)?.tint ?? getAnimal(animal).color;
}

/** 그 성별의 사진 중 하나를 무작위로 고른다. 지금 고른 사진(current)은 빼서 누를 때마다 바뀌게 한다 */
export function randomPhoto(gender: Gender, current: string | null = null, random: () => number = Math.random): string {
  const pool = photosFor(gender).filter((p) => p.path !== current);
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]?.path ?? "";
}
