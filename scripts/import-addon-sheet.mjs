/**
 * Add businesses from an add-on Excel sheet (same columns as the master sheet) into Sanity
 * WITHOUT deleting existing businesses, categories, areas, or touching home/plan page curation.
 *
 *   node scripts/import-addon-sheet.mjs --file "/path/to/addon.xlsx"             dry run
 *   node scripts/import-addon-sheet.mjs --file "/path/to/addon.xlsx" --write     do it
 *   node scripts/import-addon-sheet.mjs --file ... --sheet "Tab Name" --write    explicit tab
 *   node scripts/import-addon-sheet.mjs --file ... --write --skip-photos         no photo upload
 *
 * Only runs against the Open Kauaʻi project (see scripts/lib/sanity-target.mjs).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { getWriteClient } from './lib/sanity-target.mjs';
import { SECTIONS, compact, fold, mapRow, readSheet, slugify } from './lib/sheet-model.mjs';

// ---------- arguments ----------
const args = process.argv.slice(2);
const WRITE = args.includes('--write');
const SKIP_PHOTOS = args.includes('--skip-photos');
const argValue = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
const file = argValue('--file');
const sheetName = argValue('--sheet') ?? null;
if (!file || !fs.existsSync(file)) {
  console.error('Pass --file "/path/to/sheet.xlsx"');
  process.exit(1);
}

const CACHE = '.cache/sheet-import';
fs.mkdirSync(`${CACHE}/photos`, { recursive: true });
const client = getWriteClient();
const raw = client.withConfig({ perspective: 'raw' });

const BOUNDS = { minLat: 21.86, maxLat: 22.24, minLng: -159.8, maxLng: -159.29 };
const inBounds = ({ lat, lng }) =>
  lat >= BOUNDS.minLat && lat <= BOUNDS.maxLat && lng >= BOUNDS.minLng && lng <= BOUNDS.maxLng;

const countBy = (items, key) => items.reduce((acc, item) => ((acc[key(item)] = (acc[key(item)] ?? 0) + 1), acc), {});
const log = (...parts) => console.log(...parts);

// ---------- 1. read the sheet ----------
const { rows } = await readSheet(file, sheetName);
const records = rows.map((row) => mapRow(row, { applyOverrides: false }));
const invalid = records.filter((r) => !r.name || !SECTIONS.includes(r.section) || !r.type || !r.sourceId);
if (invalid.length) {
  console.error(
    'Rows missing a name, section, type or source ID:',
    invalid.map((r) => `row ${r.row} ${r.name}`)
  );
  process.exit(1);
}
const dupSource = Object.entries(countBy(records, (r) => r.sourceId)).filter(([, n]) => n > 1);
if (dupSource.length) {
  console.error('Duplicate source IDs in the sheet:', dupSource);
  process.exit(1);
}

// ---------- 2. what is in Sanity now ----------
const existing = await raw.fetch(`{
  "businesses": *[_type == "business" && !(_id in path("drafts.**"))]{ _id, name, "slug": slug.current, sourceId },
  "categories": *[_type == "category" && !(_id in path("drafts.**"))]{ _id, title, "slug": slug.current, section, order },
  "areas": *[_type == "area" && !(_id in path("drafts.**"))]{ _id, title, "slug": slug.current },
  "regions": *[_type == "region" && !(_id in path("drafts.**"))]{ _id, title, "areaRefs": areas[]._ref }
}`);
const existingById = new Map(existing.businesses.map((b) => [b._id, b]));
const existingByFoldName = new Map(existing.businesses.map((b) => [fold(b.name), b]));

// ---------- 3. categories (reuse existing, create missing after max order) ----------
const existingCategoryByKey = new Map(existing.categories.map((c) => [`${c.section}|${fold(c.title)}`, c]));
const usedCategorySlugs = new Set(existing.categories.map((c) => c.slug).filter(Boolean));
const maxOrderBySection = new Map();
for (const c of existing.categories) {
  const prev = maxOrderBySection.get(c.section) ?? 0;
  if ((c.order ?? 0) > prev) maxOrderBySection.set(c.section, c.order);
}

const categories = new Map(); // `${section}|${type}` -> { _id, title, section, slug, order, isNew }
for (const section of SECTIONS) {
  const types = Object.entries(
    countBy(
      records.filter((r) => r.section === section),
      (r) => r.type
    )
  ).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  let nextOrder = maxOrderBySection.get(section) ?? 0;
  for (const [type] of types) {
    const existingCat = existingCategoryByKey.get(`${section}|${fold(type)}`);
    if (existingCat) {
      categories.set(`${section}|${type}`, { ...existingCat, isNew: false });
      continue;
    }
    let slug = slugify(type);
    if (usedCategorySlugs.has(slug)) slug = `${section}-${slug}`;
    usedCategorySlugs.add(slug);
    nextOrder += 1;
    categories.set(`${section}|${type}`, {
      _id: `category-${section}-${slugify(type)}`,
      title: type,
      section,
      slug,
      order: nextOrder,
      isNew: true,
    });
  }
}

// ---------- 4. towns and regions (additive only) ----------
const ISLANDWIDE = { _id: 'area-islandwide-online', title: 'Islandwide / Online' };
const existingAreaByFold = new Map(existing.areas.map((a) => [fold(a.title), a]));
const areas = new Map(); // fold -> { _id, title, isNew }
const townVariants = new Map();
for (const r of records) townVariants.set(fold(r.town), [...(townVariants.get(fold(r.town)) ?? []), r.town]);

function areaFor(town) {
  const key = fold(town);
  if (!key || key === 'islandwide' || key === 'kauai') {
    return { ...ISLANDWIDE, isNew: !existing.areas.some((a) => a._id === ISLANDWIDE._id) };
  }
  if (areas.has(key)) return areas.get(key);
  const known = existingAreaByFold.get(key);
  const variants = townVariants.get(key) ?? [town];
  const title = known?.title ?? variants.find((v) => /[ʻāēīōūĀĒĪŌŪ]/.test(v)) ?? variants[0];
  const area = { _id: known?._id ?? `area-${slugify(title)}`, title, isNew: !known };
  areas.set(key, area);
  return area;
}
for (const r of records) r.area = areaFor(r.town);

// Attach only newly created towns to their region without modifying existing towns.
const regionByFold = new Map(existing.regions.map((r) => [fold(r.title), r]));
const regionAdditions = new Map(); // regionId -> Set<areaId>
for (const r of records) {
  if (!r.area.isNew) continue;
  if (r.area._id === ISLANDWIDE._id || fold(r.region) === 'islandwide') continue;
  const target = regionByFold.get(fold(r.region));
  if (!target) continue;
  if ((target.areaRefs ?? []).includes(r.area._id)) continue;
  const set = regionAdditions.get(target._id) ?? new Set();
  set.add(r.area._id);
  regionAdditions.set(target._id, set);
}

// ---------- 5. IDs and slugs (never clash with existing Sanity slugs) ----------
const usedSlugs = new Set(existing.businesses.map((b) => b.slug).filter(Boolean));
const nameMatches = [];
for (const r of records) {
  r._id = `business-${slugify(r.sourceId)}`;
  r.category = categories.get(`${r.section}|${r.type}`);
  const old = existingById.get(r._id);
  if (old?.slug) {
    r.slug = old.slug;
    r.slugKept = true;
  } else {
    const byName = existingByFoldName.get(fold(r.name));
    if (byName) nameMatches.push(`${r.name} (sheet ${r._id}) matches existing ${byName.name} (${byName._id})`);
  }
}
for (const r of records) {
  if (r.slug) continue;
  let slug = slugify(r.name);
  if (usedSlugs.has(slug)) slug = `${slug}-${slugify(r.area.title)}`;
  if (usedSlugs.has(slug)) slug = `${slug}-${slugify(r.sourceId)}`;
  usedSlugs.add(slug);
  r.slug = slug;
  r.slugRenamed = slug !== slugify(r.name);
}

// ---------- 6. map position ----------
const notOnMap = [];
for (const r of records) {
  if (r.location && !inBounds(r.location)) {
    notOnMap.push(`${r.name}: ${r.location.lat}, ${r.location.lng} is outside Kauaʻi, not used`);
    r.location = undefined;
  }
  if (!r.location) notOnMap.push(`${r.name} (${r.section})`);
}

// ---------- 7. report ----------
const newCategories = [...categories.values()].filter((c) => c.isNew);
const newAreas = [...areas.values()].filter((a) => a.isNew);
const withPhoto = records.filter((r) => r.photoUrls.length);

log('\n=== Add-on Sheet ===');
log(`Rows: ${records.length}. Listed: ${records.filter((r) => r.doc.listed).length}.`);
log(
  'Per section:',
  countBy(records, (r) => r.section)
);
log(`Categories reused: ${categories.size - newCategories.length}. New categories to create: ${newCategories.length}`);
newCategories.forEach((c) => log(`  + ${c._id} (${c.title}, order ${c.order}, slug ${c.slug})`));
log('Towns used:', [...new Set(records.map((r) => r.area.title))].sort().join(', '));
log(
  'New towns to create:',
  newAreas.map((a) => `${a._id} (${a.title})`)
);
log(
  'Region additions:',
  [...regionAdditions.entries()].map(([regionId, ids]) => `${regionId}: +${[...ids].join(', ')}`)
);

log('\n=== Businesses & URLs ===');
log(
  `Updating existing by ID: ${records.filter((r) => r.slugKept).length}. Creating new: ${records.filter((r) => !r.slugKept).length}. Renamed slugs: ${records.filter((r) => r.slugRenamed).length}`
);
if (nameMatches.length) log('WARNING — existing Sanity listings with the same name:', nameMatches);

log('\n=== Map & Hours & Photos ===');
log(`On the map: ${records.filter((r) => r.location).length} of ${records.length}`);
log(
  `Hours — Weekly: ${records.filter((r) => r.doc.openingHours).length}, By booking: ${records.filter((r) => r.doc.hoursKind === 'byBooking').length}, Text only: ${records.filter((r) => r.doc.hoursNote && !r.doc.openingHours && !r.doc.hoursKind).length}`
);
log(`Mentions populated: ${records.filter((r) => r.doc.mentions?.length).length} of ${records.length}`);
log(`Offerings populated: ${records.filter((r) => r.doc.offerings?.length).length} of ${records.length}`);
log(
  `Photos to upload/reuse: ${withPhoto.reduce((n, r) => n + r.photoUrls.length, 0)} for ${withPhoto.length} businesses`
);

const noted = records.filter((r) => r.notes.length);
if (noted.length) {
  log(`\nRow notes (${noted.length}):`);
  noted.forEach((r) => log(`  ${r.name}: ${r.notes.join('; ')}`));
}

if (!WRITE) {
  log('\nDry run: nothing written. Pass --write to commit to Sanity.');
  process.exit(0);
}

// ================= WRITE =================
log('\n=== Writing ===');

// 1. backup
fs.mkdirSync('backups', { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const backupFile = `backups/pre-addon-import-${stamp}.ndjson`;
const everything = await raw.fetch(`*[!(_type match "system.*") && !(_type match "sanity.*")]`);
fs.writeFileSync(backupFile, everything.map((doc) => JSON.stringify(doc)).join('\n'));
log(`Backup: ${backupFile} (${everything.length} documents)`);

// 2. photos
const assetByUrl = new Map();
async function uploadPhoto(url) {
  const key = crypto.createHash('sha1').update(url).digest('hex');
  const cacheFile = `${CACHE}/photos/${key}.json`;
  if (fs.existsSync(cacheFile)) return JSON.parse(fs.readFileSync(cacheFile, 'utf8')).assetId;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 OpenKauaiImport' },
        signal: AbortSignal.timeout(30000),
      });
      const type = res.headers.get('content-type') ?? '';
      if (!res.ok || !type.startsWith('image/')) throw new Error(`${res.status} ${type}`);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length < 1500) throw new Error('image too small');
      const asset = await client.assets.upload('image', buffer, {
        filename: `${key}.${type.split('/')[1].split(';')[0]}`,
        contentType: type,
      });
      fs.writeFileSync(cacheFile, JSON.stringify({ assetId: asset._id, url }));
      return asset._id;
    } catch (error) {
      if (attempt === 3) return { error: String(error.message ?? error) };
      await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
    }
  }
}

const photoFailures = [];
if (!SKIP_PHOTOS) {
  const urls = [...new Set(records.flatMap((r) => r.photoUrls))];
  let next = 0;
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      while (next < urls.length) {
        const url = urls[next++];
        const result = await uploadPhoto(url);
        if (typeof result === 'string') assetByUrl.set(url, result);
        else photoFailures.push(`${url.slice(0, 90)}: ${result.error}`);
      }
    })
  );
  log(`Photos uploaded or reused: ${assetByUrl.size} of ${urls.length}. Failed: ${photoFailures.length}`);
  photoFailures.forEach((f) => log('  ', f));
}

// 3. create new categories & areas
const ref = (id) => ({ _type: 'reference', _ref: id });
const imageField = (assetId, alt) => ({ _type: 'image', asset: ref(assetId), alt });
const scrapedAt = new Date().toISOString();

const referenceDocs = [
  ...newCategories.map((c) => ({
    _id: c._id,
    _type: 'category',
    title: c.title,
    slug: { _type: 'slug', current: c.slug },
    section: c.section,
    order: c.order,
  })),
  ...newAreas.map((a) => ({
    _id: a._id,
    _type: 'area',
    title: a.title,
    slug: { _type: 'slug', current: slugify(a.title) },
  })),
];
if (referenceDocs.length) {
  let tx = client.transaction();
  for (const doc of referenceDocs) tx = tx.createIfNotExists(doc);
  await tx.commit();
  log(`New categories and towns created: ${referenceDocs.length}`);
}

// 4. attach new towns to regions
for (const [regionId, areaIds] of regionAdditions) {
  const region = existing.regions.find((r) => r._id === regionId);
  const combined = [...new Set([...(region?.areaRefs ?? []), ...areaIds])];
  await client
    .patch(regionId)
    .set({ areas: combined.map((id) => ({ _key: id.replace(/^area-/, ''), ...ref(id) })) })
    .commit();
  log(`Region ${regionId} updated with: ${[...areaIds].join(', ')}`);
}

// 5. upsert businesses
const businessDocs = records.map((r) => {
  const assets = r.photoUrls.map((url) => assetByUrl.get(url)).filter(Boolean);
  const alt = r.area._id === ISLANDWIDE._id ? r.name : `${r.name} in ${r.area.title}`;
  return compact({
    _id: r._id,
    _type: 'business',
    slug: { _type: 'slug', current: r.slug },
    category: ref(r.category._id),
    area: ref(r.area._id),
    location: r.location ? { _type: 'geopoint', lat: r.location.lat, lng: r.location.lng } : undefined,
    photo: assets[0] ? imageField(assets[0], alt) : undefined,
    gallery: assets.slice(1).map((id, i) => ({ _key: `p${i}`, ...imageField(id, alt) })),
    scrapedAt,
    ...r.doc,
  });
});

const BATCH = 20;
for (let i = 0; i < businessDocs.length; i += BATCH) {
  let batch = client.transaction();
  for (const doc of businessDocs.slice(i, i + BATCH)) batch = batch.createOrReplace(doc);
  await batch.commit();
  log(`  businesses ${i + 1}-${Math.min(i + BATCH, businessDocs.length)}`);
}

// 6. verify
const check = await raw.fetch(`{
  "totalBusinesses": count(*[_type == "business"]),
  "listed": count(*[_type == "business" && listed != false]),
  "servicesListed": count(*[_type == "business" && listed != false && category->section == "services"]),
  "kwpaCount": count(*[_type == "business" && sourceId match "KWPA*"]),
  "orphanBusinesses": count(*[_type == "business" && (!defined(category) || !defined(area))])
}`);
log('\n=== Check ===');
log(check);
log('Done.');
