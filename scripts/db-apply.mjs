// Apply the local dev schema: 00_base_schema.sql then 01..28_*.sql in order,
// against the running local Supabase Postgres container. Stops on first error.
// Usage: node scripts/db-apply.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sqlDir = join(root, 'supabase');

function dbContainer() {
  const out = execFileSync('docker', ['ps', '--filter', 'name=supabase_db', '--format', '{{.Names}}'], { encoding: 'utf8' });
  const name = out.split('\n').map(s => s.trim()).filter(Boolean)[0];
  if (!name) throw new Error('No running supabase_db container found. Run `npx supabase start` first.');
  return name;
}

function applyFile(container, file) {
  const sql = readFileSync(join(sqlDir, file), 'utf8');
  const res = spawnSync('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'], { input: sql, encoding: 'utf8' });
  return res;
}

const container = dbContainer();
const files = readdirSync(sqlDir).filter(f => /^\d\d_.*\.sql$/.test(f)).sort();
console.log(`Applying ${files.length} files to ${container}:`);
for (const f of files) {
  const res = applyFile(container, f);
  if (res.status !== 0) {
    console.error(`\n✗ FAILED at ${f}:\n${res.stderr || res.stdout}`);
    process.exit(1);
  }
  const warn = (res.stderr || '').trim();
  console.log(`  ✓ ${f}${warn ? '  (notices)' : ''}`);
}
console.log('\nAll files applied.');
