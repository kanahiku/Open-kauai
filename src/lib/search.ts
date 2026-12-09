/**
 * Search over listings and towns. Matching ignores case, accents and the ʻokina, so "kapaa" finds
 * "Kapaʻa" and "poipu" finds "Poʻipū". Every word typed must match the start of a word in the
 * listing's name, kind, town, category, section or "known for" line (plurals match too). Filler
 * words such as "in", "near me" and "kauai" are ignored. Name matches rank first.
 */
import { getSanityClient } from '~/lib/sanity/client';
import { SEARCH_INDEX_QUERY, SEARCH_PAGE_QUERY } from '~/lib/sanity/queries';
import { toCard, type ListingCardData, type RawBusiness } from '~/lib/home';
import { fillTemplate } from '~/lib/business-page';

export interface SearchCopy {
  seoTitle?: string;
  title?: string;
  placeholder?: string;
  buttonLabel?: string;
  clearLabel?: string;
  resultsTemplate?: string;
  placesTitle?: string;
  businessesTitle?: string;
  placeCountTemplate?: string;
  showAllLabel?: string;
  promptTitle?: string;
  promptBody?: string;
  emptyTitle?: string;
  emptyBody?: string;
}

interface IndexBusiness extends RawBusiness {
  categoryTitle?: string | null;
  section?: string | null;
  regionSlug?: string | null;
}

interface IndexPlace {
  slug?: string | null;
  title?: string | null;
  region?: string | null;
  regionSlug?: string | null;
  count?: number | null;
}

export interface SearchRegion {
  slug: string;
  title: string;
}

export interface SearchIndex {
  businesses: IndexBusiness[];
  places: IndexPlace[];
  regions?: { slug?: string | null; title?: string | null }[];
}

export interface PlaceResult {
  title: string;
  slug: string;
  region: string;
  count: number;
  href: string;
}

export interface BusinessResult {
  business: IndexBusiness;
  card: ListingCardData;
}

export interface SearchResults {
  query: string;
  places: PlaceResult[];
  businesses: BusinessResult[];
  total: number;
}

/** Lower case, no accents, no ʻokina or apostrophes. */
export function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[ʻʼ'’`‘]/g, '')
    .toLowerCase();
}

const tokens = (value: string) =>
  fold(value)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** Filler a visitor types in a sentence ("kayak in Hanalei", "breakfast near me"). It never has to match. */
const FILLER = new Set([
  'a',
  'an',
  'and',
  'at',
  'around',
  'best',
  'by',
  'for',
  'good',
  'in',
  'near',
  'nearby',
  'me',
  'my',
  'of',
  'on',
  'the',
  'to',
  'with',
  'kauai',
  'hawaii',
]);

export function queryWords(query: string): string[] {
  return tokens(query.slice(0, 80)).slice(0, 6);
}

/** The words a listing has to match. Filler is dropped, unless nothing else is left. */
function requiredWords(words: string[]): string[] {
  const kept = words.filter((word) => !FILLER.has(word));
  return kept.length > 0 ? kept : words;
}

/** A word matches the start of a field word. "kayaks" and "beaches" also find "kayak" and "beach". */
function startsLike(token: string, word: string): boolean {
  if (token.startsWith(word)) return true;
  if (word.length > 3 && word.endsWith('s') && token.startsWith(word.slice(0, -1))) return true;
  return word.length > 4 && word.endsWith('es') && token.startsWith(word.slice(0, -2));
}

/** Score one word against a field: 2 when it starts the field, 1 when it starts a later word. */
function scoreWord(fieldTokens: string[], word: string): number {
  const index = fieldTokens.findIndex((token) => startsLike(token, word));
  if (index === -1) return 0;
  return index === 0 ? 2 : 1;
}

