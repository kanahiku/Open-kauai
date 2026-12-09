/**
 * Server side of the two business forms. The API routes check Turnstile, save the submission to Sanity as a
 * private document (photos become Sanity image assets), then email the team and the sender through Resend.
 *
 * The submission is saved first, so it is kept even if an email fails. A failed email is marked on the
 * document (`emailStatus`, `confirmationEmailStatus`) and the visitor still sees the thank-you message.
 *
 * Environment variables (set in Vercel, never prefixed with PUBLIC_):
 *   SANITY_WRITE_TOKEN    Sanity token with Editor rights, to create the documents (see writeClient.ts)
 *   TURNSTILE_SECRET_KEY  Cloudflare Turnstile secret for this site's widget
 *   RESEND_API_KEY        Resend API key (re_...)
 *   NOTIFY_EMAIL          Where submissions go. Several addresses: separate with commas
 *   FROM_EMAIL            Sender, on a domain verified in Resend
 */
import { getSanityWriteClient } from '~/lib/sanity/writeClient';
import { isEmail, MAX_PHOTO_BYTES, timeLabel, type DayHours } from '~/lib/listing-form';

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const RESEND_URL = 'https://api.resend.com/emails';

/** Vercel puts env vars on process.env at runtime. `astro dev` loads them into import.meta.env instead. */
export const env = (name: string): string | undefined =>
  process.env[name] || (import.meta.env as Record<string, string | undefined>)[name] || undefined;

export const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

/** Turnstile tokens are single-use and expire after five minutes. Returns false for anything but a pass. */
export async function verifyTurnstile(token: string, request: Request): Promise<boolean> {
  const secret = env('TURNSTILE_SECRET_KEY');
  if (!secret) throw new Error('TURNSTILE_SECRET_KEY is not set');

  const body = new URLSearchParams({ secret, response: token });
  const ip = request.headers.get('x-real-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (ip) body.set('remoteip', ip);

  const res = await fetch(TURNSTILE_VERIFY_URL, { method: 'POST', body });
  if (!res.ok) return false;
  const data = (await res.json()) as { success?: boolean };
  return data.success === true;
}

export class PhotoError extends Error {}

export interface Photo {
  file: File;
  bytes: Uint8Array;
  type: 'image/jpeg' | 'image/png';
}

/** Checks the real file type from the first bytes, not the file name or the type the browser sent. */
function sniffType(bytes: Uint8Array): Photo['type'] | undefined {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  return undefined;
}

/** Reads one uploaded photo. Returns undefined for an empty slot. Throws PhotoError when the file is not usable. */
export async function readPhoto(value: FormDataEntryValue | null): Promise<Photo | undefined> {
  if (!value || typeof value === 'string' || value.size === 0) return undefined;
  if (value.size > MAX_PHOTO_BYTES) throw new PhotoError('Each photo must be 10 MB or smaller.');
  const bytes = new Uint8Array(await value.arrayBuffer());
  const type = sniffType(bytes);
  if (!type) throw new PhotoError('Photos must be JPG or PNG.');
  return { file: value, bytes, type };
}

export const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char
  );

const LABEL_CELL =
  'padding:7px 18px 7px 0;vertical-align:top;color:#4a5a60;font-size:14px;line-height:20px;white-space:nowrap;border-bottom:1px solid #e6ecee';
const VALUE_CELL =
  'padding:7px 0;vertical-align:top;color:#1d2b30;font-size:15px;line-height:20px;white-space:pre-wrap;border-bottom:1px solid #e6ecee';

/** Rows for the email body. Empty answers are left out so the email stays short. */
export function summaryTable(rows: [string, string][]): { html: string; text: string } {
  const filled = rows.filter(([, value]) => value);
  const html = `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%">${filled
    .map(
      ([label, value]) =>
        `<tr><td style="${LABEL_CELL}">${escapeHtml(label)}</td><td style="${VALUE_CELL}">${escapeHtml(value)}</td></tr>`
    )
    .join('')}</table>`;
  const text = filled.map(([label, value]) => `${label}: ${value}`).join('\n');
  return { html, text };
}

/** The working hours as their own small table, one row per day. */
export function hoursTable(hours: DayHours[]): { html: string; text: string } {
  const lines = hours.map((day) => ({
    label: day.label,
    value: day.closed ? 'Closed' : `${timeLabel(day.opens)} – ${timeLabel(day.closes)}`,
    closed: day.closed,
  }));
  const html = `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%">${lines
    .map(
      (line) =>
        `<tr><td style="${LABEL_CELL}">${escapeHtml(line.label)}</td><td style="${VALUE_CELL}${line.closed ? 'color:#8a9aa0;' : ''}">${escapeHtml(line.value)}</td></tr>`
    )
    .join('')}</table>`;
  const text = lines.map((line) => `${line.label}: ${line.value}`).join('\n');
  return { html, text };
}

