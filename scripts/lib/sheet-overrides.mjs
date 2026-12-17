import { ADDRESS_FIXES } from './address-fixes.mjs';

/**
 * Decisions from the "For the dev" tab (Dec 4) that the sheet itself does not say, or says differently.
 * Everything is keyed by the row number in the "All businesses" tab. Each row also carries the business
 * name, so if the sheet is re-sorted the importer stops instead of changing the wrong business.
 */

/** Closed for good: not imported (and deleted from Sanity on the next import). */
export const REMOVED = new Map([
  [15, 'Naupaka Restaurant'],
  [110, 'Shutters Lounge'],
]);

/** Kept in Sanity but off the site (listed: false). Closed for now, or not ready to show. */
export const HIDDEN = new Map([
  [34, 'RumFire Poipu Beach'],
  [20, 'Wailele Bar'],
  [240, 'Kalypso Island Bar & Grill'],
  [249, 'Little Fatties Tacos'],
  [168, 'Kaua‘i Gifts'],
  [363, 'I Heart Hanalei Beach Boutique'],
]);

/** Have a map pin even though the data-gaps note says "no fixed place". */
export const PIN = new Map([
  [176, 'Discount Hawaii Car Rental - Kauai'],
  [178, 'Kauai Lei Greeting'],
  [175, 'Aloha Rents Hawaii Car Rental'],
  [405, 'West Kauai Mobile Notary'],
  [174, 'Aloha Fun Weddings'],
  [181, 'SpeediShuttle'],
  [397, 'Childcare Kaua’i'],
]);

/** Listed without a map pin (no storefront, home address, online only). */
export const NO_PIN = new Map([
  [135, 'Aloha with Touch Kauai'],
  [136, 'Best of Kauai Tour'],
  [138, 'Cooking Kauai'],
  [139, 'GuideAlong Audio Tours - Kauaʻi'],
  [140, 'Hawaii Tours'],
  [145, 'Surfrider Foundation Kauai'],
  [158, 'HawaiiGaga.com'],
  [159, 'Lihue Timeshares for Sale & Rent'],
  [170, 'Kauai Vacation Activities'],
  [177, 'holoholo'],
  [179, 'Kauai Luxury Transportation'],
  [182, 'Wheelers Van Rentals of Hawaii'],
  [203, 'myCHEF Hawaii'],
  [234, 'Destination Events Hawaii'],
  [268, "Chase 'N Rainbows Kauai"],
  [392, 'Hawaii Luxury Photos'],
  [395, 'Aloha Ever After'],
  [404, 'Waena Works'],
]);

/**
 * Rows whose "Main photo" link works and should be used, even though the sheet's data-gaps note says
 * "No real photo" or "Main photo is a logo". Not listed on purpose: Sparkle Style Co. (393, an .svg) and
 * Hawai'i Foodbank Kaua'i (398, a logo): they keep the placeholder.
 */
export const USE_MAIN_PHOTO = new Map([
  [9, 'The Garden Grille'],
  [11, 'Driftwood Bar & Grill'],
  [22, 'Hale Nalu'],
  [48, 'Kauai Beach Villas'],
  [58, 'Hanalei Surfboard House'],
  [73, 'Poipu Makai'],
  [74, 'Prince Kuhio Condominium'],
  [82, 'Suite Paradise'],
  [90, "Smith's Kauai Wailua River Cruise"],
  [117, 'Anara Spa'],
  [119, 'Grand Hyatt Kauai Luau'],
  [126, 'The Spa at Ko’a Kea'],
  [137, 'Catamaran Kahanu'],
  [142, 'Limahuli Garden & Preserve'],
  [146, 'The Waipa Foundation'],
  [171, "Tropical Paradise Weddings by Smith's"],
  [172, 'Enterprise Rent-A-Car - Kauai'],
  [183, 'Aina Kauai Restaurant'],
  [187, 'Positive Coffee'],
  [210, 'Positive Coffee'],
  [211, 'Tiki Iniki'],
  [217, 'Java Kai Kōloa'],
  [219, 'Kauai Açaí Tropical Bowls & Smoothies'],
  [220, 'Living Foods'],
  [223, 'Mucho Aloha Brewhouse'],
  [253, "Rob's Good Times Grill"],
  [258, 'Tahiti Nui'],
  [261, "Uncle D's Kauai"],
  [266, 'Lawai Beach Resort'],
  [297, "Titus Kinimaka's Hawaiian School Of Surfing"],
  [311, 'MaliaKai Boutique'],
  [320, 'Kahala Sportswear'],
  [322, 'Magic Dragon Toy & Art Supply'],
  [325, 'Sand People'],
  [334, 'Kauai Chickens'],
  [339, 'Sueoka Market'],
  [341, 'Banana Patch Studio'],
  [345, 'Lula Kauai'],
  [357, 'Harbor Mall'],
  [369, 'KIKO'],
  [388, "Kumu's Cupboard"],
  [401, 'Pineapple Express Kauai Car Rentals'],
]);

