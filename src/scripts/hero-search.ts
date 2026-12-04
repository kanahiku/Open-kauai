/**
 * Home hero search: the placeholder example ("..., like \u201ckayak Kapa\u02bba\u201d") is too long for a
 * phone, so on a narrow screen the input shows only the part before it.
 */
const WIDE = window.matchMedia('(min-width: 768px)');

function apply() {
  document.querySelectorAll<HTMLInputElement>('input[data-placeholder-short]').forEach((input) => {
    input.dataset.placeholderLong ??= input.placeholder;
    input.placeholder = WIDE.matches ? input.dataset.placeholderLong : (input.dataset.placeholderShort ?? '');
  });
}

document.addEventListener('astro:page-load', apply);
WIDE.addEventListener('change', apply);
apply();
