/**
 * POST /api/update-business/: the "Update your business" form. Checks the answers, the photos and the Turnstile
 * token, saves a `businessUpdate` document to Sanity, emails the team with the photos attached and sends the
 * sender a confirmation. Nothing is changed on the site from here: the team makes the update.
 */
import type { APIRoute } from 'astro';
import {
  deliverSubmission,
  emailShell,
  escapeHtml,
  json,
  PhotoError,
  readPhoto,
  summaryTable,
  verifyTurnstile,
  type Photo,
} from '~/lib/forms-server';
import { MAX_UPLOAD_BYTES, readUpdate, UPDATE_MAX_PHOTOS, validateUpdate } from '~/lib/listing-form';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  try {
    let data: FormData;
    try {
      data = await request.formData();
    } catch {
      return json({ ok: false, error: 'Invalid request' }, 400);
    }

    const input = readUpdate(data);
    const errors = validateUpdate(input);
    if (Object.keys(errors).length > 0) {
      return json({ ok: false, error: 'Check the highlighted fields.', fields: errors }, 400);
    }

    const files = data.getAll('photos');
    if (files.length > UPDATE_MAX_PHOTOS) {
      return json({ ok: false, error: `Add up to ${UPDATE_MAX_PHOTOS} photos.` }, 400);
    }

    const photos: Photo[] = [];
    try {
      for (const file of files) {
        const photo = await readPhoto(file);
        if (photo) photos.push(photo);
      }
    } catch (error) {
      if (error instanceof PhotoError) return json({ ok: false, error: error.message }, 400);
      throw error;
    }
    const total = photos.reduce((sum, photo) => sum + photo.bytes.byteLength, 0);
    if (total > MAX_UPLOAD_BYTES) {
      return json({ ok: false, error: 'The photos are too large together. Try fewer or smaller photos.' }, 413);
    }

    const token = data.get('turnstileToken');
    if (typeof token !== 'string' || !token) return json({ ok: false, error: 'Spam check is required.' }, 400);
    if (!(await verifyTurnstile(token, request))) {
      return json({ ok: false, error: 'Spam check failed. Please try again.' }, 400);
    }

    const details = summaryTable([
      ['Business name', input.businessName],
      ['Your name', input.contactName],
      ['Your email', input.contactEmail],
      ['What to change', input.changes],
      ['Photos attached', photos.length ? String(photos.length) : ''],
    ]);
    const html = emailShell(
      'Update request',
      `${input.businessName} sent an update. Review it and make the change in the Studio.`,
      details.html
    );
    const text = `Update request\n\n${details.text}`;

    const name = input.businessName;
    await deliverSubmission({
      type: 'businessUpdate',
      idPrefix: 'updates',
      photos,
      photoField: 'photos',
      fields: {
        businessName: input.businessName,
        contactName: input.contactName,
        contactEmail: input.contactEmail,
        changes: input.changes,
      },
      inbox: {
        subject: `Update request: ${name}`,
        html,
        text,
      },
      confirmation: {
        to: input.contactEmail,
        subject: `We got your update for ${name}`,
        html: `<p>Thanks, we got your update for ${escapeHtml(name)}. We’ll review it and be in touch if we need anything else.</p>`,
        text: `Thanks, we got your update for ${name}. We’ll review it and be in touch if we need anything else.`,
      },
    });

    return json({ ok: true });
  } catch (error) {
    console.error('update-business submit failed', error);
    return json({ ok: false, error: 'Unable to submit right now' }, 500);
  }
};
