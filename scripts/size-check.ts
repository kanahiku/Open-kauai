/**
 * File size gate (SOP: Code standards, "over 400 lines must be split").
 *
 *   npm run check:size
 *
 * - Any source file over 400 lines fails the check.
 * - Files in KNOWN_OVERSIZE are existing debt. They pass at or below their recorded
 *   line count, so they cannot grow. When one is split below 400, remove its entry.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const HARD_LIMIT = 400;
const SCAN_DIRS = ['src', 'scripts', 'studio/schemas', 'studio/lib'];
const EXTENSIONS = ['.ts', '.tsx', '.astro'];
const SKIP = new Set(['node_modules', '.astro', 'dist', '.vercel', '.sanity']);

/** Existing oversize files and their current line counts. Split them, then delete the entry. */
const KNOWN_OVERSIZE: Record<string, number> = {
  'src/scripts/map-explorer.ts': 793,
  'src/lib/sanity/queries.ts': 467,
  'src/components/pages/ListBusinessForm.astro': 455,
  'src/lib/plan.ts': 444,
  'src/lib/listing-form.ts': 425,
  'src/components/business/BusinessDetail.astro': 416,
  'src/components/map/MapView.astro': 404,
};

function walk(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walk(full, out);
    } else if (EXTENSIONS.some((ext) => entry.endsWith(ext)) && !entry.endsWith('.generated.d.ts')) {
      out.push(full);
    }
  }
}

const files: string[] = [];
for (const dir of SCAN_DIRS) {
  try {
    walk(join(ROOT, dir), files);
  } catch {
    // Directory missing in this project: nothing to scan there.
  }
}

const failures: string[] = [];
const cleared: string[] = [];

for (const file of files) {
  const rel = relative(ROOT, file);
  const text = readFileSync(file, 'utf8');
  const lines = text.endsWith('\n') ? text.split('\n').length - 1 : text.split('\n').length;
  const recorded = KNOWN_OVERSIZE[rel];

  if (recorded !== undefined) {
    if (lines > recorded) {
      failures.push(`${rel}: ${lines} lines, grew past its recorded ${recorded}. Split it instead.`);
    } else if (lines <= HARD_LIMIT) {
      cleared.push(`${rel}: now ${lines} lines. Remove it from KNOWN_OVERSIZE.`);
    }
    continue;
  }

  if (lines > HARD_LIMIT) {
    failures.push(`${rel}: ${lines} lines (limit ${HARD_LIMIT}). Split it into smaller modules.`);
  }
}

for (const note of cleared) console.log(`ℹ️  ${note}`);

if (failures.length > 0) {
  console.error('\n❌ File size check failed:\n');
  for (const failure of failures) console.error(`  ${failure}`);
  console.error('');
  process.exit(1);
}

console.log(`✅ File size check passed (${files.length} files scanned, limit ${HARD_LIMIT} lines).`);
