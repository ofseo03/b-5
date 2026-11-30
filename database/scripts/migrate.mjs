#!/usr/bin/env node
// 사용법: DATABASE_URL=postgres://... node scripts/migrate.mjs [--seed] [--reset]
//  --reset : public 스키마를 지우고 처음부터 (로컬·테스트 전용)
//  --seed  : seeds/*.sql (테스트용 가상 프로필) 적용
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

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
      for (const file of readdirSync(join(root, 'seeds')).filter((f) => f.endsWith('.sql')).sort()) {
        await client.query(readFileSync(join(root, 'seeds', file), 'utf8'));
        log(`seeded: ${file}`);
      }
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
