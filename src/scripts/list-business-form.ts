import { onPageLoad } from '~/utils/page-load';
import {
  BOOKING_REQUIRED,
  BUSINESS_TYPES,
  DAYS,
  formatPhone,
  MAX_PHOTO_BYTES,
  OFFERINGS,
  readListing,
  validateListing,
  type FieldErrors,
} from '~/lib/listing-form';
import { turnstileGate } from '~/scripts/turnstile-gate';
import { fileSizeLabel, shrinkPhoto } from '~/scripts/photo-prep';

/** Upload budget for the one main photo. The whole request must stay under Vercel's ~4.5 MB body limit. */
const PHOTO_TARGET_BYTES = 3_600_000;
const OTHER = 'Other';
/** Errors in these fields sit inside "Add more details", so that section opens to show them. */
const DETAIL_KEYS = [
  'website',
  'businessType',
  'businessTypeOther',
  'about',
  'offerings',
  'servicesOffered',
  'goodToKnow',
];

const OFFER_ITEM = 'flex cursor-pointer items-start gap-3 font-serif text-[17px] leading-6 text-ink';
const OFFER_BOX = 'mt-1 size-[18px] shrink-0 accent-teal';

/** "hours-mon" for the three hours controls of one day, otherwise the field's own name. */
const fieldKey = (name: string): string => {
  const match = /^(?:open|close|closed)-(\w+)$/.exec(name);
  return match ? `hours-${match[1]}` : name;
};

