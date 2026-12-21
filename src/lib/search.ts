/**
 * High-performance full-detail search over listings, categories, and towns.
 * Uses the pre-compiled inverted prefix index from `src/lib/search-index.ts` and background
 * stale-while-revalidate caching so queries run in sub-millisecond time without blocking on Sanity.
 */
import { getSanityClient } from '~/lib/sanity/client';
import { SEARCH_INDEX_QUERY, SEARCH_PAGE_QUERY, type SectionKey } from '~/lib/sanity/queries';
import { toCard, type ListingCardData } from '~/lib/home';
import { fillTemplate } from '~/lib/business-page';
import {
  SECTION_LABELS,
  SYNONYM_MAP,
  compileSearchIndex,
  fold,
  prefixKey,
  tokens,
  type CompiledBusiness,
  type CompiledCategory,
  type IndexBusiness,
  type RawSearchIndex,
  type SearchIndex,
  type SearchRegion,
} from '~/lib/search-index';

export { compileSearchIndex, fold, type IndexBusiness, type SearchIndex, type SearchRegion };

export interface SearchCopy {
  seoTitle?: string;
  title?: string;
  placeholder?: string;
  buttonLabel?: string;
  clearLabel?: string;
  resultsTemplate?: string;
  placesTitle?: string;
  categoriesTitle?: string;
  businessesTitle?: string;
  placeCountTemplate?: string;
  showAllLabel?: string;
  promptTitle?: string;
  promptBody?: string;
  emptyTitle?: string;
  emptyBody?: string;
}

export interface PlaceResult {
  title: string;
  slug: string;
  region: string;
  count: number;
  href: string;
}

export interface CategoryResult {
  title: string;
  slug: string;
  section: SectionKey;
  sectionLabel: string;
  count: number;
  href: string;
}

export interface BusinessResult {
  business: IndexBusiness;
  card: ListingCardData;
}

export interface SearchResults {
  query: string;
  categories: CategoryResult[];
  places: PlaceResult[];
  businesses: BusinessResult[];
  total: number;
}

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

function requiredWords(words: string[]): string[] {
  const kept = words.filter((word) => !FILLER.has(word));
  return kept.length > 0 ? kept : words;
}

/** Stem variants for a query word: handles -ies -> -y, -es, -s. */
function wordVariants(word: string): string[] {
  const out = [word];
  if (word.length > 4 && word.endsWith('ies')) out.push(`${word.slice(0, -3)}y`);
  if (word.length > 4 && word.endsWith('es')) out.push(word.slice(0, -2));
  if (word.length > 3 && word.endsWith('s')) out.push(word.slice(0, -1));
  return out;
}

function scoreTier(fieldTokens: string[], variants: string[]): number {
  for (let i = 0; i < fieldTokens.length; i++) {
    const token = fieldTokens[i];
    for (const v of variants) {
      if (token.startsWith(v)) return i === 0 ? 2 : 1;
    }
  }
  return 0;
}

function candidatesForWord(prefixMap: Map<string, number[]>, word: string): number[] {
  const keys = new Set<string>();
  for (const v of wordVariants(word)) keys.add(prefixKey(v));
  for (const s of SYNONYM_MAP.get(word) ?? []) keys.add(prefixKey(s));

  if (keys.size === 1) {
    const [only] = keys;
    return prefixMap.get(only) ?? [];
  }
  const merged = new Set<number>();
  for (const key of keys) {
    const list = prefixMap.get(key);
    if (!list) continue;
    for (const idx of list) merged.add(idx);
  }
  return [...merged];
}

function intersectCandidates(lists: number[][]): number[] {
  if (lists.length === 0) return [];
  if (lists.length === 1) return lists[0];
  lists.sort((a, b) => a.length - b.length);
  if (lists[0].length === 0) return [];

  let current = lists[0];
  for (let i = 1; i < lists.length; i++) {
    const nextSet = new Set(lists[i]);
    current = current.filter((idx) => nextSet.has(idx));
    if (current.length === 0) return [];
  }
  return current;
}

function scoreBusinessForWord(entry: CompiledBusiness, variants: string[], multiplier = 1) {
  const nameScore = scoreTier(entry.name, variants);
  const kindCatScore = scoreTier(entry.kindCategory, variants);
  const best = Math.max(
    nameScore * 10,
    kindCatScore * 6,
    scoreTier(entry.areaRegion, variants) * 4,
    scoreTier(entry.highlights, variants) * 3,
    scoreTier(entry.factsVisit, variants) * 2,
    scoreTier(entry.details, variants)
  );
  return { score: best * multiplier, inName: nameScore > 0, inCore: nameScore > 0 || kindCatScore > 0 };
}

