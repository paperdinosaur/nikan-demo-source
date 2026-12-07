export const tourVersion = 1;
const openingHold = 3650;

async function loadTourFont() {
  const { default: encoded } = await import('./brand/tour-serif.mjs');
  const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
  const font = new FontFace('Tour Serif', bytes, { display: 'swap' });
  document.fonts.add(font);
  await font.load();
}

export function bindOnboarding({ drawPreview, enterFeed, finish }) {
  const dialog = document.querySelector('#onboarding');
  const preview = dialog.querySelector('[data-tour-preview]');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let replay = false;
  let splashTimer;
  let tourFont;

  function showPanel(panel) {
    dialog.dataset.step = panel;
    for (const part of dialog.querySelectorAll('[data-tour-panel]')) part.hidden = part.dataset.tourPanel !== panel;
    dialog.querySelector('[data-close-tour]').hidden = !replay;
    dialog.querySelector('[data-tour-panel="' + panel + '"] .tour-primary')?.focus();
  }

  function start(reopening = false) {
    if (dialog.open) return;
    replay = reopening;
    tourFont ??= loadTourFont().catch(() => {});
    showPanel('splash');
    dialog.showModal();
    dialog.focus();
    splashTimer = setTimeout(() => showPanel('welcome'), motion.matches ? 1400 : openingHold);
  }

  dialog.addEventListener('click', event => {
    if (event.target.closest('[data-tour-next]')) {
      drawPreview(preview);
      showPanel('gesture');
    } else if (event.target.closest('[data-tour-finish]')) {
      finish();
      enterFeed();
      window.scrollTo({ top: 0, behavior: 'instant' });
      dialog.close();
      document.querySelector('#screen')?.focus({ preventScroll: true });
    } else if (replay && event.target.closest('[data-close-tour]')) dialog.close();
  });
  dialog.addEventListener('cancel', event => { if (!replay) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    clearTimeout(splashTimer);
    preview.replaceChildren();
    dialog.dataset.step = '';
    for (const part of dialog.querySelectorAll('[data-tour-panel]')) part.hidden = true;
  });
  return {
    get active() { return dialog.open; },
    start,
  };
}
