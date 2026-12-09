/**
 * Rules for the "List your business" and "Update your business" forms. Shared by the form scripts (browser)
 * and the API routes (server), so both sides always agree on what is valid. Pure code: no Sanity, no DOM.
 */

export const CATEGORIES = ['Dining', 'Stay', 'Activities', 'Shopping', 'Services'] as const;
export type Category = (typeof CATEGORIES)[number];

export const ISLANDWIDE = 'Islandwide / Online';
const OTHER = 'Other';

export const BUSINESS_TYPES: Record<Category, string[]> = {
  Dining: [
    'Hawaiian',
    'Hawaii Regional',
    'American',
    'Seafood',
    'Steakhouse',
    'Japanese',
    'Sushi',
    'Thai',
    'Mexican',
    'Italian',
    'Indian',
    'Asian fusion',
    'Pacific Rim',
    'Vegan or vegetarian',
    'Breakfast and brunch',
    'Café',
    'Coffee shop',
    'Bakery',
    'Dessert, ice cream or shave ice',
    'Açaí and smoothies',
    'Food truck or stand',
    'Fast food',
    'Bar, pub or brewery',
    'Catering or private chef',
    OTHER,
  ],
  Stay: [
    'Hotel or resort',
    'Condo or vacation ownership',
    'Vacation rental',
    'Bed and breakfast',
    'Inn',
    'Booking service or rental agency',
    OTHER,
  ],
  Activities: [
    'Boat tour',
    'Snorkel or dive',
    'Surf school',
    'Kayak or canoe',
    'Water sports rental',
    'Helicopter or air tour',
    'ATV, UTV or zipline',
    'Hiking or land tour',
    'Horseback riding',
    'Lūʻau or dinner show',
    'Farm, garden or plantation tour',
    'Coffee, food or drink tasting',
    'Culture, history and arts',
    'Golf',
    'Spa and wellness',
    'Sightseeing tour',
    'Attraction',
    'Volunteer activity',
    OTHER,
  ],
  Shopping: [
    'Clothing or boutique',
    'Gift or souvenir shop',
    'Surf shop',
    'Jewelry',
    'Art gallery',
    'Shopping center',
    'Grocery or market',
    'Bookstore',
    'Outdoor gear',
    'Wine and spirits',
    OTHER,
  ],
  Services: [
    'Car, Jeep or moped rental',
    'Shuttle, taxi or transportation',
    'Wedding services',
    'Photographer',
    'Babysitting',
    'Massage or wellness',
    'Hair and beauty',
    'Visitor information',
    OTHER,
  ],
};

/** "What you offer" checkboxes. Services has none: it gets a short text box instead. */
export const OFFERINGS: Record<Category, string[]> = {
  Dining: [
    'Breakfast',
    'Brunch',
    'Lunch',
    'Dinner',
    'Dessert',
    'Happy hour',
    'Dine-in',
    'Take-out',
    'Delivery',
    'Coffee',
    'Beer',
    'Wine',
    'Cocktails',
    'Vegan options',
    'Vegetarian options',
    'Gluten free options',
    'Kids’ menu',
  ],
  Stay: [
    'Free Wi-Fi',
    'Free parking',
    'Outdoor pool',
    'Hot tub',
    'Fitness center',
    'Spa',
    'Restaurant',
    'Room service',
    'Free breakfast',
    'Beach access',
    'Airport shuttle',
    'Kitchens in rooms',
  ],
  Activities: [
    'Snorkeling',
    'Whale watching',
    'Nā Pali coast',
    'Waterfalls',
    'Sunset cruise',
    'Helicopter tour',
    'Ziplining',
    'ATV/UTV',
    'Horseback riding',
    'Kayaking',
    'Surf lessons',
    'Lūʻau',
    'Farm tour',
    'Private tours',
  ],
  Shopping: [
    'Souvenirs',
    'Gifts',
    'Jewelry',
    'Aloha wear',
    'Clothing',
    'Swimwear',
    'Locally made items',
    'Art',
    'Surf gear',
    'Rentals',
  ],
  Services: [],
};

export const HIGHLIGHTS = [
  'Good for kids',
  'Good on a rainy day',
  'Wheelchair accessible',
  'Dog friendly',
  'Locally owned',
] as const;

export const HOW_TO_VISIT = ['Walk-ins welcome', 'Reservations recommended', 'Book ahead'] as const;

/** These two answers need a booking link. */
export const BOOKING_REQUIRED = ['Reservations recommended', 'Book ahead'];

