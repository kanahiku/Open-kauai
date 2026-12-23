/**
 * Reads the "OpenKauai Business Master Sheet" and turns each row into the fields of a Sanity
 * `business` document. Pure functions only: nothing here talks to Sanity or the network.
 *
 * The sheet is the source of truth. Nothing is invented: a value that is empty or cannot be read
 * with confidence is left out (and listed in the report), never guessed.
 */
import ExcelJS from 'exceljs';
import { HIDDEN, NO_PIN, PIN, USE_MAIN_PHOTO, applyFieldFixes } from './sheet-overrides.mjs';

export const SHEET_NAME = 'All businesses';
export const SECTIONS = ['dining', 'stay', 'activities', 'shopping', 'services'];

/** Rows the sheet itself marks as not for the public directory. They are imported unlisted. */
// Rows whose Fit note matches one of these are kept off the site. Empty: every row is listed (decided 2026-12-04).
const HIDE_NOTES = [];

/** Hours the sheet date for rows from the HVCB tab that have hours but no check date. */
export const HVCB_HOURS_DATE = '2026-12-02';

// ---------- small text helpers ----------
export const clean = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

export const fold = (text) =>
  String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[ʻ'’`‘]/g, '')
    .toLowerCase()
    .trim();

export const slugify = (text) =>
  fold(text)
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export function toUrl(text) {
  const value = clean(text);
  if (!value) return undefined;
  const withProtocol = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(withProtocol);
    return url.hostname.includes('.') && /^https?:$/.test(url.protocol) ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

// ---------- reading the workbook ----------
function cellText(value) {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('text' in value && value.text != null) return cellText(value.text);
    if ('result' in value && value.result != null) return cellText(value.result);
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text ?? '').join('');
    if ('hyperlink' in value) return cellText(value.hyperlink);
    return '';
  }
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(value);
  return String(value).trim();
}

/** Rows of the sheet as plain objects keyed by the header text. Empty rows are skipped. */
export async function readSheet(file, sheetName = SHEET_NAME) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(file);
  const sheet = sheetName ? workbook.getWorksheet(sheetName) : workbook.worksheets[0];
  if (!sheet) throw new Error(`The sheet "${sheetName}" was not found in ${file}.`);

  const headers = sheet
    .getRow(1)
    .values.slice(1)
    .map((header) => cellText(header));
  const rows = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const record = { __row: rowNumber };
    row.values.slice(1).forEach((value, index) => {
      if (headers[index]) record[headers[index]] = cellText(value);
    });
    if (headers.some((header) => record[header])) rows.push(record);
  });
  return { headers, rows };
}

