/**
 * Search index compilation, text folding, tokenization, and curated synonym map.
 * Compiled ONCE per cache refresh so query-time search performs zero NFD/regex work on listings.
 */
import { SECTION_KEYS, type SectionKey } from '~/lib/sanity/queries';
import type { RawBusiness } from '~/lib/home';
import type { BookingStyleKey, QuickFactKey } from '~/lib/business-page';

interface RawSearchBusiness extends RawBusiness {
  description?: string | null;
  mentions?: (string | null)[] | null;
  offerings?: ({ title?: string | null; note?: string | null } | null)[] | null;
  goodToKnow?: ({ title?: string | null; note?: string | null } | null)[] | null;
  quickFacts?: (string | null)[] | null;
  bookingStyle?: string | null;
  ownerIdentity?: (string | null)[] | null;
  areaId?: string | null;
  categorySlug?: string | null;
  categoryTitle?: string | null;
  section?: string | null;
}

export interface RawSearchIndex {
  businesses: RawSearchBusiness[];
  categories?: { slug?: string | null; title?: string | null; section?: string | null }[];
  places: { _id?: string | null; slug?: string | null; title?: string | null }[];
  regions?: { slug?: string | null; title?: string | null; areaIds?: (string | null)[] | null }[];
  labels?: {
    quickFactLabels?: Partial<Record<QuickFactKey, string | null>> | null;
    bookingStyleLabels?: Partial<Record<BookingStyleKey, string | null>> | null;
  } | null;
}

export interface IndexBusiness extends RawBusiness {
  categorySlug?: string | null;
  categoryTitle?: string | null;
  section?: string | null;
  regionSlug?: string | null;
}

export interface CompiledBusiness {
  business: IndexBusiness;
  regionSlug: string;
  name: string[];
  kindCategory: string[];
  areaRegion: string[];
  highlights: string[]; // knownFor + mentions + offerings
  factsVisit: string[]; // quickFacts + bookingStyle/hoursKind + ownerIdentity + ownership
  details: string[]; // goodToKnow + description
}

export interface CompiledPlace {
  slug: string;
  title: string;
  region: string;
  regionSlug: string;
  count: number;
  tokens: string[];
}

export interface CompiledCategory {
  slug: string;
  title: string;
  section: SectionKey;
  count: number;
  regionCounts: Map<string, number>;
  tokens: string[];
}

export interface SearchRegion {
  slug: string;
  title: string;
}

export interface SearchIndex {
  businesses: CompiledBusiness[];
  /** 2-char (or 1-char for single-char tokens) prefix -> sorted unique business indices. */
  prefixMap: Map<string, number[]>;
  categories: CompiledCategory[];
  places: CompiledPlace[];
  regions: SearchRegion[];
}

export const SECTION_LABELS: Record<SectionKey, string> = {
  activities: 'Activities',
  dining: 'Dining',
  stay: 'Stay',
  shopping: 'Shopping',
  services: 'Services',
};

const DEFAULT_QUICK_FACT_LABELS: Record<QuickFactKey, string> = {
  goodForKids: 'good for kids family friendly children',
  rainyDay: 'good on a rainy day indoor',
  wheelchairAccessible: 'wheelchair accessible accessibility',
  dogFriendly: 'dog friendly pet friendly pets dogs',
  openWeekends: 'open weekends saturday sunday',
  openEvenings: 'open evenings night dinner late',
};

const DEFAULT_BOOKING_STYLE_LABELS: Record<BookingStyleKey, string> = {
  walkIn: 'walk-ins welcome walk in drop in no appointment',
  reservations: 'reservations recommended reserve table',
  bookAhead: 'book ahead appointment advance booking',
};

/** Curated synonym groups for common visitor intent. Exact matches still outscore synonyms. */
const SYNONYM_GROUPS: string[][] = [
  ['florist', 'flower', 'flowers', 'floral', 'bouquet', 'lei'],
  ['dog', 'dogs', 'pet', 'pets'],
  ['kid', 'kids', 'child', 'children', 'family'],
  ['wheelchair', 'accessible', 'accessibility'],
  ['appointment', 'booking', 'book'],
  ['bar', 'cocktails', 'drinks', 'bartender'],
  ['wedding', 'bridal', 'elopement', 'elopements'],
  ['cake', 'cakes', 'bakery', 'bakeries'],
  ['photo', 'photographer', 'photography', 'photos'],
  ['video', 'videographer', 'videography'],
  ['rainy', 'indoor', 'indoors'],
];

export const SYNONYM_MAP = new Map<string, string[]>();
for (const group of SYNONYM_GROUPS) {
  for (const word of group) {
    const others = group.filter((other) => other !== word);
    SYNONYM_MAP.set(word, [...new Set([...(SYNONYM_MAP.get(word) ?? []), ...others])]);
  }
}

/** Lower case, no accents, no ʻokina or apostrophes. */
export function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[ʻʼ'’`‘]/g, '')
    .toLowerCase();
}

export const tokens = (value: string): string[] =>
  fold(value)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const uniqueTokens = (parts: (string | null | undefined)[]): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    for (const token of tokens(part)) {
      if (!seen.has(token)) {
        seen.add(token);
        out.push(token);
      }
    }
  }
  return out;
};

export const prefixKey = (token: string) => (token.length >= 2 ? token.slice(0, 2) : token);