/**
 * Cell values that replace what the sheet has. Keys are column headers. `Status: ''` means open.
 * `extraGoodToKnow` is appended to the "Good to know" sentences.
 */
export const FIELD_FIXES = new Map([
  [180, { name: 'Polynesian Adventure', Latitude: '21.9707448', Longitude: '-159.3571116' }],
  [396, { name: 'Blue Wave Kauai', Latitude: '21.9611313', Longitude: '-159.3929973' }],
  [
    10,
    {
      name: 'Aupaka Terrace',
      Status: 'Open',
      Hours: 'Every day 6-11 AM',
      'Hours last checked': '2026-12-04',
    },
  ],
  [
    25,
    {
      name: "Lava's on Poipu Beach",
      Status: 'Open',
      Hours: 'Every day 11 AM-5:30 PM',
      'Hours last checked': '2026-12-04',
    },
  ],
  [175, { name: 'Aloha Rents Hawaii Car Rental', Status: 'Open', 'Hours last checked': '2026-12-04' }],
  [181, { name: 'SpeediShuttle', Phone: '808-246-4777' }],
  [
    26,
    {
      name: 'Poipu Bay Clubhouse',
      Status: 'Open',
      Phone: '808-320-3162',
      extraGoodToKnow: 'Clubhouse food is now 19th Hole by Kauai Poke Co',
    },
  ],
  [151, { name: 'Starry Night Lodging', Status: 'Open' }],
]);

const same = (a, b) => String(a).replace(/\s+/g, ' ').trim() === String(b).replace(/\s+/g, ' ').trim();

/** Throws when a row number no longer holds the business the decision was made about. */
export function checkRow(row, expected) {
  const found = row['Business name'] ?? '';
  if (!same(found, expected)) {
    throw new Error(
      `Row ${row.__row} is "${found}" but the overrides expect "${expected}". Update sheet-overrides.mjs.`
    );
  }
}

/** The row with this file's cell fixes applied. Also validates the names of every decision for this row. */
export function applyFieldFixes(sheetRow) {
  for (const map of [REMOVED, HIDDEN, PIN, NO_PIN, USE_MAIN_PHOTO]) {
    if (map.has(sheetRow.__row)) checkRow(sheetRow, map.get(sheetRow.__row));
  }
  let row = sheetRow;
  const addressFix = ADDRESS_FIXES.get(sheetRow.__row);
  if (addressFix) {
    checkRow(sheetRow, addressFix.name);
    row = { ...sheetRow, ...addressFix.cells };
  }
  const fix = FIELD_FIXES.get(row.__row);
  if (!fix) return row;
  checkRow(row, fix.name);
  const { extraGoodToKnow, ...cells } = fix;
  delete cells.name;
  const next = { ...row, ...cells };
  if (extraGoodToKnow) {
    const base = (row['Good to know'] ?? '').trim();
    next['Good to know'] = `${base}${base && !/[.!?]$/.test(base) ? '.' : ''} ${extraGoodToKnow}.`.trim();
  }
  return next;
}
