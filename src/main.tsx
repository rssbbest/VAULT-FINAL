import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Apply the saved (or system-default) theme to <html> before React renders,
// so there's no flash of the wrong theme on first paint.
(function initTheme() {
  try {
    const saved = localStorage.getItem('vault-theme');
    if (saved === 'dark' || saved === 'light') {
      document.documentElement.setAttribute('data-theme', saved);
    }
    // If nothing saved yet, leave [data-theme] unset — CSS falls back to
    // the OS `prefers-color-scheme` media query automatically.
  } catch {
    // localStorage unavailable (e.g. private browsing) — fall back to OS preference.
  }
})();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);