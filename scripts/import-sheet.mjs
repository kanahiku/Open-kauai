/**
 * Replace the directory with the "OpenKauai Business Master Sheet" (tab "All businesses").
 *
 *   node scripts/import-sheet.mjs --file "/path/to/OpenKauai Business Master Sheet.xlsx"            dry run
 *   node scripts/import-sheet.mjs --file "/path/to/sheet.xlsx" --write                              do it
 *   node scripts/import-sheet.mjs --file ... --write --no-delete                                    add and relink, keep old
 *   node scripts/import-sheet.mjs --file ... --write --skip-photos                                  no photo upload
 *
 * Without `--write` nothing is changed (the only network calls are reads and two address look-ups).
 *
 * Order when writing, so the live site is never empty or pointing at missing documents:
 *   1. Back up every content document to ./backups.
 *   2. Upload photos (cached, so a re-run does not download or upload them again).
 *   3. Write categories, towns and businesses (stable IDs: re-running updates, never duplicates).
 *   4. Make sure the section pages and business page copy exist (scripts/seed-directory-pages.mjs).
 *   5. Point the home page, Plan page, regions and site menus at the new documents.
 *   6. Delete the old businesses and categories that are not in the sheet, once nothing refers to them.
 *
 * Only runs against the Open Kauaʻi project (see scripts/lib/sanity-target.mjs).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { getWriteClient } from './lib/sanity-target.mjs';
import { REMOVED, checkRow } from './lib/sheet-overrides.mjs';
import { SECTIONS, compact, fold, mapRow, readSheet, slugify } from './lib/sheet-model.mjs';

// ---------- arguments ----------
const args = process.argv.slice(2);
const WRITE = args.includes('--write');
const DELETE_OLD = !args.includes('--no-delete');
const SKIP_PHOTOS = args.includes('--skip-photos');
const fileIndex = args.indexOf('--file');
const file = fileIndex >= 0 ? args[fileIndex + 1] : undefined;
if (!file || !fs.existsSync(file)) {
  console.error('Pass --file "/path/to/OpenKauai Business Master Sheet.xlsx"');
  process.exit(1);
}

const CACHE = '.cache/sheet-import';
fs.mkdirSync(`${CACHE}/photos`, { recursive: true });
const client = getWriteClient();
const raw = client.withConfig({ perspective: 'raw' });

/** Kauaʻi with a little padding. Same box the map uses (src/lib/map.ts). */
const BOUNDS = { minLat: 21.86, maxLat: 22.24, minLng: -159.8, maxLng: -159.29 };
const inBounds = ({ lat, lng }) =>
  lat >= BOUNDS.minLat && lat <= BOUNDS.maxLat && lng >= BOUNDS.minLng && lng <= BOUNDS.maxLng;

const countBy = (items, key) => items.reduce((acc, item) => ((acc[key(item)] = (acc[key(item)] ?? 0) + 1), acc), {});
const log = (...parts) => console.log(...parts);

