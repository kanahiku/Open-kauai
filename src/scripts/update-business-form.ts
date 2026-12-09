import { onPageLoad } from '~/utils/page-load';
import {
  MAX_PHOTO_BYTES,
  MAX_UPLOAD_BYTES,
  readUpdate,
  UPDATE_MAX_PHOTOS,
  validateUpdate,
  type FieldErrors,
} from '~/lib/listing-form';
import { turnstileGate } from '~/scripts/turnstile-gate';
import { fileSizeLabel, shrinkPhoto } from '~/scripts/photo-prep';

const THUMB = 'h-16 w-20 shrink-0 rounded-lg bg-teal-wash object-cover';
const REMOVE =
  'w-fit rounded-pill border border-line bg-white px-3 py-1.5 font-sans text-xs font-semibold text-teal-deep hover:border-teal';

function bind(form: HTMLFormElement) {
  if (form.dataset.bound === 'true') return;
  form.dataset.bound = 'true';

  const root = form.closest<HTMLElement>('[data-update-business]');
  const gate = turnstileGate(form);
  const maxPhotos = Number(form.dataset.maxPhotos ?? UPDATE_MAX_PHOTOS);
  // Each photo gets an equal share of the upload budget.
  const targetBytes = Math.floor(MAX_UPLOAD_BYTES / maxPhotos);

  const submit = form.querySelector<HTMLButtonElement>('[data-submit]');
  const formError = form.querySelector<HTMLElement>('[data-form-error]');
  const status = form.querySelector<HTMLElement>('[data-status]');
  const photoInput = form.querySelector<HTMLInputElement>('[data-photo-input]');
  const photoStatus = form.querySelector<HTMLElement>('[data-photo-status]');
  const list = form.querySelector<HTMLElement>('[data-photo-list]');
  const done = root?.querySelector<HTMLElement>('[data-done]');
  const formErrorText = form.dataset.errorText ?? '';

  if (!submit || !formError || !status || !photoInput || !list) return;

  const touched = new Set<string>();
  let submitted = false;
  let busy = false;
  let photos: { file: File; url: string }[] = [];
  let photoError = '';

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
    const errors = validateUpdate(readUpdate(new FormData(form)));
    if (photoError) errors.photos = photoError;
    render(errors);
    return errors;
  }

  function renderList() {
    list!.replaceChildren(
      ...photos.map((item, index) => {
        const li = document.createElement('li');
        li.className = 'flex items-center gap-3 rounded-xl border border-line bg-white p-2';
        const img = document.createElement('img');
        img.src = item.url;
        img.alt = '';
        img.className = THUMB;
        const text = document.createElement('div');
        text.className = 'flex min-w-0 flex-1 flex-col items-start gap-1.5';
        const name = document.createElement('p');
        name.className = 'w-full truncate font-sans text-xs leading-4 text-ink';
        name.textContent = `${item.file.name} (${fileSizeLabel(item.file.size)})`;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = REMOVE;
        remove.textContent = 'Remove';
        remove.addEventListener('click', () => {
          URL.revokeObjectURL(item.url);
          photos = photos.filter((_, i) => i !== index);
          touched.add('photos');
          renderList();
          refresh();
        });
        text.append(name, remove);
        li.append(img, text);
        return li;
      })
    );
  }

  photoInput.addEventListener('change', async () => {
    const picked = Array.from(photoInput.files ?? []);
    photoInput.value = '';
    touched.add('photos');
    photoError = '';
    if (picked.length === 0) return refresh();

    if (photos.length + picked.length > maxPhotos) {
      photoError = `Add up to ${maxPhotos} photos.`;
      return refresh();
    }

    busy = true;
    submit.disabled = true;
    photoStatus?.removeAttribute('hidden');
    try {
      for (const file of picked) {
        if (file.type !== 'image/jpeg' && file.type !== 'image/png') {
          photoError = 'Photos must be JPG or PNG.';
          continue;
        }
        if (file.size > MAX_PHOTO_BYTES) {
          photoError = 'Each photo must be 10 MB or smaller.';
          continue;
        }
        try {
          const small = await shrinkPhoto(file, targetBytes);
          photos = [...photos, { file: small, url: URL.createObjectURL(small) }];
        } catch {
          photoError = 'We could not use one of these photos. Try a different one.';
        }
      }
    } finally {
      busy = false;
      submit.disabled = false;
      photoStatus?.setAttribute('hidden', '');
      renderList();
      refresh();
    }
  });

  form.addEventListener('input', () => refresh());
  form.addEventListener('change', (event) => {
    const name = (event.target as HTMLElement).getAttribute?.('name');
    if (name) touched.add(name);
    refresh();
  });
  form.addEventListener('focusout', (event) => {
    const name = (event.target as HTMLElement).getAttribute?.('name');
    if (name) touched.add(name);
    refresh();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;

    submitted = true;
    const errors = refresh();
    if (Object.keys(errors).length > 0) {
      form
        .querySelector<HTMLElement>('[data-error]:not([hidden])')
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }

    busy = true;
    submit.disabled = true;
    formError.hidden = true;
    status.hidden = false;

    let message = formErrorText;
    try {
      const token = await gate.getToken();
      const body = new FormData(form);
      body.delete('photos');
      for (const item of photos) body.append('photos', item.file, item.file.name);
      body.set('turnstileToken', token);

      const response = await fetch(form.dataset.endpoint ?? '/api/update-business/', {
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
      submit.disabled = false;
      gate.reset();
    }
  });
}

onPageLoad(() => {
  document.querySelectorAll<HTMLFormElement>('form[data-update-business-form]').forEach(bind);
});
