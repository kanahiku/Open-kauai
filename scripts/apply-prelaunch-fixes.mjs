/**
 * One-off pre-launch Sanity content fixes (Part B + A3 homepage copy + Kauai Luxury Transportation).
 *
 *   node scripts/apply-prelaunch-fixes.mjs
 */
import { getWriteClient } from './lib/sanity-target.mjs';

const client = getWriteClient();

const bySlug = async (slugs) => {
  const docs = await client.fetch(
    `*[_type == "business" && slug.current in $slugs]{ _id, name, "slug": slug.current, goodToKnow, offerings, mentions, knownFor, description, phone, bookingStyle, bookingUrl, website, area, address, location }`,
    { slugs }
  );
  return new Map(docs.map((d) => [d.slug, d]));
};

// --- A3: Homepage "Local first" body copy ---
await client
  .patch('homePage')
  .set({
    madeHereBody: 'Look for the leaf to find places that are locally owned, so you know who you’re supporting.',
  })
  .commit();
console.log('A3: Updated homePage.madeHereBody');

// --- B1: Move to Shopping, Walk-ins welcome, remove bookingUrl ---
const b1Map = {
  'abc-stores': 'category-shopping-store',
  'kukui-grove-center-and-kukui-grove-marketplace': 'category-shopping-shopping-center',
  'ching-young-village': 'category-shopping-shopping-center',
  'the-shops-at-kukuiula': 'category-shopping-shopping-center',
  'princeville-market': 'category-shopping-grocery-store',
  'kauai-made': 'category-shopping-gift-shop',
  'jewel-of-paradise-memories': 'category-shopping-jewelry-store',
};
const b1Docs = await bySlug(Object.keys(b1Map));
for (const [slug, catId] of Object.entries(b1Map)) {
  const doc = b1Docs.get(slug);
  if (!doc) {
    console.warn(`B1: Missing ${slug}`);
    continue;
  }
  await client
    .patch(doc._id)
    .set({
      category: { _type: 'reference', _ref: catId },
      bookingStyle: 'walkIn',
    })
    .unset(['bookingUrl'])
    .commit();
}
console.log(`B1: Moved ${b1Docs.size} businesses to Shopping`);

// --- B2: Move Vegetate to Dining ---
await client.patch('category-shopping-vegetarian-restaurant').set({ section: 'dining' }).commit();
console.log('B2: Moved category-shopping-vegetarian-restaurant (Vegetate) to Dining');

// --- B3: Remove internal note text from Good to know ---
const b3Removals = {
  'na-pali-pirates': 'Its website now goes to Na Pali Experience, so they may be the same company',
  'finance-factors': 'This listing is for one loan officer at Finance Factors',
  'poipu-bay-clubhouse': 'Clubhouse food is now 19th Hole by Kauai Poke Co',
  'hawaii-foodbank-kauai': 'Not a stop for visitors',
  'kumus-cupboard': 'Not a stop for visitors',
};
const b3Docs = await bySlug(Object.keys(b3Removals));
for (const [slug, needle] of Object.entries(b3Removals)) {
  const doc = b3Docs.get(slug);
  if (!doc) continue;
  const next = (doc.goodToKnow ?? []).filter((f) => (f.title ?? '').trim().toLowerCase() !== needle.toLowerCase());
  await client.patch(doc._id).set({ goodToKnow: next }).commit();
}
console.log(`B3: Cleaned Good to know on ${b3Docs.size} businesses`);

// --- B4: Fix town or map pin ---
const b4Docs = await bySlug(['komohana-charters', 'princeville-condominiums', 'mana-massage']);
if (b4Docs.get('komohana-charters')) {
  await client
    .patch(b4Docs.get('komohana-charters')._id)
    .set({ area: { _type: 'reference', _ref: 'area-kekaha' } })
    .commit();
}
if (b4Docs.get('princeville-condominiums')) {
  await client
    .patch(b4Docs.get('princeville-condominiums')._id)
    .set({
      address: 'Princeville, HI 96722',
      location: { _type: 'geopoint', lat: 22.2233, lng: -159.4836 },
    })
    .commit();
}
if (b4Docs.get('mana-massage')) {
  await client
    .patch(b4Docs.get('mana-massage')._id)
    .set({ area: { _type: 'reference', _ref: 'area-lihue' } })
    .commit();
}
console.log('B4: Updated komohana-charters, princeville-condominiums, mana-massage');

// --- B5: Fix phone numbers ---
const b5Docs = await bySlug(['the-crooked-surf', 'moa-moa-hawaiian-fish-house']);
for (const doc of b5Docs.values()) {
  await client.patch(doc._id).set({ phone: '(808) 822-3455' }).commit();
}
console.log(`B5: Fixed phone on ${b5Docs.size} businesses`);