// ---------- 1. read the sheet ----------
const { rows: allRows } = await readSheet(file);
// Closed for good (scripts/lib/sheet-overrides.mjs): not imported, so a re-run removes them from Sanity.
const rows = allRows.filter((row) => {
  if (!REMOVED.has(row.__row)) return true;
  checkRow(row, REMOVED.get(row.__row));
  return false;
});
const records = rows.map(mapRow);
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
  "businesses": *[_type == "business" && !(_id in path("drafts.**"))]{ _id, "slug": slug.current, sourceId },
  "categories": *[_type == "category" && !(_id in path("drafts.**"))]{ _id, title, section },
  "areas": *[_type == "area" && !(_id in path("drafts.**"))]{ _id, title },
  "regions": *[_type == "region" && !(_id in path("drafts.**"))]{ _id, title, "areaRefs": areas[]._ref },
  "stories": *[_type == "ownerStory" && !(_id in path("drafts.**"))]{ _id, ownerName, "businessRef": business._ref },
  "drafts": *[_id in path("drafts.**") && _type in ["business", "category", "area", "ownerStory"]]._id
}`);
const existingById = new Map(existing.businesses.map((b) => [b._id, b]));

// ---------- 3. categories (section from the sheet's Category, title from its Type) ----------
const categories = new Map(); // key -> { _id, title, section, slug, order, count }
for (const section of SECTIONS) {
  const types = Object.entries(
    countBy(
      records.filter((r) => r.section === section),
      (r) => r.type
    )
  ).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  types.forEach(([type, count], index) => {
    categories.set(`${section}|${type}`, {
      _id: `category-${section}-${slugify(type)}`,
      title: type,
      section,
      order: index + 1,
      count,
    });
  });
}
const usedCategorySlugs = new Set();
for (const category of categories.values()) {
  let slug = slugify(category.title);
  if (usedCategorySlugs.has(slug)) slug = `${category.section}-${slug}`;
  usedCategorySlugs.add(slug);
  category.slug = slug;
}

// ---------- 4. towns and regions ----------
const ISLANDWIDE = { _id: 'area-islandwide-online', title: 'Islandwide / Online' };
const existingAreaByFold = new Map(existing.areas.map((a) => [fold(a.title), a]));
const areas = new Map(); // fold -> { _id, title, isNew }
const townVariants = new Map();
for (const r of records) townVariants.set(fold(r.town), [...(townVariants.get(fold(r.town)) ?? []), r.town]);

function areaFor(town) {
  const key = fold(town);
  if (key === 'islandwide') return { ...ISLANDWIDE, isNew: !existing.areas.some((a) => a._id === ISLANDWIDE._id) };
  if (areas.has(key)) return areas.get(key);
  const known = existingAreaByFold.get(key);
  // Prefer the spelling with ʻokina or kahakō when the sheet has one.
  const variants = townVariants.get(key) ?? [town];
  const title = known?.title ?? variants.find((v) => /[ʻāēīōūĀĒĪŌŪ]/.test(v)) ?? variants[0];
  const area = { _id: known?._id ?? `area-${slugify(title)}`, title, isNew: !known };
  areas.set(key, area);
  return area;
}
for (const r of records) r.area = areaFor(r.town);

// Towns no business in the sheet uses are removed (and taken out of their region).
const usedAreaIds = new Set(records.map((r) => r.area._id));
const oldAreas = existing.areas.filter((a) => !usedAreaIds.has(a._id));
// Owner stories that are not tied to a real listing are placeholders written for the first draft.
const oldStories = existing.stories.filter((story) => !story.businessRef);

// A town goes in the region most of its rows are in. "Islandwide" rows say nothing about a town.
const regionVotes = new Map();
for (const r of records) {
  if (fold(r.town) === 'islandwide' || fold(r.region) === 'islandwide') continue;
  const votes = regionVotes.get(r.area._id) ?? {};
  votes[r.region] = (votes[r.region] ?? 0) + 1;
  regionVotes.set(r.area._id, votes);
}
const regionByFold = new Map(existing.regions.map((r) => [fold(r.title), r]));
const regionRefs = new Map(
  existing.regions.map((r) => [r._id, new Set((r.areaRefs ?? []).filter((id) => usedAreaIds.has(id)))])
);
const regionMoves = [];
for (const [areaId, votes] of regionVotes) {
  const [winner] = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
  const target = regionByFold.get(fold(winner));
  if (!target) {
    regionMoves.push(`${areaId}: no region "${winner}" in Sanity, left as it is`);
    continue;
  }
  for (const [regionId, refs] of regionRefs) {
    if (regionId !== target._id && refs.has(areaId)) {
      refs.delete(areaId);
      regionMoves.push(`${areaId}: ${regionId} -> ${target._id}`);
    }
  }
  if (!regionRefs.get(target._id).has(areaId)) {
    regionRefs.get(target._id).add(areaId);
    if (!regionMoves.some((m) => m.startsWith(`${areaId}:`))) regionMoves.push(`${areaId}: added to ${target._id}`);
  }
}

// ---------- 5. IDs and slugs ----------
const usedSlugs = new Set();
for (const r of records) {
  r._id = `business-${slugify(r.sourceId)}`;
  r.category = categories.get(`${r.section}|${r.type}`);
  const old = existingById.get(r._id);
  if (old?.slug) {
    r.slug = old.slug; // keep the public URL of a listing that already exists
    r.slugKept = true;
    usedSlugs.add(old.slug);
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
const geocoded = [];
async function geocode(address) {
  const url = `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=${encodeURIComponent(address)}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    const match = (await res.json())?.result?.addressMatches?.[0];
    if (!match) return undefined;
    return { lat: match.coordinates.y, lng: match.coordinates.x, matched: match.matchedAddress };
  } catch {
    return undefined;
  }
}
for (const r of records) {
  if (r.location && !inBounds(r.location)) {
    notOnMap.push(`${r.name}: ${r.location.lat}, ${r.location.lng} is outside Kauaʻi, not used`);
    r.location = undefined;
  }
  const isPoBox = /\bP\.?\s?O\.?\s?Box\b/i.test(r.doc.address);
  if (!r.location && r.hasAddress && !r.keepsOffMap && !isPoBox) {
    const found = await geocode(r.doc.address);
    if (found && inBounds(found)) {
      r.location = { lat: found.lat, lng: found.lng };
      geocoded.push(`${r.name}: "${r.doc.address}" -> ${found.matched} (${found.lat}, ${found.lng})`);
    }
  }
  if (!r.location) notOnMap.push(`${r.name} (${r.section}${r.doc.listed ? '' : ', unlisted'})`);
}

