/**
 * Map pin colour for each of the five sections, taken from the multi-colour line in the logo
 * (red, orange, yellow, green, blue). Plain data, so the map script can import it without pulling
 * in any assets.
 */
export const SECTION_PIN_COLORS: Record<string, string> = {
  dining: '#E55624',
  stay: '#4DB5D5',
  activities: '#C0CA5C',
  shopping: '#ECB731',
  services: '#DD2B26',
};

/** Used for a listing whose category has no section. */
export const DEFAULT_PIN_COLOR = '#00688C';

export const pinColor = (section?: string | null): string =>
  (section ? SECTION_PIN_COLORS[section] : undefined) ?? DEFAULT_PIN_COLOR;
