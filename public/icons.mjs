const nativeIcons = new Set([
  'comment', 'agree', 'disagree', 'star', 'share', 'more', 'headphones', 'search',
  'menu', 'back', 'close', 'invite', 'write', 'authorMore',
]);

const strokes = {
  dialog: '<rect x="3" y="3" width="18" height="15" rx="5"/><path d="m8 18-2 3v-3"/><path d="M8 10h.01M12 10h.01M16 10h.01" stroke-width="2.6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  bell: '<path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 8h18c0-1-3-1-3-8M10 21h4"/>',
  person: '<circle cx="12" cy="8" r="3.5"/><path d="M4 21v-2a7 7 0 0 1 7-7h2a7 7 0 0 1 7 7v2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19"/>',
  moon: '<path d="M20.5 15a8.5 8.5 0 1 1-11.4-11.5A8 8 0 0 0 20.5 15Z"/>',
  refresh: '<path d="M20 8a8 8 0 1 0 .5 7M20 3v5h-5"/>',
  up: '<path d="m5 14 7-7 7 7M12 7v12"/>',
  book: '<path d="M12 6v15M3 4h4a5 5 0 0 1 5 2 5 5 0 0 1 5-2h4v15h-4a6 6 0 0 0-5 2 6 6 0 0 0-5-2H3Z"/>',
  saved: '<path d="M6 4h12v17l-6-4-6 4z"/>',
  task: '<rect x="5" y="5" width="14" height="16" rx="2"/><path d="M9 5V3h6v2M8.5 13l2 2 4.5-4.5"/>',
  time: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 1.8"/>',
  newChat: '<path d="M11 4a8 8 0 1 0 8.5 7.8M16 5h6M19 2v6M8 12h.01M12 12h.01" stroke-linecap="round"/>',
  support: '<path d="M4 13v-2a8 8 0 0 1 16 0v4m-16-2H3v3h3v-3H4m16 0h1v4h-3v-4h2m0 4a3 3 0 0 1-3 3h-2"/>',
  voice: '<circle cx="12" cy="12" r="9"/><path d="M8 10.5v3m4-5.5v8m4-5.5v3"/>',
  bulb: '<path d="M9 18h6m-5 3h4m-5-6c0-2-3-3.5-3-6a6 6 0 1 1 12 0c0 2.5-3 4-3 6z"/>',
  send: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
};

export function drawIcons(root) {
  const icons = root.querySelectorAll('[data-icon]');
  for (const node of icons) {
    const name = node.dataset.icon;
    if (nativeIcons.has(name)) {
      if (!node.querySelector(':scope > .native-icon')) {
        node.insertAdjacentHTML('afterbegin', '<span class="icon native-icon" aria-hidden="true"></span>');
      }
      continue;
    }
    const icon = strokes[name];
    if (!icon) continue;
    node.querySelector(':scope > .icon')?.remove();
    node.insertAdjacentHTML('afterbegin', `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icon}</svg>`);
  }
}

export function iconButton(name, icon, attributes = '') {
  return `<button class="icon-button" type="button" aria-label="${name}" title="${name}" data-icon="${icon}" ${attributes}></button>`;
}