// ---------- 7. featured: the 4 most complete open listings per section ----------
const completeness = (r) =>
  (r.doc.website ? 2 : 0) +
  (r.doc.phone ? 2 : 0) +
  (r.doc.openingHours ? 3 : 0) +
  (r.photoUrls.length ? 2 : 0) +
  (r.doc.knownFor ? 1 : 0) +
  (r.doc.address ? 1 : 0);
for (const section of SECTIONS) {
  records
    .filter(
      (r) => r.section === section && r.doc.listed && !r.doc.temporarilyClosed && r.location && r.photoUrls.length
    )
    .sort((a, b) => completeness(b) - completeness(a) || a.name.localeCompare(b.name))
    .slice(0, 4)
    .forEach((r) => (r.doc.featured = true));
}

// ---------- 8. report ----------
const listed = records.filter((r) => r.doc.listed);
const newIds = new Set(records.map((r) => r._id));
const oldBusinesses = existing.businesses.filter((b) => !newIds.has(b._id));
const newCategoryIds = new Set([...categories.values()].map((c) => c._id));
const oldCategories = existing.categories.filter((c) => !newCategoryIds.has(c._id));
const withPhoto = records.filter((r) => r.photoUrls.length);

log('\n=== Sheet ===');
log(
  `Rows: ${records.length}. Listed on the site: ${listed.length}. Unlisted: ${records.length - listed.length}`,
  countBy(
    records.filter((r) => !r.doc.listed),
    (r) => r.hiddenBy
  )
);
log(
  'Listed per section:',
  countBy(listed, (r) => r.section)
);
log(
  'Categories per section:',
  countBy([...categories.values()], (c) => c.section),
  `(${categories.size} in total)`
);
log('Towns:', [...new Set(records.map((r) => r.area.title))].sort().join(', '));
log(
  'New towns to create:',
  [...areas.values()].filter((a) => a.isNew).map((a) => a.title)
);
log('Region changes:', regionMoves);

log('\n=== URLs ===');
log(
  `Kept the existing slug: ${records.filter((r) => r.slugKept).length}. New: ${records.filter((r) => !r.slugKept).length}. Renamed to avoid a clash: ${records.filter((r) => r.slugRenamed).length}`
);
log(
  'Renamed:',
  records.filter((r) => r.slugRenamed).map((r) => r.slug)
);

log('\n=== Map position (latitude / longitude) ===');
log(
  `On the map: ${records.filter((r) => r.location).length} of ${records.length} (${listed.filter((r) => r.location).length} of ${listed.length} listed)`
);
log(
  'From the sheet:',
  records.filter((r) => r.location).length - geocoded.length,
  ' Looked up from the street address:',
  geocoded.length
);
log('Look-ups:', geocoded);
log(`Not on the map (${notOnMap.length}):`, notOnMap);

log('\n=== Hours ===');
log(
  'Weekly hours read:',
  records.filter((r) => r.doc.openingHours).length,
  ' Text only:',
  records.filter((r) => r.doc.hoursNote && !r.doc.openingHours && r.doc.hoursKind !== 'none').length,
  ' By booking:',
  records.filter((r) => r.doc.hoursKind === 'byBooking').length,
  ' Stays (no open/closed):',
  records.filter((r) => r.doc.hoursKind === 'none').length
);
log(
  'Weekly hours but no check date (will show "Hours need confirmation"):',
  records.filter((r) => r.doc.openingHours && !r.doc.hoursConfirmedAt).length
);
log(
  'Temporarily closed or reopening soon:',
  records.filter((r) => r.doc.temporarilyClosed).map((r) => `${r.name} ${r.doc.reopeningDate ?? ''}`)
);