// ---------- hours ----------
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY = '(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)';
const DAY_SPEC = new RegExp(`^(Every day|${DAY}(?:-${DAY})?(?:, ${DAY}(?:-${DAY})?)*) (.+)$`);
const TIME_RANGE = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?\s*[-–]\s*(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i;
const dayIndex = (word) => DAYS.indexOf(word.slice(0, 3).toLowerCase());

function expandDays(spec) {
  if (/^every day$/i.test(spec)) return [...DAYS];
  const days = new Set();
  for (const part of spec.split(', ')) {
    const [from, to] = part.split('-');
    const start = dayIndex(from);
    if (!to) {
      days.add(DAYS[start]);
      continue;
    }
    for (let i = start; ; i = (i + 1) % 7) {
      days.add(DAYS[i]);
      if (i === dayIndex(to)) break;
    }
  }
  return DAYS.filter((day) => days.has(day));
}

const to24 = (hour, minute, meridiem) => (hour % 12) * 60 + minute + (meridiem === 'PM' ? 12 * 60 : 0);
const fmt = (minutes) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** "11 AM-9 PM" -> [660, 1260]. Null when it cannot be read with confidence. */
function parseRange(text) {
  const match = text.trim().match(TIME_RANGE);
  if (!match) return null;
  const [, h1, m1, mer1, h2, m2, mer2] = match;
  const startHour = Number(h1);
  const endHour = Number(h2);
  if (startHour < 1 || startHour > 12 || endHour < 1 || endHour > 12) return null;
  const endMer = mer2.toUpperCase();
  let end = to24(endHour, Number(m2 ?? 0), endMer);
  let start;
  if (mer1) {
    start = to24(startHour, Number(m1 ?? 0), mer1.toUpperCase());
  } else {
    // "12-9 PM": the opening time takes the closing meridiem, or the other one when that is not earlier.
    start = to24(startHour, Number(m1 ?? 0), endMer);
    if (start >= end) start = to24(startHour, Number(m1 ?? 0), endMer === 'PM' ? 'AM' : 'PM');
  }
  if (end === 0 && start > 0) end = 24 * 60 - 1; // closes at midnight
  if (!(start < end) || end > 24 * 60 - 1) return null;
  return [start, end];
}

/**
 * The sheet writes hours in one fixed format: "Mon-Tue 11 AM-9 PM; Wed 12-9 PM; Sun Closed" or
 * "Every day 7-11 AM, 12-9 PM" or "Open 24 hours". Anything else (free text, overnight windows)
 * returns null: the original text is then kept as the hours note and no hours are invented.
 */
export function parseSheetHours(raw) {
  const text = clean(raw);
  if (!text) return null;
  const windows = [];
  const whole = text.replace(/^(?:reservations )?open /i, '');
  if (/^24 hours(?:\s+every day)?$/i.test(whole)) return [{ days: [...DAYS], opens: '00:00', closes: '23:59' }];

  for (const segment of text.split(';').map((part) => part.trim())) {
    const match = segment.match(DAY_SPEC);
    if (!match) return null;
    const days = expandDays(match[1]);
    const rest = match[2].trim();
    if (/^closed$/i.test(rest)) continue;
    if (/^open 24 hours$/i.test(rest)) {
      windows.push({ days, opens: '00:00', closes: '23:59' });
      continue;
    }
    for (const range of rest.split(/,\s*/)) {
      const parsed = parseRange(range);
      if (!parsed) return null;
      windows.push({ days, opens: fmt(parsed[0]), closes: fmt(parsed[1]) });
    }
  }
  if (windows.length === 0) return null;

  // One entry per identical window, listing every day it applies to.
  const grouped = new Map();
  for (const { days, opens, closes } of windows) {
    const key = `${opens}|${closes}`;
    grouped.set(key, [...new Set([...(grouped.get(key) ?? []), ...days])]);
  }
  return [...grouped.entries()].map(([key, days]) => {
    const [opens, closes] = key.split('|');
    return { days: DAYS.filter((day) => days.includes(day)), opens, closes };
  });
}

// ---------- sentences, tags ----------
/** Sentences without their final full stop. Fragments that start with punctuation are dropped. */
export function sentences(text) {
  return clean(text)
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.replace(/[.\s]+$/, '').trim())
    .filter((part) => part.length > 2 && /^[\p{L}\p{N}"'‘“(]/u.test(part));
}

/**
 * "Dine-in and take-out. Cocktails, beer and wine." -> ["Dine-in", "Take-out", "Cocktails", "Beer", "Wine"]
 * The sheet writes offerings as prose lists. Each item becomes one short pill.
 */
export function parseOfferings(text, max = 14) {
  const items = [];
  for (const sentence of clean(text).split(/(?<=[.!?])\s+/)) {
    for (const piece of sentence.replace(/[.!?\s]+$/, '').split(/,\s*|\s+and\s+/)) {
      const item = clean(piece)
        .replace(/^(and|a|an)\s+/i, '')
        .replace(/[.\s]+$/, '');
      if (item.length > 1 && item.length <= 60 && /^[\p{L}\p{N}]/u.test(item)) {
        items.push(item.charAt(0).toUpperCase() + item.slice(1));
      }
    }
  }
  return [...new Set(items)].slice(0, max);
}

/** "People often mention a, b, c and d." or "a, b, c and d." -> ["A", "B", "C", "D"] */
export function parseMentions(text) {
  const match = clean(text).match(/^(?:people often mention\s+)?(.+?)\.?$/i);
  if (!match) return [];
  const parts = match[1].split(/,\s*/);
  const last = parts.pop();
  const at = last.lastIndexOf(' and ');
  if (at > -1) parts.push(last.slice(0, at), last.slice(at + 5));
  else parts.push(last);
  const tags = parts.map((part) => clean(part)).filter(Boolean);
  return [...new Set(tags.map((tag) => tag.charAt(0).toUpperCase() + tag.slice(1)))].slice(0, 10);
}

/** Good-to-know sentences that the quick-fact chips already say. */
const COVERED_BY_CHIPS = new Set([
  'good for kids',
  'dogs are welcome',
  'takes reservations',
  'book ahead',
  'walk-ins welcome',
  'reservations recommended',
]);
export const isCoveredByChips = (sentence) =>
  COVERED_BY_CHIPS.has(sentence.toLowerCase()) || /^wheelchair[- ]accessible\b/i.test(sentence);

const PROPER_START =
  /^(Hanalei|Kauai|Kauaʻi|Kaua‘i|Nāpali|Hawaiʻi|Hawaii|Hawaiian|Japanese|French|Polynesian|Waimea|Poipu|Kapaa)/;
/** "Coffee roasted on Kauaʻi." -> "coffee roasted on Kauaʻi" (the page adds the full stop back). */
export function knownForText(text) {
  let value = clean(text).replace(/[.]+$/, '');
  if (value && !PROPER_START.test(value)) value = value.charAt(0).toLowerCase() + value.slice(1);
  return value.slice(0, 90);
}

// ---------- columns ----------
const QUICK_FACT_COLUMNS = [
  ['Good for kids', 'goodForKids'],
  ['Rainy day', 'rainyDay'],
  ['Wheelchair accessible', 'wheelchairAccessible'],
  ['Dog friendly', 'dogFriendly'],
  ['Open weekends', 'openWeekends'],
  ['Open evenings', 'openEvenings'],
];
const BOOKING_STYLES = {
  'walk-ins welcome': 'walkIn',
  'reservations recommended': 'reservations',
  'book ahead': 'bookAhead',
};

const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const yes = (value) => clean(value).toLowerCase() === 'yes';

/** True when the data-gaps text says there is no place to point a map pin at. */
const keepsOffMap = (gaps) => /keep off the map|no fixed place/i.test(gaps);
const photoNotUsable = (gaps) => /main photo is a logo|no real photo/i.test(gaps);

/**
 * One sheet row -> the facts for one business. `notes` lists anything the person reviewing the
 * dry run should know about this row.
 */
export function mapRow(sheetRow, { applyOverrides = true } = {}) {
  const row = applyOverrides ? applyFieldFixes(sheetRow) : sheetRow;
  const notes = [];
  const name = clean(row['Business name']);
  const section = clean(row['Category']).toLowerCase();
  const type = clean(row['Type']);
  const gaps = clean(row['Data gaps']);
  const fitNote = clean(row['Fit note']);
  const tab = clean(row['From tab']);
  const sourceId = clean(row['Source ID (HVCB or OpenKauai.org)']).replace(/\.0+$/, '');
  const hiddenBy =
    HIDE_NOTES.find((note) => fitNote.includes(note)) ??
    (applyOverrides && HIDDEN.has(row.__row) ? 'not shown for now' : undefined);

  // ----- coordinates
  const lat = Number.parseFloat(row['Latitude']);
  const lng = Number.parseFloat(row['Longitude']);
  let location;
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    if (applyOverrides && NO_PIN.has(row.__row)) notes.push('No map pin (decided: no storefront or a home address)');
    else if (keepsOffMap(gaps) && !(applyOverrides && PIN.has(row.__row)))
      notes.push('Has coordinates but the sheet says there is no fixed place: kept off the map');
    else location = { lat, lng };
  }

  const bookAhead = clean(row['Walk-in or book ahead']).toLowerCase() === 'book ahead';

  // ----- hours
  const hoursRaw = (row['Hours'] ?? '').replace(/\r/g, '').trim();
  const windows = parseSheetHours(hoursRaw);
  const lastChecked = isDate(row['Hours last checked']) ? row['Hours last checked'] : undefined;
  let hoursKind;
  let openingHours;
  if (section === 'stay') {
    hoursKind = 'none'; // front-desk and check-in times say nothing about "open now"
  } else if (windows) {
    openingHours = windows.map((window, index) => ({ _key: `h${index}`, _type: 'openingHours', ...window }));
  } else if (/appointment|by booking/i.test(hoursRaw) || (!hoursRaw && section === 'activities' && bookAhead)) {
    // Tours and lessons with no weekly hours run by booking.
    hoursKind = 'byBooking';
  }
  let hoursConfirmedAt = lastChecked;
  if (!hoursConfirmedAt && openingHours && tab === 'Businesses') hoursConfirmedAt = HVCB_HOURS_DATE;
  if (hoursRaw && !windows && section !== 'stay' && !hoursKind)
    notes.push('Hours kept as text (could not be read as weekly hours)');

  // ----- status
  const status = clean(row['Status']);
  const closed = status === 'Closed for now' || status === 'Reopening soon';
  const reopening = isDate(row['Reopening date']) ? row['Reopening date'] : undefined;

  // ----- text blocks
  const offerings = parseOfferings(row['What they offer']).map((title, i) => ({
    _key: `o${i}`,
    _type: 'offering',
    title,
  }));
  const goodToKnow = sentences(row['Good to know'])
    .filter((sentence) => !isCoveredByChips(sentence))
    .slice(0, 8)
    .map((title, i) => ({ _key: `g${i}`, _type: 'fact', title }));
  const quickFacts = QUICK_FACT_COLUMNS.filter(([column]) => yes(row[column])).map(([, key]) => key);
  const bookingStyle = BOOKING_STYLES[clean(row['Walk-in or book ahead']).toLowerCase()];
  const ownerIdentity = clean(row['Owner identity (Google)']).split(';').map(clean).filter(Boolean);

  const ownershipText = clean(row['Locally owned']);
  const ownership = ownershipText === 'Locally owned' ? 'local' : undefined;
  if (ownershipText === 'Likely (check)') notes.push('Ownership "Likely (check)": no ownership tag shown');

  const doc = {
    name,
    kind: type.slice(0, 60),
    knownFor: knownForText(row['Known for']),
    description: clean(row['About']) ? (row['About'] ?? '').trim() : '',
    mentions: parseMentions(row['What people mention']),
    offerings,
    goodToKnow,
    quickFacts,
    bookingStyle,
    ownerIdentity,
    ownership,
    bookingUrl: toUrl(row['Booking link']),
    hoursKind,
    openingHours,
    hoursNote: hoursRaw,
    hoursConfirmedAt,
    temporarilyClosed: closed,
    reopeningDate: closed ? reopening : undefined,
    address: clean(row['Address']),
    phone: clean(row['Phone']),
    website: toUrl(row['Website']),
    listed: !hiddenBy,
    claimed: false,
    featured: false,
    fit: clean(row['Fit']) || undefined,
    fitNote: fitNote || undefined,
    dataGaps: gaps || undefined,
    hvcbMember: row['HVCB member'] ? yes(row['HVCB member']) : undefined,
    basedOffIsland: row['Based off Kauaʻi'] ? yes(row['Based off Kauaʻi']) : undefined,
    ownershipSource: clean(row['Ownership source']) || undefined,
    sourceDescription: clean(row['Source description (HVCB or OpenKauai.org)']) || undefined,
    sourceId,
    sourceUrl: toUrl(row['Source link or sources']),
  };
  if (row['Website'] && !doc.website) notes.push(`Website not usable: ${row['Website']}`);
  if (row['Booking link'] && !doc.bookingUrl) notes.push(`Booking link not usable: ${row['Booking link']}`);

  // ----- photos
  const mainUrl = toUrl(row['Main photo']);
  const extraUrl = toUrl(row['Extra photos']);
  const forceMain = applyOverrides && USE_MAIN_PHOTO.has(row.__row);
  let photoUrls = [];
  if (mainUrl && (!photoNotUsable(gaps) || forceMain)) photoUrls = [mainUrl];
  else if (extraUrl) photoUrls = [];
  if (extraUrl) photoUrls.push(extraUrl);
  const mainFlagged = Boolean(mainUrl && photoNotUsable(gaps) && !forceMain);

  return {
    row: row.__row,
    name,
    section,
    type,
    tab,
    town: clean(row['Town']),
    region: clean(row['Region']),
    sourceId,
    location,
    hasAddress: Boolean(doc.address),
    hiddenBy,
    keepsOffMap:
      (applyOverrides && NO_PIN.has(row.__row)) || (keepsOffMap(gaps) && !(applyOverrides && PIN.has(row.__row))),
    mainFlagged,
    photoUrls,
    notes,
    doc,
  };
}

/** Fields with no value are not written. */
export function compact(object) {
  return Object.fromEntries(
    Object.entries(object).filter(
      ([, value]) =>
        value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0)
    )
  );
}