export function search(index: SearchIndex, query: string, now: Date, limit = 48, regionSlug?: string): SearchResults {
  const words = requiredWords(queryWords(query));
  const region = (regionSlug ?? '').trim();
  if (words.length === 0 && !region) return { query, places: [], businesses: [], total: 0 };

  const scored: { business: IndexBusiness; score: number }[] = [];
  for (const business of index.businesses) {
    if (!business.name) continue;
    if (region && business.regionSlug !== region) continue;
    if (words.length === 0) {
      scored.push({ business, score: 1 });
      continue;
    }
    const fields = {
      name: tokens(business.name),
      kind: tokens(business.kind ?? ''),
      area: tokens(business.area ?? ''),
      // The section name counts too, so "dining" or "shopping" finds the whole section.
      category: tokens(`${business.categoryTitle ?? ''} ${business.section ?? ''}`),
      knownFor: tokens(business.knownFor ?? ''),
    };
    // A word may match in a different field from the others ("kayak hanalei").
    let score = 0;
    let matchedAll = true;
    let inName = 0;
    for (const word of words) {
      const nameScore = scoreWord(fields.name, word);
      const best = Math.max(
        nameScore * 6,
        scoreWord(fields.kind, word) * 3,
        scoreWord(fields.area, word) * 2,
        scoreWord(fields.category, word) * 2,
        scoreWord(fields.knownFor, word)
      );
      if (best === 0) {
        matchedAll = false;
        break;
      }
      score += best;
      if (nameScore) inName += 1;
    }
    if (!matchedAll) continue;
    if (inName === words.length) score += 10;
    scored.push({ business, score });
  }
  scored.sort(
    (a, b) =>
      b.score - a.score || (a.business.name ?? '').localeCompare(b.business.name ?? '', 'en', { sensitivity: 'base' })
  );

  const businesses = scored
    .map(({ business }) => ({ business, card: toCard(business, now) }))
    .filter((entry): entry is BusinessResult => entry.card !== undefined);

  const places: PlaceResult[] = index.places
    .filter((place): place is IndexPlace & { title: string; slug: string } => Boolean(place.title && place.slug))
    .filter((place) => !region || place.regionSlug === region)
    .filter(
      (place) =>
        (place.count ?? 0) > 0 && (words.length === 0 || words.some((word) => scoreWord(tokens(place.title), word) > 0))
    )
    .sort((a, b) => (b.count ?? 0) - (a.count ?? 0) || a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }))
    .slice(0, 5)
    .map((place) => ({
      title: place.title,
      slug: place.slug,
      region: place.region ?? '',
      count: place.count ?? 0,
      href: `/map/?area=${encodeURIComponent(place.slug)}`,
    }));

  return { query, places, businesses: businesses.slice(0, limit), total: businesses.length };
}

/** "North Shore · 42 places" from the copy, or just the region when there is no template. */
export function placeLine(place: PlaceResult, copy: SearchCopy): string {
  const count = copy.placeCountTemplate ? fillTemplate(copy.placeCountTemplate, { count: String(place.count) }) : '';
  return [place.region, count].filter(Boolean).join(' · ');
}

/** "Kayak · Hanalei" style line for a result row. */
export function businessLine(business: IndexBusiness): string {
  return [business.kind || business.categoryTitle, business.area].filter(Boolean).join(' · ');
}

// ---------- loading ----------
const TTL_MS = 60_000;

/**
 * Loads once per server instance and reuses the result for `TTL_MS`. Requests that arrive while a
 * load is running share it. If a refresh fails, the last good result is served, so a slow or failed
 * Sanity call never turns into a failed search. Not cached in dev.
 */
function memoize<T>(load: () => Promise<T>): () => Promise<T> {
  let last: { at: number; value: T } | undefined;
  let pending: Promise<T> | undefined;
  return () => {
    if (import.meta.env.DEV) return load();
    if (last && Date.now() - last.at < TTL_MS) return Promise.resolve(last.value);
    pending ??= load()
      .then((value) => {
        last = { at: Date.now(), value };
        return value;
      })
      .catch((error) => {
        if (last) return last.value;
        throw error;
      })
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };
}

/** The index is small (hundreds of listings), so it is kept in memory per server instance. */
export const getSearchIndex = memoize(() => getSanityClient().fetch<SearchIndex>(SEARCH_INDEX_QUERY));

export const loadSearchCopy = memoize(async (): Promise<SearchCopy> => {
  const copy = await getSanityClient().fetch<SearchCopy | null>(SEARCH_PAGE_QUERY);
  if (!copy?.title) {
    throw new Error(
      'The "searchPage" document is missing or has no title. Create and publish it in the Studio, or run `npm run seed:pages`.'
    );
  }
  return copy;
});
