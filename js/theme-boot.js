// Apply the saved theme before first paint to avoid a flash of the wrong colors.
try {
  var t = localStorage.getItem('sage-theme');
  if (t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.dataset.theme = 'dark';
} catch (e) { /* ignore */ }