log('\n=== Sidebar buttons (listed businesses) ===');
log(
  'Booking button:',
  listed.filter((r) => r.doc.bookingUrl).length,
  ' Call:',
  listed.filter((r) => r.doc.phone).length,
  ' Website:',
  listed.filter((r) => r.doc.website).length,
  ' Directions:',
  listed.filter((r) => r.location || r.doc.address).length
);

log('\n=== Photos ===');
log(
  `Photos to upload: ${withPhoto.reduce((n, r) => n + r.photoUrls.length, 0)} for ${withPhoto.length} businesses. Placeholder: ${records.length - withPhoto.length}`
);
log(
  'Main photo skipped because the sheet flags it as a logo / no real photo:',
  records.filter((r) => r.mainFlagged).length,
  ' (of those, a second photo used instead:',
  records.filter((r) => r.mainFlagged && r.photoUrls.length).length + ')'
);

log('\n=== Replacing ===');
log(
  `Existing businesses: ${existing.businesses.length}. Updated in place: ${existing.businesses.length - oldBusinesses.length}. To delete: ${oldBusinesses.length}. New: ${records.length - (existing.businesses.length - oldBusinesses.length)}`
);
log(`Existing categories to delete: ${oldCategories.length} (${oldCategories.map((c) => c.title).join(', ')})`);
log(`Towns no business uses, to delete: ${oldAreas.length} (${oldAreas.map((a) => a.title).join(', ')})`);
log(`Placeholder owner stories to delete: ${oldStories.length} (${oldStories.map((s) => s.ownerName).join(', ')})`);
log(`Drafts of businesses/categories/towns/stories in Sanity: ${existing.drafts.length}`);
const noted = records.filter((r) => r.notes.length);
log(`\nRow notes (${noted.length} rows). First 25:`);
noted.slice(0, 25).forEach((r) => log(`  ${r.name}: ${r.notes.join('; ')}`));

fs.writeFileSync(
  `${CACHE}/report.json`,
  JSON.stringify(
    {
      notOnMap,
      geocoded,
      regionMoves,
      notes: noted.map((r) => ({ name: r.name, notes: r.notes })),
      oldBusinesses,
      oldCategories,
    },
    null,
    1
  )
);

if (!WRITE) {
  log('\nDry run: nothing written. Report details are in .cache/sheet-import/report.json');
  process.exit(0);
}

// ================= WRITE =================
log('\n=== Writing ===');

// 1. backup
fs.mkdirSync('backups', { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const backupFile = `backups/pre-sheet-import-${stamp}.ndjson`;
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
  let done = 0;
  let next = 0;
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      while (next < urls.length) {
        const url = urls[next++];
        const result = await uploadPhoto(url);
        if (typeof result === 'string') assetByUrl.set(url, result);
        else photoFailures.push(`${url.slice(0, 80)}: ${result.error}`);
        if (++done % 50 === 0) log(`  photos ${done}/${urls.length}`);
      }
    })
  );
  log(`Photos uploaded or reused: ${assetByUrl.size} of ${urls.length}. Failed: ${photoFailures.length}`);
  photoFailures.slice(0, 10).forEach((f) => log('  ', f));
}

// 3. categories, towns, businesses
const ref = (id) => ({ _type: 'reference', _ref: id });
const imageField = (assetId, alt) => ({ _type: 'image', asset: ref(assetId), alt });
const scrapedAt = new Date().toISOString();

const referenceDocs = [
  ...[...categories.values()].map((c) => ({
    _id: c._id,
    _type: 'category',
    title: c.title,
    slug: { _type: 'slug', current: c.slug },
    section: c.section,
    order: c.order,
  })),
  ...[...areas.values()]
    .filter((a) => a.isNew)
    .map((a) => ({ _id: a._id, _type: 'area', title: a.title, slug: { _type: 'slug', current: slugify(a.title) } })),
];
let tx = client.transaction();
for (const doc of referenceDocs) tx = tx.createIfNotExists(doc);
await tx.commit();
log(`Categories and new towns ensured: ${referenceDocs.length}`);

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

