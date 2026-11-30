import request from 'supertest';
import type { Express } from 'express';

export const ANSWERS = [
  { questionId: 'weekend', choiceIds: ['cafe', 'book', 'exhibit'], text: '' },
  { questionId: 'weekend_more', choiceIds: [], text: '요즘은 소설을 많이 읽어요' },
  { questionId: 'social', choiceIds: ['slow'], text: '' },
  { questionId: 'tone', choiceIds: ['warm'], text: '' },
  { questionId: 'values', choiceIds: ['care', 'talk', 'taste'], text: '' },
  { questionId: 'conflict', choiceIds: ['think'], text: '' },
  { questionId: 'ideal', choiceIds: [], text: '전시 보고 카페에서 천천히 이야기 나누기' },
];

export const HONG = '00000000-0000-4000-8000-000000000001';
export const YOUNGHEE = '00000000-0000-4000-8000-000000000003';

export async function signUp(app: Express, nickname = '산책하는 수달', animal = 'otter') {
  const res = await request(app).post('/api/users').send({ nickname, animal }).expect(201);
  const token = res.body.token as string;
  const auth = { Authorization: `Bearer ${token}` };
  return { token, auth, user: res.body.user as { id: string } };
}

export async function onboard(app: Express, nickname?: string) {
  const s = await signUp(app, nickname);
  await request(app).put('/api/me/persona').set(s.auth).send({ answers: ANSWERS }).expect(200);
  return s;
}
