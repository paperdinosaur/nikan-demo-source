export const tourVersion = 1;
const raisedPoseHold = 3060;
const logoHold = 1620;
const reducedLogoHold = 1160;
const splashDecodeBudget = 600;

export function bindOnboarding({ enterFeed, finish, showFingertip }) {
  const dialog = document.querySelector('#onboarding');
  const entry = dialog.querySelector('[data-tour-finish]');
  const hint = dialog.querySelector('[data-tour-enter-hint]');
  const close = dialog.querySelector('[data-close-tour]');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const desktop = matchMedia('(min-width: 830px)');
  const spotlight = document.getElementById('spotlight');
  const cutouts = spotlight.querySelector('#spotlight-mask path');
  const card = spotlight.querySelector('.spotlight-card');
  const title = spotlight.querySelector('h2');
  const copy = spotlight.querySelector('[data-spotlight-copy]');
  const advance = spotlight.querySelector('[data-spotlight-next]');
  const fullscreen = dialog.querySelector('[data-tour-fullscreen]');
  const dock = document.querySelectorAll('.desktop-header, .app-layout, .bottom-nav');
  const profileLink = () => desktop.matches
    ? '.desktop-header [data-nav="profile"]' : '.bottom-nav [data-nav="profile"]';

  function positionSpotlight() {
    if (spotlight.hidden) return;
    const targets = profileLink();
    const boxes = [...document.querySelectorAll(targets)].map(node => node.getBoundingClientRect())
      .filter(box => box.width && box.height && box.bottom > 0 && box.top < innerHeight);
    const paths = boxes.map(box => {
      const left = Math.max(0, box.left - 3), top = Math.max(0, box.top - 3);
      const right = Math.min(innerWidth, box.right + 3), bottom = Math.min(innerHeight, box.bottom + 3);
      const radius = 6;
      return `M${left + radius} ${top}H${right - radius}Q${right} ${top} ${right} ${top + radius}V${bottom - radius}Q${right} ${bottom} ${right - radius} ${bottom}H${left + radius}Q${left} ${bottom} ${left} ${bottom - radius}V${top + radius}Q${left} ${top} ${left + radius} ${top}Z`;
    });
    cutouts.setAttribute('d', paths.join(' '));
    const offset = boxes.length ? !desktop.matches
      ? innerHeight - Math.min(...boxes.map(box => box.top))
      : Math.max(...boxes.map(box => box.bottom)) : 52;
    card.style.setProperty('--spotlight-offset', `${Math.max(14, offset + 12)}px`);
  }

  document.addEventListener('fullscreenchange', positionSpotlight);

  function showProfileSpotlight() {
    spotlight.dataset.step = 'navigation';
    spotlight.hidden = false;
    for (const region of dock) region.inert = true;
    title.textContent = '先刷一刷知乎。';
    copy.textContent = '等会儿记得来这里看看，有个小惊喜。';
    advance.textContent = '结束导览';
    positionSpotlight();
    advance.focus({ preventScroll: true });
  }

  function closeSpotlight() {
    spotlight.hidden = true;
    for (const region of dock) region.inert = false;
    document.querySelector('#screen')?.focus({ preventScroll: true });
  }

  advance.addEventListener('click', closeSpotlight);
  spotlight.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeSpotlight();
    if (event.key === 'Tab') {
      event.preventDefault();
      advance.focus({ preventScroll: true });
    }
  });
  window.addEventListener('resize', positionSpotlight);
  desktop.addEventListener('change', () => {
    positionSpotlight();
    if (!desktop.matches && dialog.open && dialog.dataset.step === 'fullscreen') void playSplash();
  });
  let replay = false;
  let phaseTimer;
  let ready = false;
  let raised = false;
  let run = 0;

  function updateEntry() {
    const available = raised && ready;
    entry.hidden = !available;
    entry.disabled = !available;
    hint.toggleAttribute('hidden', !available);
  }

  function setReady() {
    ready = true;
    updateEntry();
  }

  function showPanel(panel) {
    dialog.dataset.step = panel;
    if (panel.startsWith('context-')) dialog.setAttribute('closedby', 'none');
    else dialog.removeAttribute('closedby');
    for (const part of dialog.querySelectorAll('[data-tour-panel]')) part.hidden = part.dataset.tourPanel !== panel;
    close.hidden = !replay || panel !== 'splash';
    dialog.scrollTop = 0;
    dialog.querySelector('[data-tour-panel]:not([hidden]) [data-context-title]')?.focus({ preventScroll: true });
  }

  function isFullscreen() {
    return Boolean(document.fullscreenElement) ||
      (Math.abs(innerWidth - screen.width) <= 2 && Math.abs(innerHeight - screen.height) <= 2);
  }

  function start(reopening = false) {
    if (dialog.open || !spotlight.hidden) return;
    replay = reopening;
    if (!reopening && desktop.matches && !isFullscreen()) {
      showPanel('fullscreen');
      dialog.showModal();
      (motion.matches ? fullscreen : dialog).focus({ preventScroll: true });
      return;
    }
    dialog.showModal();
    void playSplash();
  }

  async function playSplash() {
    raised = false;
    updateEntry();
    const activeRun = ++run;
    const assets = [];
    for (const image of dialog.querySelectorAll('[data-splash-src]')) {
      if (motion.matches && image.dataset.stage !== 'settle' && !image.matches('.splash-outline')) continue;
      if (!image.hasAttribute('src')) image.src = image.dataset.splashSrc;
      assets.push(image);
    }
    delete dialog.dataset.playIntro;
    showPanel('splash');
    dialog.focus();
    let deadline;
    await Promise.race([
      Promise.allSettled(assets.map(image => image.decode())),
      new Promise(resolve => { deadline = setTimeout(resolve, splashDecodeBudget); }),
    ]);
    clearTimeout(deadline);
    if (!dialog.open || run !== activeRun) return;
    dialog.dataset.playIntro = '';
    phaseTimer = setTimeout(() => {
      raised = true;
      updateEntry();
    }, motion.matches ? 150 : raisedPoseHold);
  }

  function completeEntry(withHint) {
    finish();
    dialog.close();
    if (withHint) showFingertip(replay);
    document.querySelector('#screen')?.focus({ preventScroll: true });
  }

  fullscreen.addEventListener('animationend', event => {
    if (event.animationName === 'fullscreen-confirm-in' && dialog.dataset.step === 'fullscreen') {
      fullscreen.focus({ preventScroll: true });
    }
  });

  dialog.addEventListener('click', event => {
    const panel = dialog.dataset.step;
    if (panel === 'fullscreen' && event.target.closest('[data-tour-fullscreen]')) {
      if (!isFullscreen() && document.fullscreenEnabled) void document.documentElement.requestFullscreen?.().catch(() => {});
      void playSplash();
    } else if (panel === 'splash' && event.target.closest('[data-tour-finish]') && !entry.disabled) {
      showPanel('logo');
      dialog.focus();
      phaseTimer = setTimeout(() => {
        if (enterFeed(replay)) showPanel('context-1');
        else completeEntry(false);
      }, motion.matches ? reducedLogoHold : logoHold);
    } else if (panel.startsWith('context-')) {
      if (event.target.closest('[data-context-next]')) {
        showPanel('context-' + (Number(panel.slice(8)) + 1));
      } else if (event.target.closest('[data-context-enter]') && !dialog.hasAttribute('data-leaving-context')) {
        dialog.setAttribute('data-leaving-context', '');
        phaseTimer = setTimeout(() => completeEntry(true), motion.matches ? 0 : 240);
      }
    } else if (replay && event.target.closest('[data-close-tour]')) dialog.close();
  });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape' && dialog.dataset.step.startsWith('context-')) event.preventDefault();
  });
  dialog.addEventListener('cancel', event => {
    if (!replay || dialog.dataset.step.startsWith('context-')) event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    run += 1;
    clearTimeout(phaseTimer);
    delete dialog.dataset.playIntro;
    dialog.removeAttribute('data-leaving-context');
    dialog.dataset.step = '';
    for (const part of dialog.querySelectorAll('[data-tour-panel]')) part.hidden = true;
  });
  return {
    get active() { return dialog.open || !spotlight.hidden; },
    start,
    setReady,
    showProfileSpotlight,
  };
}
