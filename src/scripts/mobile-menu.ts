/**
 * Mobile menu: a full-screen panel opened by the hamburger button in the header.
 *
 * The listeners sit on `document`, so they keep working after a client-side page switch replaces
 * the header. The panel is closed again on every switch.
 */
const OPEN_BUTTON = '[data-menu-open-button]';
const PANEL = '[data-menu-panel]';
const DESKTOP = '(min-width: 1024px)';

function setOpen(open: boolean) {
  const panel = document.querySelector<HTMLElement>(PANEL);
  if (!panel) return;
  panel.dataset.open = String(open);
  document.documentElement.classList.toggle('overflow-hidden', open);
  const opener = document.querySelector<HTMLElement>(OPEN_BUTTON);
  opener?.setAttribute('aria-expanded', String(open));
  if (open) panel.querySelector<HTMLElement>('[data-menu-close]')?.focus();
  else if (panel.contains(document.activeElement)) opener?.focus();
}

document.addEventListener('click', (event) => {
  const target = event.target as Element;
  if (target.closest(OPEN_BUTTON)) setOpen(true);
  else if (target.closest('[data-menu-close]') || target.closest(`${PANEL} a`)) setOpen(false);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') setOpen(false);
});

window.matchMedia(DESKTOP).addEventListener('change', (event) => {
  if (event.matches) setOpen(false);
});

document.addEventListener('astro:after-swap', () => setOpen(false));