// --- B6: Fix How to visit -> walkIn ---
const b6Slugs = [
  'mean-dogs-kauai',
  'yes-dog',
  'cafe-turmeric',
  'aloha-craft-cafe',
  'kauai-thai-food',
  'kauai-menehune-kitchen',
  'the-shrimp-station',
];
const b6Docs = await bySlug(b6Slugs);
for (const doc of b6Docs.values()) {
  await client.patch(doc._id).set({ bookingStyle: 'walkIn' }).commit();
}
console.log(`B6: Updated How to visit on ${b6Docs.size} businesses`);

// --- B7 + Kauai Luxury Transportation ("Scam") ---
const b7Tags = {
  'kauai-luxury-transportation': ['Scam'],
  'aloha-surf-lessons': ['Christian', 'Water', 'Learn', 'Students'],
  'adrenaline-zip-line-tours': ['Safety', 'Great time'],
  'alii-kayaks': ['Muddy trail'],
  'wailua-kayak-adventures': ['Muddy trail'],
  'aloha-gift-and-souvenirs': ['Island'],
  'aloha-lemonade': ['Island'],
  'far-fetched': ['Island'],
  'natural-pet-hawaii': ['Island'],
  'makana-kauai-properties': ['Island'],
  'river-estate': ['Island'],
  'haupu-outpost': ['Water', 'Island'],
  'aloha-with-touch-kauai': ['Trip', 'Island'],
  speedishuttle: ['Refund', 'Island'],
  'backdoor-surf-shop': ['Brand', 'Return policy'],
  'banana-patch-studio': ['Window'],
  'billabong-koloa': ['Hug', 'Happy'],
  'captain-js-kauai-offshore-adventures': ['Captain andrew'],
  'chase-n-rainbows-kauai': ['Kōloa', 'Kapaʻa', 'Koloa', 'Kapaa'],
  'stay-kauai': ['Kōloa', 'Koloa'],
  'ching-young-village': ['Touristy'],
  'deja-vu-surf-hawaii-lihue': ['Couple'],
  'hawaii-luxury-photos': ['Couple'],
  'emperors-emporium': ['Sale'],
  'guidealong-audio-tours-kauai': ['Yellowstone'],
  'hawaiigaga-com': ['Condo photos', 'Maps'],
  'jewel-of-paradise-memories': ['2025'],
  'kahala-sportswear': ['Manager'],
  'koloa-zipline': ['Superman position'],
  'lula-kauai': ['Shop'],
  'maliakai-boutique': ['Halloween'],
  'pineapples-boutique-kauai': ['Money'],
  'royal-coconut-coast-association': ['Eat'],
};
const norm = (s) =>
  (s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[ʻʼ'’`‘]/g, '')
    .trim()
    .toLowerCase();

const b7Docs = await bySlug(Object.keys(b7Tags));
let b7Updated = 0;
for (const [slug, tags] of Object.entries(b7Tags)) {
  const doc = b7Docs.get(slug);
  if (!doc) {
    console.warn(`B7: Missing ${slug}`);
    continue;
  }
  const drop = new Set(tags.map(norm));
  const nextOfferings = (doc.offerings ?? []).filter((o) => !drop.has(norm(o.title)));
  const nextMentions = (doc.mentions ?? []).filter((m) => !drop.has(norm(m)));
  const patch = client.patch(doc._id).set({ offerings: nextOfferings, mentions: nextMentions });
  if (slug === 'ching-young-village' && doc.knownFor) {
    const cleanedKnownFor = doc.knownFor
      .split(/\s*,\s*|\s+and\s+/i)
      .map((p) => p.trim())
      .filter((p) => p && norm(p) !== 'touristy');
    const joined =
      cleanedKnownFor.length > 1
        ? `${cleanedKnownFor.slice(0, -1).join(', ')} and ${cleanedKnownFor.at(-1)}`
        : (cleanedKnownFor[0] ?? '');
    patch.set({ knownFor: joined });
  }
  await patch.commit();
  b7Updated += 1;
}
console.log(`B7: Cleaned tags on ${b7Updated} businesses (including Kauai Luxury Transportation)`);

// --- B9: Rewrite About text ---
const b9Docs = await bySlug(['sixt', 'aloha-fun-weddings']);
if (b9Docs.get('sixt')) {
  await client
    .patch(b9Docs.get('sixt')._id)
    .set({
      description:
        'Car rentals near Līhuʻe Airport with a wide selection of sedans, SUVs, convertibles, and luxury vehicles for exploring Kauaʻi.',
    })
    .commit();
}
if (b9Docs.get('aloha-fun-weddings')) {
  await client
    .patch(b9Docs.get('aloha-fun-weddings')._id)
    .set({
      description:
        'Wedding and vow renewal packages on Kauaʻi, with personalized planning and coordination for beach and garden ceremonies across the island.',
    })
    .commit();
}
console.log('B9: Rewrote About text for sixt and aloha-fun-weddings');

// --- B8: Clean up "Known for" on all listings ---
const STAFF_OR_VIBE_RE =
  /\b(guides?|staff|instructors?|crew|captains?|drivers?|owners?|chefs?|therapists?|masseuses?|kindness|patience|great vibes|awesome vibes)\b/i;

const PLACE_REPLACEMENTS = [
  [/\bn[aā]\s+pali\s+coast\b/gi, 'Nā Pali Coast'],
  [/\bkaua[ʻʼ'’`]?i\b/gi, 'Kauaʻi'],
  [/\bwaimea\s+canyon\b/gi, 'Waimea Canyon'],
  [/\bsecret\s+falls\b/gi, 'Secret Falls'],
  [/\bwailua\s+river\b/gi, 'Wailua River'],
  [/\bhanalei\b/gi, 'Hanalei'],
  [/\bpo[ʻʼ'’`]?ip[uū]\b/gi, 'Poʻipū'],
];

const fixPlaces = (text) => {
  let out = text;
  for (const [re, replacement] of PLACE_REPLACEMENTS) out = out.replace(re, replacement);
  return out;
};

const allKnownFor = await client.fetch(
  `*[_type == "business" && defined(knownFor) && knownFor != ""]{ _id, name, "slug": slug.current, knownFor }`
);
const flaggedB8 = [];
let b8Updated = 0;

for (const doc of allKnownFor) {
  const original = doc.knownFor.trim();
  const parts = original
    .split(/\s*,\s*|\s+and\s+/i)
    .map((p) => p.trim())
    .filter(Boolean);
  const kept = parts.filter((p) => !STAFF_OR_VIBE_RE.test(p));
  const removedAny = kept.length < parts.length;

  if (removedAny && kept.length < 2) {
    flaggedB8.push({ slug: doc.slug, name: doc.name, knownFor: original, remaining: kept });
    continue;
  }

  let next = original;
  if (removedAny) {
    next = kept.length > 1 ? `${kept.slice(0, -1).join(', ')} and ${kept.at(-1)}` : kept[0];
  }
  next = fixPlaces(next);

  if (next !== original) {
    await client.patch(doc._id).set({ knownFor: next }).commit();
    b8Updated += 1;
  }
}
console.log(`B8: Updated ${b8Updated} knownFor fields; flagged ${flaggedB8.length} for manual rewrite`);
if (flaggedB8.length > 0) {
  console.log('B8 FLAGGED:', JSON.stringify(flaggedB8, null, 2));
}

// --- B10: Upgrade http:// links to https:// where supported ---
const httpDocs = await client.fetch(
  `*[_type == "business" && (website match "http://*" || bookingUrl match "http://*")]{ _id, "slug": slug.current, website, bookingUrl }`
);

async function supportsHttps(httpUrl) {
  const httpsUrl = httpUrl.replace(/^http:\/\//i, 'https://');
  try {
    const res = await fetch(httpsUrl, {
      method: 'HEAD',
      redirect: 'follow',
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok || (res.status >= 300 && res.status < 405)) return httpsUrl;
    const getRes = await fetch(httpsUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(5000),
    });
    return getRes.ok ? httpsUrl : null;
  } catch {
    return null;
  }
}

let b10Upgraded = 0;
let b10KeptHttp = 0;
const CONCURRENCY = 15;
for (let i = 0; i < httpDocs.length; i += CONCURRENCY) {
  const batch = httpDocs.slice(i, i + CONCURRENCY);
  await Promise.all(
    batch.map(async (doc) => {
      const updates = {};
      if (typeof doc.website === 'string' && doc.website.startsWith('http://')) {
        const up = await supportsHttps(doc.website);
        if (up) updates.website = up;
        else b10KeptHttp += 1;
      }
      if (typeof doc.bookingUrl === 'string' && doc.bookingUrl.startsWith('http://')) {
        const up = await supportsHttps(doc.bookingUrl);
        if (up) updates.bookingUrl = up;
        else b10KeptHttp += 1;
      }
      if (Object.keys(updates).length > 0) {
        await client.patch(doc._id).set(updates).commit();
        b10Upgraded += Object.keys(updates).length;
      }
    })
  );
}
console.log(`B10: Upgraded ${b10Upgraded} http:// links to https:// (${b10KeptHttp} did not support https)`);
