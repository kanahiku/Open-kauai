/**
 * Cloudflare Turnstile for a business form. Loads the widget when the visitor first touches the form, in
 * `interaction-only` mode: the check runs by itself and the widget only shows if Cloudflare needs a click.
 * The form's `data-turnstile-sitekey` and `data-turnstile-action` attributes set the widget up.
 */

interface TurnstileApi {
  render: (el: HTMLElement, options: Record<string, unknown>) => string;
  reset: (widgetId: string) => void;
  getResponse: (widgetId: string) => string | undefined;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
/** How long a submit waits for the spam check before it gives up. */
const TOKEN_WAIT_MS = 20000;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);

  return new Promise((resolve, reject) => {
    const ready = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile failed to load')));
    const fail = () => reject(new Error('Turnstile failed to load'));

    const existing = document.querySelector<HTMLScriptElement>('script[data-turnstile-api]');
    if (existing) {
      existing.addEventListener('load', ready, { once: true });
      existing.addEventListener('error', fail, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = TURNSTILE_SRC;
    script.async = true;
    script.dataset.turnstileApi = 'true';
    script.addEventListener('load', ready, { once: true });
    script.addEventListener('error', fail, { once: true });
    document.head.appendChild(script);
  });
}

/** Attaches the spam check to a form. Call once per form. Returns the token getter and the reset. */
export function turnstileGate(form: HTMLFormElement): {
  getToken: () => Promise<string>;
  reset: () => void;
} {
  const slot = form.querySelector<HTMLElement>('[data-turnstile]');
  const sitekey = form.dataset.turnstileSitekey ?? '';
  const action = form.dataset.turnstileAction || undefined;
  let widget: Promise<{ api: TurnstileApi; id: string }> | undefined;

  /** Renders the widget once per form. A failed load is dropped so the next try starts again. */
  const ensureWidget = () => {
    if (!slot || !sitekey) return Promise.reject(new Error('Spam check is not configured'));
    widget ??= loadTurnstile()
      .then((api) => ({
        api,
        id: api.render(slot, { sitekey, action, appearance: 'interaction-only', 'refresh-expired': 'auto' }),
      }))
      .catch((error: unknown) => {
        widget = undefined;
        throw error;
      });
    return widget;
  };

  const getToken = async () => {
    const { api, id } = await ensureWidget();
    const deadline = Date.now() + TOKEN_WAIT_MS;
    while (Date.now() < deadline) {
      const token = api.getResponse(id);
      if (token) return token;
      await new Promise((done) => setTimeout(done, 150));
    }
    throw new Error('Spam check timed out');
  };

  // Start the check as soon as the visitor touches the form, so it is ready by the time they press send.
  const warmUp = () => void ensureWidget().catch(() => undefined);
  form.addEventListener('focusin', warmUp, { once: true });
  form.addEventListener('pointerdown', warmUp, { once: true });

  const reset = () => {
    // A Turnstile token works once. Get a fresh one so the visitor can send again.
    void widget?.then(({ api, id }) => api.reset(id)).catch(() => undefined);
  };

  return { getToken, reset };
}
