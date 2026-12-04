/**
 * Applies the "For the dev" decisions (scripts/lib/sheet-overrides.mjs) to the businesses already in
 * Sanity, without re-importing the whole sheet. Only the fields each decision touches are written.
 *
 *   node scripts/apply-sheet-fixes.mjs --file "/path/to/sheet.xlsx"          dry run
 *   node scripts/apply-sheet-fixes.mjs --file "/path/to/sheet.xlsx" --write  do it
 *
 * Same document IDs and slugs as scripts/import-sheet.mjs, so the two never disagree.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { getWriteClient } from './lib/sanity-target.mjs';
import { HIDDEN, NO_PIN, PIN, REMOVED, USE_MAIN_PHOTO, FIELD_FIXES } from './lib/sheet-overrides.mjs';
import { mapRow, readSheet, slugify } from './lib/sheet-model.mjs';

const args = process.argv.slice(2);
const WRITE = args.includes('--write');
const file = args[args.indexOf('--file') + 1];
if (!file || !fs.existsSync(file)) {
  console.error('Pass --file "/path/to/OpenKauai Business Master Sheet.xlsx"');
  process.exit(1);
}

const client = getWriteClient();
const raw = client.withConfig({ perspective: 'raw' });
const CACHE = '.cache/sheet-import';
fs.mkdirSync(`${CACHE}/photos`, { recursive: true });

const { rows } = await readSheet(file);
const byRow = new Map(rows.map((row) => [row.__row, row]));
const idOf = (row) =>
  `business-${slugify(String(row['Source ID (HVCB or OpenKauai.org)']).trim().replace(/\.0+$/, ''))}`;
const touched = new Set([HIDDEN, NO_PIN, PIN, USE_MAIN_PHOTO, FIELD_FIXES].flatMap((map) => [...map.keys()]));

const docs = new Map(
  (
    await raw.fetch(
      `*[_type == "business" && !(_id in path("drafts.**"))]{ _id, name, listed, temporarilyClosed, "hasPhoto": defined(photo.asset), "hasPoint": defined(location.lat), "town": area->title }`
    )
  ).map((doc) => [doc._id, doc])
);

async function uploadPhoto(url) {
  const key = crypto.createHash('sha1').update(url).digest('hex');
  const cacheFile = `${CACHE}/photos/${key}.json`;
  if (fs.existsSync(cacheFile)) return JSON.parse(fs.readFileSync(cacheFile, 'utf8')).assetId;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 OpenKauaiImport' },
    signal: AbortSignal.timeout(30000),
  });
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok || !type.startsWith('image/') || type.includes('svg')) throw new Error(`${res.status} ${type}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 1500) throw new Error('image too small');
  const asset = await client.assets.upload('image', buffer, {
    filename: `${key}.${type.split('/')[1].split(';')[0]}`,
    contentType: type,
  });
  fs.writeFileSync(cacheFile, JSON.stringify({ assetId: asset._id, url }));
  return asset._id;
}

// Fields a decision can change. Set from the mapped row when it has a value, removed when it does not.
const FIELDS = [
  'listed',
  'temporarilyClosed',
  'reopeningDate',
  'hoursKind',
  'openingHours',
  'hoursNote',
  'hoursConfirmedAt',
  'phone',
  'goodToKnow',
];

const plan = [];
for (const row of [...byRow.values()].filter((r) => touched.has(r.__row)).sort((a, b) => a.__row - b.__row)) {
  const record = mapRow(row);
  const id = idOf(row);
  const current = docs.get(id);
  if (!current) {
    plan.push({ id, name: record.name, error: 'not in Sanity' });
    continue;
  }
  const set = {};
  const unset = [];
  for (const field of FIELDS) {
    const value = record.doc[field];
    const empty = value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
    if (empty) unset.push(field);
    else set[field] = value;
  }
  set.listed = record.doc.listed;
  if (record.location) set.location = { _type: 'geopoint', lat: record.location.lat, lng: record.location.lng };
  else unset.push('location');

  let asset;
  let photoNote;
  if (USE_MAIN_PHOTO.has(row.__row)) {
    try {
      asset = await uploadPhoto(record.photoUrls[0]);
      const alt = `${record.name} in ${current.town}`;
      set.photo = { _type: 'image', asset: { _type: 'reference', _ref: asset }, alt };
      photoNote = 'photo uploaded';
    } catch (error) {
      photoNote = `PHOTO FAILED: ${error.message}`;
    }
  }
  plan.push({ id, name: record.name, row: row.__row, set, unset, photoNote, was: current });
}

const removals = [...REMOVED.keys()].map((n) => ({ row: n, id: idOf(byRow.get(n)), name: REMOVED.get(n) }));
const refs = await raw.fetch(`*[references($ids)]{ _id, _type }`, { ids: removals.map((r) => r.id) });

console.log('\n=== Removals ===');
removals.forEach((r) =>
  console.log(`  row ${r.row} ${r.name}: ${docs.has(r.id) ? 'in Sanity, will delete' : 'already gone'}`)
);
console.log(
  '  documents that refer to them:',
  refs.map((r) => `${r._type}:${r._id}`)
);

console.log('\n=== Changes ===');
for (const item of plan) {
  if (item.error) {
    console.log(`  ${item.name}: ${item.error}`);
    continue;
  }
  const bits = [];
  if (item.set.listed === false && item.was.listed !== false) bits.push('HIDE');
  if (item.set.listed !== false && item.was.listed === false) bits.push('SHOW');
  if (item.set.temporarilyClosed !== Boolean(item.was.temporarilyClosed))
    bits.push(`closed ${item.was.temporarilyClosed} -> ${Boolean(item.set.temporarilyClosed)}`);
  if (item.set.location && !item.was.hasPoint) bits.push('PIN');
  if (!item.set.location && item.was.hasPoint) bits.push('REMOVE PIN');
  if (item.photoNote) bits.push(item.photoNote);
  if (item.set.phone) bits.push(`phone ${item.set.phone}`);
  console.log(`  [${item.row}] ${item.name}: ${bits.join(', ') || 'fields refreshed'}`);
}

if (!WRITE) {
  console.log('\nDry run: nothing written.');
  process.exit(0);
}

if (refs.length) {
  console.error('\nNot deleting: other documents still refer to these businesses.');
  process.exit(2);
}

fs.mkdirSync('backups', { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const everything = await raw.fetch(`*[_type == "business"]`);
fs.writeFileSync(`backups/pre-sheet-fixes-${stamp}.ndjson`, everything.map((d) => JSON.stringify(d)).join('\n'));
console.log(`\nBackup: backups/pre-sheet-fixes-${stamp}.ndjson (${everything.length} businesses)`);

for (const item of plan.filter((p) => !p.error)) {
  let patch = client.patch(item.id).set(item.set);
  if (item.unset.length) patch = patch.unset(item.unset);
  await patch.commit();
}
for (const removal of removals) {
  if (docs.has(removal.id)) await client.delete(removal.id);
}

const check = await raw.fetch(`{
  "total": count(*[_type == "business"]),
  "listed": count(*[_type == "business" && listed != false]),
  "withPin": count(*[_type == "business" && listed != false && defined(location.lat)]),
  "withPhoto": count(*[_type == "business" && listed != false && defined(photo.asset)]),
  "closedListed": *[_type == "business" && listed != false && temporarilyClosed == true].name
}`);
console.log('\n=== Check ===');
console.log(check);
