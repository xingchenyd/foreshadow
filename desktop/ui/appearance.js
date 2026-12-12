'use strict';

// Restore the palette before first paint. No desktop bridge or remote assets needed.
(() => {
  const key = 'foreshadow.uiTheme';
  const root = document.documentElement;
  root.dataset.theme = 'dark';
  try {
    if (localStorage.getItem(key) === 'light') root.dataset.theme = 'light';
  } catch { /* use default */ }

  document.addEventListener('DOMContentLoaded', () => {
    const button = document.getElementById('themeToggle');
    function label() {
      const name = root.dataset.theme === 'dark' ? '切换到浅色主题' : '切换到深色主题';
      button.title = t(name);
      button.setAttribute('aria-label', button.title);
    }
    button.addEventListener('click', () => {
      root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
      try { localStorage.setItem(key, root.dataset.theme); } catch { /* session only */ }
      label();
    });
    document.addEventListener('ui-language-changed', label);
    label();
  });
})();
