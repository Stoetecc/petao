import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App.js';
import { ensureLocaleLoaded, getLocale } from './i18n/index.js';
import { reloadOnceForChunkError } from './lib/lazy-retry.js';

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  reloadOnceForChunkError();
});

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // SW registration failure is non-fatal
    });
  });
}

async function bootstrap() {
  const initialLocale = getLocale();
  if (initialLocale !== 'es') {
    await ensureLocaleLoaded(initialLocale);
  }
  document.documentElement.lang = initialLocale;

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}

void bootstrap();
