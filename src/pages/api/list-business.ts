/**
 * POST /api/list-business/: the "List your business" form. Checks the answers, the photo and the Turnstile
 * token, saves a `listingSubmission` document to Sanity, emails the team with the photo attached and sends the
 * sender a confirmation. Nothing goes live from here: the team reviews the listing in the Studio.
 */
import type { APIRoute } from 'astro';
import { loadListingTowns } from '~/lib/info-pages';
import {
  deliverSubmission,
  emailSection,
  emailShell,
  escapeHtml,
  hoursTable,
  json,
  PhotoError,
  readPhoto,
  summaryTable,
  verifyTurnstile,
} from '~/lib/forms-server';
import { readListing, validateListing } from '~/lib/listing-form';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  try {
    let data: FormData;
    try {
      data = await request.formData();
    } catch {
      return json({ ok: false, error: 'Invalid request' }, 400);
    }

    const input = readListing(data);
    const errors = validateListing(input, await loadListingTowns());
    if (Object.keys(errors).length > 0) {
      return json({ ok: false, error: 'Check the highlighted fields.', fields: errors }, 400);
    }

    let photo;
    try {
      photo = await readPhoto(data.get('mainPhoto'));
    } catch (error) {
      if (error instanceof PhotoError) return json({ ok: false, error: error.message }, 400);
      throw error;
    }
    if (!photo) return json({ ok: false, error: 'Add a main photo.', fields: { mainPhoto: 'Add a main photo.' } }, 400);

    const token = data.get('turnstileToken');
    if (typeof token !== 'string' || !token) return json({ ok: false, error: 'Spam check is required.' }, 400);
    if (!(await verifyTurnstile(token, request))) {
      return json({ ok: false, error: 'Spam check failed. Please try again.' }, 400);
    }

    const businessType = input.businessTypeOther
      ? `${input.businessType}: ${input.businessTypeOther}`
      : input.businessType;
    const details = summaryTable([
      ['Business name', input.businessName],
      ['Your name', input.contactName],
      ['Your email', input.contactEmail],
      ['Category', input.category],
      ['Known for', input.knownFor],
      ['Town', input.town],
      ['Street address', input.streetAddress],
      ['No storefront / we come to you', input.noStorefront ? 'Yes' : ''],
      ['Public phone', input.publicPhone],
      ['How to visit', input.howToVisit],
      ['Booking link', input.bookingLink],
      ['Website', input.website],
      ['Business type', businessType],
      ['About', input.about],
      ['Tick what applies', input.highlights.join(', ')],
      ['What you offer', input.offerings.join(', ') || input.servicesOffered],
      ['Good to know', input.goodToKnow],
      ['Confirmed', input.confirmed ? 'Yes' : ''],
    ]);

    const hours = hoursTable(input.hours);
    const html = emailShell(
      'Listing request',
      `${input.businessName} sent a new listing. Review it in the Studio before it goes live.`,
      `${details.html}${emailSection('Working hours', hours.html)}`
    );
    const text = `Listing request\n\n${details.text}\n\nWorking hours\n${hours.text}`;

    const name = input.businessName;
    await deliverSubmission({
      type: 'listingSubmission',
      idPrefix: 'listings',
      photos: [photo],
      photoField: 'mainPhoto',
      fields: {
        businessName: input.businessName,
        contactName: input.contactName,
        contactEmail: input.contactEmail,
        category: input.category,
        knownFor: input.knownFor,
        town: input.town,
        noStorefront: input.noStorefront,
        streetAddress: input.streetAddress,
        publicPhone: input.publicPhone,
        hours: hours.text,
        howToVisit: input.howToVisit,
        bookingLink: input.bookingLink,
        website: input.website,
        businessType: input.businessType,
        businessTypeOther: input.businessTypeOther,
        about: input.about,
        highlights: input.highlights,
        offerings: input.offerings,
        servicesOffered: input.servicesOffered,
        goodToKnow: input.goodToKnow,
        confirmed: input.confirmed,
      },
      inbox: {
        subject: `Listing request: ${name}`,
        html,
        text,
      },
      confirmation: {
        to: input.contactEmail,
        subject: `We got your listing for ${name}`,
        html: `<p>Thanks, we got your listing for ${escapeHtml(name)}. We’ll review it and let you know when it’s live.</p>`,
        text: `Thanks, we got your listing for ${name}. We’ll review it and let you know when it’s live.`,
      },
    });

    return json({ ok: true });
  } catch (error) {
    console.error('list-business submit failed', error);
    return json({ ok: false, error: 'Unable to submit right now' }, 500);
  }
};
