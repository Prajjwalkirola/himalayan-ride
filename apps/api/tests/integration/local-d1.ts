import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';

const migrations = new URL('../../migrations/', import.meta.url);

export function newLocalDatabase() {
  return getPlatformProxy<{ DB: D1Database }>({
    configPath: fileURLToPath(new URL('../../wrangler.jsonc', import.meta.url)),
    persist: false,
  });
}

export async function migrate(
  db: D1Database,
  phase: 'all' | 'baseline' | 'upgrade' = 'all',
) {
  const files = (await readdir(migrations))
    .filter((file) => file.endsWith('.sql'))
    .sort();
  for (const [index, file] of files.entries()) {
    if (
      (phase === 'baseline' && index > 0) ||
      (phase === 'upgrade' && index === 0)
    )
      continue;
    const sql = await readFile(new URL(file, migrations), 'utf8');
    await db.batch(
      sql
        .split('--> statement-breakpoint')
        .map((statement) => statement.trim())
        .filter(Boolean)
        .map((statement) => db.prepare(statement)),
    );
  }
}