export const DAYS = [
  { key: 'mon', label: 'Monday' },
  { key: 'tue', label: 'Tuesday' },
  { key: 'wed', label: 'Wednesday' },
  { key: 'thu', label: 'Thursday' },
  { key: 'fri', label: 'Friday' },
  { key: 'sat', label: 'Saturday' },
  { key: 'sun', label: 'Sunday' },
] as const;

/** 30-minute steps, 24-hour values ("08:30"). */
export const TIME_SLOTS: string[] = Array.from({ length: 48 }, (_, i) => {
  const hour = String(Math.floor(i / 2)).padStart(2, '0');
  return `${hour}:${i % 2 ? '30' : '00'}`;
});
const TIME_SET = new Set(TIME_SLOTS);

/** "08:30" -> "8:30 AM". */
export function timeLabel(value: string): string {
  const [hours, minutes] = value.split(':').map(Number);
  const hour = hours % 12 === 0 ? 12 : hours % 12;
  return `${hour}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`;
}

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const PHOTO_TYPES = ['image/jpeg', 'image/png'] as const;
/** Vercel limits a request body to about 4.5 MB, so all photos together must stay under this. */
export const MAX_UPLOAD_BYTES = 4_000_000;
export const UPDATE_MAX_PHOTOS = 5;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\(\d{3}\) \d{3}-\d{4}$/;

export const isEmail = (value: string) => EMAIL_RE.test(value);

