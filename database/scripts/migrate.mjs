#!/usr/bin/env node
// 사용법: DATABASE_URL=postgres://... node scripts/migrate.mjs [--seed] [--reset]
//  --reset : public 스키마를 지우고 처음부터 (로컬·테스트 전용)
//  --seed  : seeds/mock_profiles.json (테스트용 가상 프로필) 적용. 다시 실행하면 내용을 최신으로 맞춘다
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** 가상 프로필 원본 (seeds/mock_profiles.json). 백엔드 메모리 저장소와 프론트엔드 데모도 같은 내용을 쓴다 */
export function loadMockProfiles() {
  return JSON.parse(readFileSync(join(root, 'seeds', 'mock_profiles.json'), 'utf8'));
}

/** 가상 프로필을 넣거나, 이미 있으면 JSON 내용으로 맞춘다 */
async function seedMockProfiles(client) {
  const profiles = loadMockProfiles();
  await client.query('BEGIN');
  try {
    for (const p of profiles) {
      await client.query(
        `INSERT INTO users (id, nickname, animal, gender, photo, is_mock) VALUES ($1, $2, $3, $4, $5, true)
         ON CONFLICT (id) DO UPDATE SET nickname = EXCLUDED.nickname, animal = EXCLUDED.animal, gender = EXCLUDED.gender,
           photo = EXCLUDED.photo`,
        [p.id, p.nickname, p.animal, p.gender, p.photo ?? null],
      );
      await client.query(
        `INSERT INTO personas (user_id, personality, tone, hobbies, "values", ideal, intro, opener, persona_doc)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (user_id) DO UPDATE SET personality = EXCLUDED.personality, tone = EXCLUDED.tone,
           hobbies = EXCLUDED.hobbies, "values" = EXCLUDED."values", ideal = EXCLUDED.ideal,
           intro = EXCLUDED.intro, opener = EXCLUDED.opener, persona_doc = EXCLUDED.persona_doc, updated_at = now()`,
        [p.id, p.persona.personality, p.persona.tone, p.persona.hobbies, p.persona.values, p.persona.ideal, p.intro, p.opener, p.doc ?? null],
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw new Error(`mock_profiles.json: ${err.message}`);
  }
  return profiles.length;
}

export async function migrate(databaseUrl, { seed = false, reset = false, log = console.log } = {}) {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    if (reset) {
      await client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
      log('reset: public schema dropped');
    }
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const applied = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));

    for (const file of readdirSync(join(root, 'migrations')).filter((f) => f.endsWith('.sql')).sort()) {
      if (applied.has(file)) continue;
      const sql = readFileSync(join(root, 'migrations', file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        log(`migrated: ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`${file}: ${err.message}`);
      }
    }

    if (seed) {
      const count = await seedMockProfiles(client);
      log(`seeded: mock_profiles.json (${count})`);
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is required');
    process.exit(1);
  }
  migrate(url, { seed: process.argv.includes('--seed'), reset: process.argv.includes('--reset') }).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
