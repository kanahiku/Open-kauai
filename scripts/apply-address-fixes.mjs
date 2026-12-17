/**
 * Writes the address, phone and map-pin fixes in scripts/lib/address-fixes.mjs to the businesses in Sanity,
 * without re-importing the whole sheet. Only these fields are written:
 *   - address (always, for every fix)
 *   - phone (only when the fix sets a phone)
 *   - location (only when the fix sets coordinates)
 *
 *   node scripts/apply-address-fixes.mjs --file "/path/to/OpenKauai Business Master Sheet.xlsx"          dry run
 *   node scripts/apply-address-fixes.mjs --file "/path/to/OpenKauai Business Master Sheet.xlsx" --write  do it
 */
import fs from 'node:fs';
import { getWriteClient } from './lib/sanity-target.mjs';
import { ADDRESS_FIXES } from './lib/address-fixes.mjs';
import { mapRow, readSheet, slugify } from './lib/sheet-model.mjs';

const args = process.argv.slice(2);
const WRITE = args.includes('--write');
const file = args[args.indexOf('--file') + 1];
if (!file || !fs.existsSync(file)) {
  console.error('Pass --file "/path/to/OpenKauai Business Master Sheet.xlsx"');
  process.exit(1);
}

const client = getWriteClient();
const { rows } = await readSheet(file);
const byRow = new Map(rows.map((row) => [row.__row, row]));

const docs = await client.fetch(
  `*[_type == "business" && !(_id in path("drafts.**"))]{ _id, name, "slug": slug.current, address, phone, "lat": location.lat, "lng": location.lng }`
);
const bySlug = new Map();
for (const doc of docs) {
  if (!bySlug.has(doc.slug)) bySlug.set(doc.slug, []);
  bySlug.get(doc.slug).push(doc);
}

const plan = [];
const problems = [];
for (const [rowNumber, fix] of ADDRESS_FIXES) {
  const row = byRow.get(rowNumber);
  if (!row || row['Business name'] !== fix.name) {
    problems.push(`row ${rowNumber}: sheet row does not match "${fix.name}"`);
    continue;
  }
  const matches = bySlug.get(slugify(fix.name)) ?? [];
  if (matches.length !== 1) {
    problems.push(`row ${rowNumber} "${fix.name}": ${matches.length} Sanity documents found (expected 1)`);
    continue;
  }
  const doc = matches[0];
  const record = mapRow(row);
  const next = record.doc;
  const set = {};
  if (next.address !== (doc.address ?? '')) set.address = next.address;
  if (fix.cells.Phone && next.phone !== (doc.phone ?? '')) set.phone = next.phone;
  if (fix.cells.Latitude && record.location) {
    const { lat, lng } = record.location;
    if (doc.lat !== lat || doc.lng !== lng) set.location = { _type: 'geopoint', lat, lng };
  }
  if (Object.keys(set).length) plan.push({ id: doc._id, name: fix.name, was: doc, set });
}

console.log(
  `\n=== ${WRITE ? 'Writing' : 'Dry run'}: ${plan.length} documents change (of ${ADDRESS_FIXES.size} fixes) ===`
);
for (const item of plan) {
  const lines = [`  ${item.name} (${item.id})`];
  if (item.set.address !== undefined)
    lines.push(`      address: ${JSON.stringify(item.was.address ?? null)} -> ${JSON.stringify(item.set.address)}`);
  if (item.set.phone !== undefined)
    lines.push(`      phone:   ${JSON.stringify(item.was.phone ?? null)} -> ${JSON.stringify(item.set.phone)}`);
  if (item.set.location)
    lines.push(
      `      location: (${item.was.lat}, ${item.was.lng}) -> (${item.set.location.lat}, ${item.set.location.lng})`
    );
  console.log(lines.join('\n'));
}
if (problems.length) {
  console.log('\n=== Problems (nothing written for these) ===');
  problems.forEach((p) => console.log(`  ${p}`));
}

if (!WRITE) {
  console.log('\nDry run only. Add --write to apply.');
  process.exit(0);
}
if (problems.length) {
  console.error('\nStopping: fix the problems above before writing.');
  process.exit(1);
}

let done = 0;
for (const item of plan) {
  await client.patch(item.id).set(item.set).commit();
  done += 1;
}
console.log(`\nDone: ${done} documents updated.`);