function bind(form: HTMLFormElement) {
  if (form.dataset.bound === 'true') return;
  form.dataset.bound = 'true';

  const towns = JSON.parse(form.dataset.towns ?? '[]') as string[];
  const root = form.closest<HTMLElement>('[data-list-business]');
  const gate = turnstileGate(form);

  const submit = form.querySelector<HTMLButtonElement>('[data-submit]');
  const formError = form.querySelector<HTMLElement>('[data-form-error]');
  const status = form.querySelector<HTMLElement>('[data-status]');
  const done = root?.querySelector<HTMLElement>('[data-done]');
  const photoInput = form.querySelector<HTMLInputElement>('[data-photo-input]');
  const photoStatus = form.querySelector<HTMLElement>('[data-photo-status]');
  const preview = form.querySelector<HTMLElement>('[data-photo-preview]');
  const previewImg = form.querySelector<HTMLImageElement>('[data-photo-img]');
  const previewName = form.querySelector<HTMLElement>('[data-photo-name]');
  const removeButton = form.querySelector<HTMLButtonElement>('[data-photo-remove]');
  const moreToggle = form.querySelector<HTMLButtonElement>('[data-more-toggle]');
  const morePanel = form.querySelector<HTMLElement>('[data-more-panel]');
  const businessType = form.querySelector<HTMLSelectElement>('[data-business-type]');
  const otherWrap = form.querySelector<HTMLElement>('[data-other-wrap]');
  const offerCheckboxes = form.querySelector<HTMLElement>('[data-offer-checkboxes]');
  const offerFieldset = form.querySelector<HTMLFieldSetElement>('[data-offerings-fieldset]');
  const offerings = form.querySelector<HTMLElement>('[data-offerings]');
  const offerHint = form.querySelector<HTMLElement>('[data-offer-hint]');
  const servicesWrap = form.querySelector<HTMLElement>('[data-services-wrap]');
  const addressWrap = form.querySelector<HTMLElement>('[data-address-wrap]');
  const bookingTag = form.querySelector<HTMLElement>('[data-booking-tag]');
  const bookingHint = form.querySelector<HTMLElement>('[data-booking-hint]');
  const phone = form.querySelector<HTMLInputElement>('input[name="publicPhone"]');
  const formErrorText = form.dataset.errorText ?? '';

  if (!submit || !formError || !status || !photoInput || !businessType) return;

  const touched = new Set<string>();
  let submitted = false;
  let busy = false;
  let photo: File | undefined;
  let photoError = '';
  let previewUrl = '';
  let lastCategory = '';

  const category = () => form.querySelector<HTMLInputElement>('input[name="category"]:checked')?.value ?? '';
  const checked = (name: string) => form.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.checked ?? false;
  const valueOf = (name: string) => form.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value ?? '';

  function renderBusinessTypes(current: string) {
    const types = (BUSINESS_TYPES as Record<string, string[]>)[current] ?? [];
    businessType!.replaceChildren(
      new Option(current ? 'Choose one' : 'Pick a category first', ''),
      ...types.map((type) => new Option(type, type))
    );
    businessType!.value = '';
  }

  function renderOfferings(current: string) {
    const items = (OFFERINGS as Record<string, string[]>)[current] ?? [];
    offerings?.replaceChildren(
      ...items.map((item) => {
        const label = document.createElement('label');
        label.className = OFFER_ITEM;
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.name = 'offerings';
        input.value = item;
        input.className = OFFER_BOX;
        const text = document.createElement('span');
        text.textContent = item;
        label.append(input, text);
        return label;
      })
    );
  }

  /** Shows, hides and disables the conditional fields to match the current answers. */
  function syncConditionals() {
    const current = category();
    businessType!.disabled = !current;
    if (addressWrap) addressWrap.hidden = checked('noStorefront');
    if (otherWrap) otherWrap.hidden = businessType!.value !== OTHER;

    const services = current === 'Services';
    if (offerCheckboxes) offerCheckboxes.hidden = services;
    if (offerFieldset) offerFieldset.disabled = !current;
    if (offerHint) offerHint.hidden = !!current;
    if (servicesWrap) servicesWrap.hidden = !services;

    form.querySelectorAll<HTMLInputElement>('input[name^="closed-"]').forEach((box) => {
      const key = box.name.slice('closed-'.length);
      const times = form.querySelector<HTMLElement>(`[data-hours-times="${key}"]`);
      if (times) times.hidden = box.checked;
    });

    const how = form.querySelector<HTMLInputElement>('input[name="howToVisit"]:checked')?.value ?? '';
    const required = BOOKING_REQUIRED.includes(how);
    if (bookingTag) {
      bookingTag.textContent = how ? (required ? 'Required' : 'Optional') : '';
      bookingTag.hidden = !how;
    }
    if (bookingHint) {
      const text = required
        ? 'Required. Where can visitors book?'
        : how === 'Walk-ins welcome'
          ? 'Optional. Add a link if people can also book or order online.'
          : '';
      bookingHint.textContent = text;
      bookingHint.hidden = !text;
    }
  }

  function syncCounters() {
    form.querySelectorAll<HTMLElement>('[data-count-for]').forEach((el) => {
      el.textContent = String(valueOf(el.dataset.countFor ?? '').length);
    });
  }

  function render(errors: FieldErrors) {
    form.querySelectorAll<HTMLElement>('[data-error]').forEach((el) => {
      const key = el.dataset.error ?? '';
      const message = errors[key];
      const show = Boolean(message) && (submitted || touched.has(key));
      el.textContent = show ? (message ?? '') : '';
      el.hidden = !show;
    });
  }

  function refresh(): FieldErrors {
    syncConditionals();
    syncCounters();
    const errors = validateListing(readListing(new FormData(form)), towns);
    if (photoError) errors.mainPhoto = photoError;
    else if (!photo) errors.mainPhoto = 'Add a main photo.';
    render(errors);
    submit!.disabled = busy || Object.keys(errors).length > 0;
    return errors;
  }

  function openDetails() {
    if (!morePanel || !moreToggle || !morePanel.hidden) return;
    morePanel.hidden = false;
    moreToggle.setAttribute('aria-expanded', 'true');
    moreToggle.textContent = '− Hide details';
  }

  function showPreview(file: File) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    if (previewImg) previewImg.src = previewUrl;
    if (previewName) previewName.textContent = `${file.name} (${fileSizeLabel(file.size)})`;
    if (preview) preview.hidden = false;
  }

  function hidePreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = '';
    if (previewImg) previewImg.removeAttribute('src');
    if (preview) preview.hidden = true;
  }

  // Category: changing it clears the answers that depend on it.
  form.addEventListener('change', (event) => {
    const target = event.target as HTMLElement;
    const name = target.getAttribute('name') ?? '';
    if (name) touched.add(fieldKey(name));

    if (name === 'category') {
      const current = category();
      if (current !== lastCategory) {
        lastCategory = current;
        form.querySelector<HTMLInputElement>('input[name="businessTypeOther"]')!.value = '';
        form.querySelector<HTMLInputElement>('input[name="servicesOffered"]')!.value = '';
        renderBusinessTypes(current);
        renderOfferings(current);
      }
    }
    refresh();
  });

  form.addEventListener('input', () => refresh());

  form.addEventListener('focusout', (event) => {
    const name = (event.target as HTMLElement).getAttribute?.('name');
    if (name) touched.add(fieldKey(name));
    if (phone && event.target === phone) phone.value = formatPhone(phone.value);
    refresh();
  });

  // "Same every day" copies Monday's open, close and Closed to every other day.
  form.querySelector<HTMLButtonElement>('[data-same-every-day]')?.addEventListener('click', () => {
    const open = valueOf('open-mon');
    const close = valueOf('close-mon');
    const closed = checked('closed-mon');
    for (const day of DAYS) {
      if (day.key === 'mon') continue;
      form.querySelector<HTMLSelectElement>(`[name="open-${day.key}"]`)!.value = open;
      form.querySelector<HTMLSelectElement>(`[name="close-${day.key}"]`)!.value = close;
      form.querySelector<HTMLInputElement>(`[name="closed-${day.key}"]`)!.checked = closed;
    }
    refresh();
  });

  moreToggle?.addEventListener('click', () => {
    if (!morePanel) return;
    const open = morePanel.hidden;
    morePanel.hidden = !open;
    moreToggle.setAttribute('aria-expanded', String(open));
    moreToggle.textContent = open ? '− Hide details' : '+ Add more details';
  });

  // Main photo: checked, shrunk if needed, then previewed. The original file is never sent.
  photoInput.addEventListener('change', async () => {
    const file = photoInput.files?.[0];
    photoInput.value = '';
    touched.add('mainPhoto');
    if (!file) return;

    photoError = '';
    if (file.type !== 'image/jpeg' && file.type !== 'image/png') {
      photo = undefined;
      hidePreview();
      photoError = 'Photos must be JPG or PNG.';
      refresh();
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      photo = undefined;
      hidePreview();
      photoError = 'Each photo must be 10 MB or smaller.';
      refresh();
      return;
    }

    busy = true;
    photoStatus?.removeAttribute('hidden');
    refresh();
    try {
      photo = await shrinkPhoto(file, PHOTO_TARGET_BYTES);
      showPreview(photo);
    } catch {
      photo = undefined;
      hidePreview();
      photoError = 'We could not use this photo. Try a different one.';
    } finally {
      busy = false;
      photoStatus?.setAttribute('hidden', '');
      refresh();
    }
  });

  removeButton?.addEventListener('click', () => {
    photo = undefined;
    photoError = '';
    hidePreview();
    touched.add('mainPhoto');
    refresh();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;

    submitted = true;
    const errors = refresh();
    if (Object.keys(errors).length > 0) {
      if (Object.keys(errors).some((key) => DETAIL_KEYS.includes(key))) openDetails();
      refresh();
      form
        .querySelector<HTMLElement>('[data-error]:not([hidden])')
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }

    busy = true;
    refresh();
    formError.hidden = true;
    status.hidden = false;

    let message = formErrorText;
    try {
      const token = await gate.getToken();
      const body = new FormData(form);
      body.delete('mainPhoto');
      body.append('mainPhoto', photo!, photo!.name);
      body.set('turnstileToken', token);

      const response = await fetch(form.dataset.endpoint ?? '/api/list-business/', {
        method: 'POST',
        body,
        headers: { Accept: 'application/json' },
      });
      const payload = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !payload?.ok) {
        if (payload?.error) message = payload.error;
        throw new Error('Submit failed');
      }

      form.hidden = true;
      if (done) {
        done.hidden = false;
        done.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    } catch {
      formError.textContent = message;
      formError.hidden = false;
    } finally {
      status.hidden = true;
      busy = false;
      gate.reset();
      refresh();
    }
  });

  lastCategory = category();
  refresh();
}

onPageLoad(() => {
  document.querySelectorAll<HTMLFormElement>('form[data-list-business-form]').forEach(bind);
});