// 4. section pages and business page copy
execFileSync('node', ['scripts/seed-directory-pages.mjs'], { stdio: 'inherit' });
const dining = await client.getDocument('sectionPage-dining');
if (dining?.primaryActionLabel === 'View menu') {
  await client.patch('sectionPage-dining').set({ primaryActionLabel: 'Reserve or view menu' }).commit();
}

// 5. regions, home page, Plan page, menus
for (const region of existing.regions) {
  const refs = [...regionRefs.get(region._id)];
  const before = region.areaRefs ?? [];
  if (refs.length === before.length && refs.every((id) => before.includes(id))) continue;
  await client
    .patch(region._id)
    .set({ areas: refs.map((id) => ({ _key: id.replace(/^area-/, ''), ...ref(id) })) })
    .commit();
  log(`Region ${region._id} towns updated`);
}

const ownerOf = (r) => assetByUrl.get(r.photoUrls[0]);
const tileFor = (section) => {
  const pick = records.find((r) => r.section === section && r.doc.featured && ownerOf(r));
  return pick ? imageField(ownerOf(pick), pick.name) : undefined;
};
const home = await client.getDocument('homePage');
if (home) {
  const have = new Set((home.sections ?? []).map((s) => s.section));
  const extra = [
    {
      section: 'shopping',
      tabLabel: 'Shopping',
      tabOrder: 4,
      tileTitle: 'Shopping',
      countNoun: 'places to shop',
      shelfEyebrow: 'SHOPPING',
      shelfTitle: 'Where to shop',
    },
    {
      section: 'services',
      tabLabel: 'Services',
      tabOrder: 5,
      tileTitle: 'Services',
      countNoun: 'local services',
      shelfEyebrow: 'SERVICES',
      shelfTitle: 'Help on the island',
    },
  ]
    .filter((s) => !have.has(s.section))
    .map((s) =>
      compact({
        _type: 'homeSection',
        _key: `s-${s.section}`,
        comingSoonLabel: 'Coming soon',
        tileImage: tileFor(s.section),
        ...s,
      })
    );

  // Pins: the listings with a map position, spread across the island.
  const pinPool = records.filter((r) => r.doc.listed && r.location && r.section !== 'services' && r.photoUrls.length);
  const picked = [];
  const seed = pinPool.find((r) => r.doc.featured) ?? pinPool[0];
  if (seed) picked.push(seed);
  while (picked.length < Math.min(8, pinPool.length)) {
    let best;
    let bestScore = -1;
    for (const candidate of pinPool) {
      if (picked.includes(candidate)) continue;
      const score = Math.min(
        ...picked.map(
          (p) => (p.location.lat - candidate.location.lat) ** 2 + (p.location.lng - candidate.location.lng) ** 2
        )
      );
      if (score > bestScore) [best, bestScore] = [candidate, score];
    }
    picked.push(best);
  }
  const patch = client.patch('homePage').set({
    sections: [...(home.sections ?? []), ...extra],
    madeHerePins: picked.map((r, i) => ({ _key: `pin${i}`, ...ref(r._id) })),
  });
  const oldIds = new Set(oldBusinesses.map((b) => b._id));
  const stale = [];
  if ((home.madeHereBusinesses ?? []).some((b) => oldIds.has(b._ref))) stale.push('madeHereBusinesses');
  if (home.madeHereSelected && oldIds.has(home.madeHereSelected._ref)) stale.push('madeHereSelected');
  if (stale.length) patch.unset(stale);
  await patch.commit();
  log(`Home page: ${extra.length} sections added, ${picked.length} map pins set`);
}

// Plan with AI interests: which categories each interest draws from.
const idOf = (section, type) => categories.get(`${section}|${type}`)?._id;
const allIn = (section) => [...categories.values()].filter((c) => c.section === section).map((c) => c._id);
const OUTDOOR_NOT = new Set([
  'Wellness and Rejuvenation',
  'Department Stores, Shopping Centers, and Outlets',
  'Retail Stores',
  'Hawaiiana Products',
  'Shop Local',
  'Booking and Concierge Services',
  'Travel agency',
]);
const interestCategories = {
  food: allIn('dining'),
  outdoors: [...categories.values()]
    .filter((c) => c.section === 'activities' && !OUTDOOR_NOT.has(c.title))
    .map((c) => c._id),
  makers: [...allIn('shopping'), idOf('activities', 'Hawaiiana Products'), idOf('activities', 'Shop Local')],
  slow: [
    idOf('activities', 'Wellness and Rejuvenation'),
    idOf('services', 'Wellness center'),
    idOf('services', 'Massage and bodywork'),
  ],
};
const plan = await client.getDocument('planPage');
if (plan?.interests) {
  const interests = plan.interests.map((interest) => {
    const ids = [...new Set((interestCategories[interest._key] ?? []).filter(Boolean))];
    return ids.length ? { ...interest, categories: ids.map((id) => ({ _key: id.slice(-24), ...ref(id) })) } : interest;
  });
  await client.patch('planPage').set({ interests }).commit();
  log('Plan page interests pointed at the new categories');
}