/** Starts with http:// or https:// and parses as a URL. */
export function isWebUrl(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

/** "8085551234", "1 808 555 1234" or "(808) 555-1234" -> "(808) 555-1234". Anything else is returned trimmed. */
export function formatPhone(value: string): string {
  let digits = value.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  if (digits.length !== 10) return value.trim();
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

export interface DayHours {
  key: string;
  label: string;
  closed: boolean;
  opens: string;
  closes: string;
}

export interface ListingSubmission {
  category: string;
  knownFor: string;
  town: string;
  noStorefront: boolean;
  streetAddress: string;
  publicPhone: string;
  hours: DayHours[];
  howToVisit: string;
  bookingLink: string;
  website: string;
  businessType: string;
  businessTypeOther: string;
  about: string;
  highlights: string[];
  offerings: string[];
  servicesOffered: string;
  goodToKnow: string;
  businessName: string;
  contactName: string;
  contactEmail: string;
  confirmed: boolean;
}

export type FieldErrors = Record<string, string>;

/** One value, spaces collapsed. */
const line = (data: FormData, name: string): string => {
  const value = data.get(name);
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
};

/** A longer value that keeps its line breaks. */
const multi = (data: FormData, name: string): string => {
  const value = data.get(name);
  return typeof value === 'string' ? value.trim() : '';
};

/** Reads the listing form. Dependent answers are cleared when the answer they depend on does not allow them. */
export function readListing(data: FormData): ListingSubmission {
  const category = line(data, 'category');
  const allowedOffers: string[] = OFFERINGS[category as Category] ?? [];
  const businessType = line(data, 'businessType');
  const noStorefront = data.get('noStorefront') === 'on';

  return {
    category,
    knownFor: line(data, 'knownFor'),
    town: line(data, 'town'),
    noStorefront,
    streetAddress: noStorefront ? '' : line(data, 'streetAddress'),
    publicPhone: formatPhone(line(data, 'publicPhone')),
    hours: DAYS.map(({ key, label }) => {
      const closed = data.get(`closed-${key}`) === 'on';
      return {
        key,
        label,
        closed,
        opens: closed ? '' : line(data, `open-${key}`),
        closes: closed ? '' : line(data, `close-${key}`),
      };
    }),
    howToVisit: line(data, 'howToVisit'),
    bookingLink: line(data, 'bookingLink'),
    website: line(data, 'website'),
    businessType,
    businessTypeOther: businessType === OTHER ? line(data, 'businessTypeOther') : '',
    about: multi(data, 'about'),
    highlights: data
      .getAll('highlights')
      .map(String)
      .filter((v) => (HIGHLIGHTS as readonly string[]).includes(v)),
    offerings: data
      .getAll('offerings')
      .map(String)
      .filter((v) => allowedOffers.includes(v)),
    servicesOffered: category === 'Services' ? line(data, 'servicesOffered') : '',
    goodToKnow: line(data, 'goodToKnow'),
    businessName: line(data, 'businessName'),
    contactName: line(data, 'contactName'),
    contactEmail: line(data, 'contactEmail'),
    confirmed: data.get('confirmed') === 'on',
  };
}

/** Rules for the listing form. `towns` is the list the site uses, Islandwide included. */
export function validateListing(input: ListingSubmission, towns: string[]): FieldErrors {
  const errors: FieldErrors = {};
  const isCategory = (CATEGORIES as readonly string[]).includes(input.category);

  if (!isCategory) errors.category = 'Pick a category.';

  if (!input.knownFor) errors.knownFor = 'Tell us what you are known for.';
  else if (input.knownFor.length > 80) errors.knownFor = 'Keep this to 80 characters or fewer.';

  if (!input.town) errors.town = 'Pick a town.';
  else if (!towns.includes(input.town)) errors.town = 'Pick a town from the list.';

  if (!input.noStorefront && !input.streetAddress) {
    errors.streetAddress = 'Enter a street address, or tick "No storefront / we come to you".';
  }

  if (!PHONE_RE.test(input.publicPhone)) errors.publicPhone = 'Enter a phone number like (808) 123-4567.';

  for (const day of input.hours) {
    const error = `hours-${day.key}`;
    if (day.closed) continue;
    if (!day.opens || !day.closes) {
      errors[error] = `Add both times for ${day.label}, or tick Closed.`;
    } else if (!TIME_SET.has(day.opens) || !TIME_SET.has(day.closes)) {
      errors[error] = `Use the time lists for ${day.label}.`;
    } else if (day.closes <= day.opens) {
      errors[error] = `For ${day.label}, the closing time must be after the opening time.`;
    }
  }

  if (!(HOW_TO_VISIT as readonly string[]).includes(input.howToVisit)) {
    errors.howToVisit = 'Pick how visitors come.';
  }

  if (BOOKING_REQUIRED.includes(input.howToVisit) && !input.bookingLink) {
    errors.bookingLink = 'Add the link where visitors can book.';
  } else if (input.bookingLink && !isWebUrl(input.bookingLink)) {
    errors.bookingLink = 'Start the link with http:// or https://.';
  }

  if (input.website && !isWebUrl(input.website)) errors.website = 'Start the link with http:// or https://.';

  if (isCategory && input.businessType) {
    if (!BUSINESS_TYPES[input.category as Category].includes(input.businessType)) {
      errors.businessType = 'Pick a business type from the list.';
    }
  }
  if (input.businessType === OTHER) {
    if (!input.businessTypeOther) errors.businessTypeOther = 'Tell us your business type.';
    else if (input.businessTypeOther.length > 80) errors.businessTypeOther = 'Keep this to 80 characters or fewer.';
  }

  if (input.about.length > 400) errors.about = 'Keep this to 400 characters or fewer.';
  if (input.goodToKnow.length > 120) errors.goodToKnow = 'Keep this to 120 characters or fewer.';
  if (input.servicesOffered.length > 200) errors.servicesOffered = 'Keep this to 200 characters or fewer.';

  if (!input.businessName) errors.businessName = 'Enter the business name.';
  else if (input.businessName.length > 120) errors.businessName = 'Keep this to 120 characters or fewer.';

  if (!input.contactName) errors.contactName = 'Enter your name.';
  else if (input.contactName.length > 120) errors.contactName = 'Keep this to 120 characters or fewer.';

  if (!isEmail(input.contactEmail)) errors.contactEmail = 'Enter a valid email address.';

  if (!input.confirmed) errors.confirmed = 'Tick the box to confirm.';

  return errors;
}

/** Readable hours for emails and the Studio, e.g. "Monday: 8:00 AM – 4:30 PM" or "Sunday: Closed". */
export function hoursSummary(hours: DayHours[]): string {
  return hours
    .map((day) => `${day.label}: ${day.closed ? 'Closed' : `${timeLabel(day.opens)} – ${timeLabel(day.closes)}`}`)
    .join('\n');
}

export interface UpdateSubmission {
  changes: string;
  businessName: string;
  contactName: string;
  contactEmail: string;
}

export const UPDATE_CHANGES_MAX = 2000;

export function readUpdate(data: FormData): UpdateSubmission {
  return {
    changes: multi(data, 'changes'),
    businessName: line(data, 'businessName'),
    contactName: line(data, 'contactName'),
    contactEmail: line(data, 'contactEmail'),
  };
}

export function validateUpdate(input: UpdateSubmission): FieldErrors {
  const errors: FieldErrors = {};
  if (!input.changes) errors.changes = 'Tell us what to update.';
  else if (input.changes.length > UPDATE_CHANGES_MAX) errors.changes = 'Keep this to 2,000 characters or fewer.';
  if (!input.businessName) errors.businessName = 'Enter the business name.';
  if (!input.contactName) errors.contactName = 'Enter your name.';
  if (!isEmail(input.contactEmail)) errors.contactEmail = 'Enter a valid email address.';
  return errors;
}