export function search(index: SearchIndex, query: string, now: Date, limit = 48, regionSlug?: string): SearchResults {
  const words = requiredWords(queryWords(query));
  const region = (regionSlug ?? '').trim();
  if (words.length === 0 && !region) {
    return { query, categories: [], places: [], businesses: [], total: 0 };
  }

  const wordSpecs = words.map((word) => ({
    word,
    variants: wordVariants(word),
    synonymVariants: (SYNONYM_MAP.get(word) ?? []).flatMap(wordVariants),
  }));

  // 1. Businesses via inverted prefix candidate intersection
  const scored: { business: IndexBusiness; score: number }[] = [];
  if (words.length === 0) {
    for (const entry of index.businesses) {
      if (region && entry.regionSlug !== region) continue;
      scored.push({ business: entry.business, score: 1 });
    }
  } else {
    const candidateIndices = intersectCandidates(words.map((w) => candidatesForWord(index.prefixMap, w)));
    for (const idx of candidateIndices) {
      const entry = index.businesses[idx];
      if (region && entry.regionSlug !== region) continue;

      let totalScore = 0;
      let matchedAll = true;
      let inName = 0;
      let inCore = 0;
      for (const spec of wordSpecs) {
        let match = scoreBusinessForWord(entry, spec.variants, 1);
        if (match.score === 0 && spec.synonymVariants.length > 0) {
          match = scoreBusinessForWord(entry, spec.synonymVariants, 0.75);
        }
        if (match.score === 0) {
          matchedAll = false;
          break;
        }
        totalScore += match.score;
        if (match.inName) inName += 1;
        if (match.inCore) inCore += 1;
      }
      if (!matchedAll) continue;
      if (inName === words.length) totalScore += 10;
      else if (inCore === words.length) totalScore += 5;
      scored.push({ business: entry.business, score: totalScore });
    }
  }

  scored.sort(
    (a, b) =>
      b.score - a.score || (a.business.name ?? '').localeCompare(b.business.name ?? '', 'en', { sensitivity: 'base' })
  );

  const businesses = scored
    .map(({ business }) => ({ business, card: toCard(business, now) }))
    .filter((entry): entry is BusinessResult => entry.card !== undefined);

  // 2. Categories
  const categories: CategoryResult[] = [];
  if (words.length > 0) {
    const scoredCategories: { cat: CompiledCategory; count: number; score: number }[] = [];
    for (const cat of index.categories) {
      const count = region ? (cat.regionCounts.get(region) ?? 0) : cat.count;
      if (count === 0) continue;
      let catScore = 0;
      for (const spec of wordSpecs) {
        let s = scoreTier(cat.tokens, spec.variants);
        if (s === 0 && spec.synonymVariants.length > 0) s = scoreTier(cat.tokens, spec.synonymVariants) * 0.75;
        catScore += s;
      }
      if (catScore > 0) scoredCategories.push({ cat, count, score: catScore });
    }
    scoredCategories
      .sort(
        (a, b) =>
          b.score - a.score ||
          b.count - a.count ||
          a.cat.title.localeCompare(b.cat.title, 'en', { sensitivity: 'base' })
      )
      .slice(0, 6)
      .forEach(({ cat, count }) => {
        categories.push({
          title: cat.title,
          slug: cat.slug,
          section: cat.section,
          sectionLabel: SECTION_LABELS[cat.section],
          count,
          href: `/${cat.section}?category=${encodeURIComponent(cat.slug)}`,
        });
      });
  }

  // 3. Places
  const places: PlaceResult[] = index.places
    .filter((place) => !region || place.regionSlug === region)
    .filter((place) => words.length === 0 || wordSpecs.some((spec) => scoreTier(place.tokens, spec.variants) > 0))
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }))
    .slice(0, 5)
    .map((place) => ({
      title: place.title,
      slug: place.slug,
      region: place.region,
      count: place.count,
      href: `/map?area=${encodeURIComponent(place.slug)}`,
    }));

  return { query, categories, places, businesses: businesses.slice(0, limit), total: businesses.length };
}

export function placeLine(place: PlaceResult, copy: SearchCopy): string {
  const count = copy.placeCountTemplate ? fillTemplate(copy.placeCountTemplate, { count: String(place.count) }) : '';
  return [place.region, count].filter(Boolean).join(' · ');
}

export function categoryLine(category: CategoryResult, copy: SearchCopy): string {
  const count = copy.placeCountTemplate
    ? fillTemplate(copy.placeCountTemplate, { count: String(category.count) })
    : `${category.count} places`;
  return [category.sectionLabel, count].filter(Boolean).join(' · ');
}

export function businessLine(business: IndexBusiness): string {
  return [business.kind || business.categoryTitle, business.area].filter(Boolean).join(' · ');
}

// ---------- loading with background stale-while-revalidate ----------
const TTL_MS = 300_000; // 5 minutes

function memoize<T>(load: () => Promise<T>): () => Promise<T> {
  let last: { at: number; value: T } | undefined;
  let pending: Promise<T> | undefined;

  const refresh = () => {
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

  return () => {
    if (import.meta.env.DEV) return load();
    if (last) {
      if (Date.now() - last.at >= TTL_MS) void refresh();
      return Promise.resolve(last.value);
    }
    return refresh();
  };
}

export const getSearchIndex = memoize(async () => {
  const raw = await getSanityClient().fetch<RawSearchIndex>(SEARCH_INDEX_QUERY);
  return compileSearchIndex(raw);
});

export const loadSearchCopy = memoize(async (): Promise<SearchCopy> => {
  const copy = await getSanityClient().fetch<SearchCopy | null>(SEARCH_PAGE_QUERY);
  if (!copy?.title) {
    throw new Error(
      'The "searchPage" document is missing or has no title. Create and publish it in the Studio, or run `npm run seed:pages`.'
    );
  }
  return copy;
});