const settings = await client.getDocument('siteSettings');
if (settings) {
  const withNew = (links, base) => {
    const list = [...(links ?? [])];
    const missing = [
      { _key: 'shopping', _type: 'navLink', label: 'Shopping', href: '/shopping/' },
      { _key: 'services', _type: 'navLink', label: 'Services', href: '/services/' },
    ].filter((link) => !list.some((existingLink) => existingLink.href === link.href));
    const at = list.findIndex((link) => link.href === base);
    list.splice(at === -1 ? list.length : at + 1, 0, ...missing);
    return list;
  };
  const set = { headerLinks: withNew(settings.headerLinks, '/activities/') };
  if (settings.footerColumns?.length) {
    set.footerColumns = settings.footerColumns.map((column, i) =>
      i === 0 ? { ...column, links: withNew(column.links, '/activities/') } : column
    );
  }
  await client.patch('siteSettings').set(set).commit();
  log('Header and footer links: Shopping and Services added');
}

// 6. delete what is no longer in the sheet
if (!DELETE_OLD) {
  log('Skipping deletes (--no-delete).');
} else {
  const oldIds = [
    ...oldBusinesses.map((b) => b._id),
    ...oldCategories.map((c) => c._id),
    ...oldAreas.map((a) => a._id),
    ...oldStories.map((s) => s._id),
  ];
  const draftIds = existing.drafts.filter((id) => oldIds.includes(id.replace(/^drafts\./, '')));
  const toDelete = [...oldIds, ...draftIds];
  const stillReferenced = await raw.fetch(`*[references($ids) && !(_id in $ids)]{ _id, _type }`, { ids: toDelete });
  if (stillReferenced.length) {
    log('NOT deleting: these documents still refer to documents that would be deleted:', stillReferenced);
    process.exit(2);
  }
  // Businesses first, then the categories, towns and stories they pointed at.
  for (const group of [
    oldBusinesses.map((b) => b._id),
    oldCategories.map((c) => c._id),
    oldAreas.map((a) => a._id),
    oldStories.map((s) => s._id),
  ]) {
    for (let i = 0; i < group.length; i += 50) {
      let batch = client.transaction();
      for (const id of group.slice(i, i + 50)) {
        batch = batch.delete(id);
        if (draftIds.includes(`drafts.${id}`)) batch = batch.delete(`drafts.${id}`);
      }
      await batch.commit();
    }
  }
  log(
    `Deleted ${oldBusinesses.length} businesses, ${oldCategories.length} categories, ${oldAreas.length} towns, ${oldStories.length} placeholder owner stories`
  );
}

// 7. check
const check = await raw.fetch(`{
  "businesses": count(*[_type == "business"]),
  "listed": count(*[_type == "business" && listed != false]),
  "withPoint": count(*[_type == "business" && listed != false && defined(location.lat) && defined(location.lng)]),
  "badPoint": count(*[_type == "business" && defined(location) && (location.lat < ${BOUNDS.minLat} || location.lat > ${BOUNDS.maxLat} || location.lng < ${BOUNDS.minLng} || location.lng > ${BOUNDS.maxLng})]),
  "withPhoto": count(*[_type == "business" && defined(photo.asset)]),
  "withBooking": count(*[_type == "business" && listed != false && defined(bookingUrl)]),
  "areas": count(*[_type == "area"]),
  "ownerStories": count(*[_type == "ownerStory"]),
  "orphanBusinesses": count(*[_type == "business" && (!defined(category) || !defined(area))]),
  "bySection": *[_type == "category"]{ section, "n": count(*[_type == "business" && listed != false && references(^._id)]) }
}`);
const bySection = {};
for (const c of check.bySection) bySection[c.section] = (bySection[c.section] ?? 0) + c.n;
log('\n=== Check ===');
log({ ...check, bySection });
log('Done.');
