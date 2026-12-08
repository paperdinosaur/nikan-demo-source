// Set the saved theme before the first stylesheet is painted.
try {
  const saved = JSON.parse(localStorage.getItem('zhihu-s3-formal-guest-v1'));
  if (saved?.ui?.theme === 'dark') document.documentElement.dataset.theme = 'dark';
} catch {
  // A new tab still starts in the light theme when local storage is unavailable.
}
