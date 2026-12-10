/**
 * Deployment settings: public URL, trailing-slash behaviour and analytics IDs.
 *
 * Site name, description, navigation, footer, contact details and all page copy live in Sanity
 * (see the `siteSettings` and `homePage` documents). Secrets (Sanity tokens) stay in env vars.
 */
export const site = {
  url: 'https://www.gohawaiilocal.com',
  trailingSlash: false,

  analytics: {
    /** Google Tag Manager container. */
    googleTagManagerId: 'GTM-T3KW9TB9',
    /** Optional. Leave empty when tags are installed through GTM. */
    googleAnalyticsId: '',
    /** Search Console HTML-tag verification (content= value only). */
    googleSiteVerificationId: 'lxLKenAVh9NY6aszeLzW5b5uPCCuHZujb3aArx0e_nA',
  },
} as const;

export type SiteConfig = typeof site;

export function siteOrigin(): string {
  return site.url.replace(/\/$/, '');
}