export function compileSearchIndex(raw: RawSearchIndex): SearchIndex {
  const regions: SearchRegion[] = [];
  const areaToRegion = new Map<string, SearchRegion>();
  for (const r of raw.regions ?? []) {
    if (!r.slug || !r.title) continue;
    const region: SearchRegion = { slug: r.slug, title: r.title };
    regions.push(region);
    for (const areaId of r.areaIds ?? []) {
      if (areaId) areaToRegion.set(areaId, region);
    }
  }

  const quickFactLabels = raw.labels?.quickFactLabels ?? {};
  const bookingStyleLabels = raw.labels?.bookingStyleLabels ?? {};
  const compiledBusinesses: CompiledBusiness[] = [];
  const prefixSets = new Map<string, Set<number>>();
  const areaCounts = new Map<string, number>();
  const categoryTotalCounts = new Map<string, number>();
  const categoryRegionCounts = new Map<string, Map<string, number>>();

  const addPrefix = (token: string, docIndex: number) => {
    const key = prefixKey(token);
    let set = prefixSets.get(key);
    if (!set) {
      set = new Set();
      prefixSets.set(key, set);
    }
    set.add(docIndex);
  };

  for (const b of raw.businesses ?? []) {
    if (!b.name || !b.slug) continue;
    const region = b.areaId ? areaToRegion.get(b.areaId) : undefined;
    const regionSlug = region?.slug ?? '';
    const regionTitle = region?.title ?? '';

    if (b.areaId) areaCounts.set(b.areaId, (areaCounts.get(b.areaId) ?? 0) + 1);
    if (b.categorySlug && b.section) {
      const catKey = `${b.section}|${b.categorySlug}`;
      categoryTotalCounts.set(catKey, (categoryTotalCounts.get(catKey) ?? 0) + 1);
      if (regionSlug) {
        let byRegion = categoryRegionCounts.get(catKey);
        if (!byRegion) {
          byRegion = new Map();
          categoryRegionCounts.set(catKey, byRegion);
        }
        byRegion.set(regionSlug, (byRegion.get(regionSlug) ?? 0) + 1);
      }
    }

    const nameTokens = tokens(b.name);
    const kindCategoryTokens = uniqueTokens([b.kind, b.categoryTitle, b.section]);
    const areaRegionTokens = uniqueTokens([b.area, regionTitle]);
    const highlightTokens = uniqueTokens([
      b.knownFor,
      ...(b.mentions ?? []),
      ...(b.offerings ?? []).flatMap((o) => [o?.title, o?.note]),
    ]);

    const factParts: (string | null | undefined)[] = [];
    for (const key of b.quickFacts ?? []) {
      if (!key) continue;
      factParts.push(quickFactLabels[key as QuickFactKey], DEFAULT_QUICK_FACT_LABELS[key as QuickFactKey]);
    }
    if (b.bookingStyle) {
      factParts.push(
        bookingStyleLabels[b.bookingStyle as BookingStyleKey],
        DEFAULT_BOOKING_STYLE_LABELS[b.bookingStyle as BookingStyleKey]
      );
    }
    if (b.hoursKind === 'byBooking') factParts.push('by booking by appointment');
    if (b.ownership === 'local') factParts.push('locally owned local business');
    if (b.ownership === 'franchise') factParts.push('local franchise');
    if (b.ownerIdentity?.length) factParts.push(...b.ownerIdentity);
    const factsVisitTokens = uniqueTokens(factParts);

    const detailTokens = uniqueTokens([b.description, ...(b.goodToKnow ?? []).flatMap((g) => [g?.title, g?.note])]);

    const docIndex = compiledBusinesses.length;
    for (const tier of [
      nameTokens,
      kindCategoryTokens,
      areaRegionTokens,
      highlightTokens,
      factsVisitTokens,
      detailTokens,
    ]) {
      for (const token of tier) addPrefix(token, docIndex);
    }

    compiledBusinesses.push({
      business: {
        _id: b._id,
        name: b.name,
        slug: b.slug,
        kind: b.kind,
        ownership: b.ownership,
        priceLevel: b.priceLevel,
        knownFor: b.knownFor,
        photo: b.photo,
        openingHours: b.openingHours,
        hoursConfirmedAt: b.hoursConfirmedAt,
        hoursKind: b.hoursKind,
        temporarilyClosed: b.temporarilyClosed,
        reopeningDate: b.reopeningDate,
        area: b.area,
        categorySlug: b.categorySlug,
        categoryTitle: b.categoryTitle,
        section: b.section,
        regionSlug,
      },
      regionSlug,
      name: nameTokens,
      kindCategory: kindCategoryTokens,
      areaRegion: areaRegionTokens,
      highlights: highlightTokens,
      factsVisit: factsVisitTokens,
      details: detailTokens,
    });
  }

  const prefixMap = new Map<string, number[]>();
  for (const [key, set] of prefixSets)
    prefixMap.set(
      key,
      [...set].sort((a, b) => a - b)
    );

  const places: CompiledPlace[] = [];
  for (const p of raw.places ?? []) {
    if (!p._id || !p.slug || !p.title) continue;
    const count = areaCounts.get(p._id) ?? 0;
    if (count === 0) continue;
    const region = areaToRegion.get(p._id);
    places.push({
      slug: p.slug,
      title: p.title,
      region: region?.title ?? '',
      regionSlug: region?.slug ?? '',
      count,
      tokens: uniqueTokens([p.title, region?.title]),
    });
  }

  const categories: CompiledCategory[] = [];
  for (const c of raw.categories ?? []) {
    if (!c.slug || !c.title || !c.section || !SECTION_KEYS.includes(c.section as SectionKey)) continue;
    const section = c.section as SectionKey;
    const catKey = `${section}|${c.slug}`;
    const count = categoryTotalCounts.get(catKey) ?? 0;
    if (count === 0) continue;
    categories.push({
      slug: c.slug,
      title: c.title,
      section,
      count,
      regionCounts: categoryRegionCounts.get(catKey) ?? new Map(),
      tokens: uniqueTokens([c.title, section]),
    });
  }

  return { businesses: compiledBusinesses, prefixMap, categories, places, regions };
}