/** Wraps an email in a simple, readable layout: a title, a short line of intro, then the content. */
export function emailShell(title: string, intro: string, body: string): string {
  return `<div style="font-family:Arial,Helvetica,sans-serif;color:#1d2b30;max-width:640px">
<h2 style="font-size:20px;line-height:26px;margin:0 0 4px;color:#0b5566">${escapeHtml(title)}</h2>
<p style="font-size:14px;line-height:20px;margin:0 0 20px;color:#4a5a60">${escapeHtml(intro)}</p>
${body}
</div>`;
}

/** A labelled section inside an email, such as "Working hours". */
export function emailSection(title: string, body: string): string {
  return `<h3 style="font-size:15px;line-height:22px;margin:26px 0 8px;color:#0b5566">${escapeHtml(title)}</h3>${body}`;
}

/** NOTIFY_EMAIL can list several addresses, separated by commas, semicolons, or spaces. */
function notifyRecipients(): string[] {
  const to = (env('NOTIFY_EMAIL') ?? '')
    .split(/[,;\s]+/)
    .map((address) => address.trim())
    .filter(Boolean);
  if (to.length === 0) throw new Error('NOTIFY_EMAIL is not set');
  const invalid = to.filter((address) => !isEmail(address));
  if (invalid.length > 0) throw new Error(`NOTIFY_EMAIL has an invalid address: ${invalid.join(', ')}`);
  return to;
}

interface EmailMessage {
  to: string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  attachments?: { filename: string; content: string }[];
}

async function sendEmail(message: EmailMessage): Promise<void> {
  const apiKey = env('RESEND_API_KEY');
  const from = env('FROM_EMAIL');
  if (!apiKey) throw new Error('RESEND_API_KEY is not set');
  if (!from) throw new Error('FROM_EMAIL is not set');

  const res = await fetch(RESEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
      ...(message.replyTo ? { reply_to: message.replyTo } : {}),
      ...(message.attachments?.length ? { attachments: message.attachments } : {}),
    }),
  });
  if (!res.ok) throw new Error(`Resend responded ${res.status}: ${await res.text()}`);
}

export interface Delivery {
  /** Sanity document type, e.g. `listingSubmission`. */
  type: 'listingSubmission' | 'businessUpdate';
  /** Document ID prefix. The dot keeps the document out of public reads, because it holds an email address. */
  idPrefix: 'listings' | 'updates';
  fields: Record<string, unknown>;
  photos: Photo[];
  /** `mainPhoto` for one photo, `photos` for a list. */
  photoField: 'mainPhoto' | 'photos';
  inbox: { subject: string; html: string; text: string };
  confirmation: { to: string; subject: string; html: string; text: string };
}

/**
 * Saves the submission (with its photos) to Sanity, emails the team with the photos attached, then sends the
 * sender a confirmation. Throws only if the save fails. Email failures are recorded on the document.
 */
export async function deliverSubmission(delivery: Delivery): Promise<string> {
  const client = getSanityWriteClient();

  const assets = [];
  for (const photo of delivery.photos) {
    assets.push(
      await client.assets.upload('image', Buffer.from(photo.bytes), {
        filename: photo.file.name || 'photo',
        contentType: photo.type,
      })
    );
  }
  const refs = assets.map((asset) => ({
    ...(delivery.photoField === 'photos' ? { _key: crypto.randomUUID().slice(0, 8) } : {}),
    _type: 'image',
    asset: { _type: 'reference', _ref: asset._id },
  }));

  const doc = await client.create({
    ...delivery.fields,
    _id: `${delivery.idPrefix}.${crypto.randomUUID()}`,
    _type: delivery.type,
    status: 'new',
    submittedAt: new Date().toISOString(),
    [delivery.photoField]: delivery.photoField === 'mainPhoto' ? refs[0] : refs,
  });
  const id = doc._id;

  const attachments = delivery.photos.map((photo, index) => ({
    filename: photo.file.name || `photo-${index + 1}.${photo.type === 'image/png' ? 'png' : 'jpg'}`,
    content: Buffer.from(photo.bytes).toString('base64'),
  }));

  try {
    await sendEmail({
      to: notifyRecipients(),
      subject: delivery.inbox.subject,
      html: delivery.inbox.html,
      text: delivery.inbox.text,
      replyTo: typeof delivery.fields.contactEmail === 'string' ? delivery.fields.contactEmail : undefined,
      attachments,
    });
    await client.patch(id).set({ emailStatus: 'sent' }).commit();
  } catch (error) {
    console.error('submission email failed; saved in Sanity', id, error);
    await client
      .patch(id)
      .set({ emailStatus: 'failed' })
      .commit()
      .catch(() => undefined);
  }

  try {
    await sendEmail({
      to: [delivery.confirmation.to],
      subject: delivery.confirmation.subject,
      html: delivery.confirmation.html,
      text: delivery.confirmation.text,
    });
    await client.patch(id).set({ confirmationEmailStatus: 'sent' }).commit();
  } catch (error) {
    console.error('confirmation email failed; saved in Sanity', id, error);
    await client
      .patch(id)
      .set({ confirmationEmailStatus: 'failed' })
      .commit()
      .catch(() => undefined);
  }

  return id;
}
