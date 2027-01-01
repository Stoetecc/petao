const RAW_BUILD_ID = '__PETAO_BUILD_ID__';
const BUILD_ID = RAW_BUILD_ID.startsWith('__PETAO_') ? 'dev-v1' : RAW_BUILD_ID;
const STATIC_CACHE = `petao-static-${BUILD_ID}`;
const API_CACHE = 'petao-api-v1';

const SHELL_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-192.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png',
];
const PRECACHE_ASSETS = /* __PETAO_PRECACHE_ASSETS__ */ [];

const NAVIGATE_TIMEOUT_MS = 3000;
const AUTH_TIMEOUT_MS = 2500;
const SWR_REVALIDATE_COOLDOWN_MS = 5000;

const inFlightRevalidations = new Map();
const revalidationCooldownUntil = new Map();

function normalizeJsonTextForDiff(text) {
  if (typeof text !== 'string' || !text.includes('"computedMs"')) return text;
  try {
    const parsed = JSON.parse(text);
    return JSON.stringify(parsed, (key, value) => (key === 'computedMs' ? undefined : value));
  } catch {
    return text;
  }
}

function isCacheableStaticResponse(response) {
  if (!response || !response.ok) return false;
  const contentType = response.headers.get('content-type') || '';
  return !contentType.includes('text/html');
}

function isJsonResponse(response) {
  if (!response || !response.ok) return false;
  const contentType = response.headers.get('content-type') || '';
  return contentType.includes('application/json');
}

function isSwrApiPath(pathname) {
  if (
    pathname === '/api/fitness/overview' ||
    pathname === '/api/fitness/health-telemetry' ||
    pathname === '/api/fitness/body-telemetry' ||
    pathname === '/api/fitness/cardio-overview' ||
    pathname === '/api/fitness/routines' ||
    pathname === '/api/fitness/routine-audit' ||
    pathname === '/api/fitness/banner' ||
    pathname === '/api/fitness/body-metrics' ||
    pathname === '/api/fitness/health-logs' ||
    pathname === '/api/settings' ||
    pathname === '/api/checkins' ||
    pathname.startsWith('/api/checkins/') ||
    pathname === '/api/health-coach/pre-workout' ||
    pathname === '/api/health-coach/playbook' ||
    pathname === '/api/health-coach/analytics' ||
    pathname === '/api/wrapped' ||
    /^\/api\/wrapped\/\d{4}$/.test(pathname)
  ) {
    return true;
  }
  if (
    pathname === '/api/fitness/exercises' ||
    pathname.startsWith('/api/fitness/exercises/') ||
    pathname === '/api/fitness/workouts' ||
    (pathname.startsWith('/api/fitness/workouts/') &&
      !pathname.endsWith('/soundtrack') &&
      !pathname.endsWith('/telemetry') &&
      !pathname.endsWith('/gpx') &&
      !pathname.endsWith('/tcx')) ||
    pathname === '/api/health-coach/runs' ||
    pathname.startsWith('/api/health-coach/runs/')
  ) {
    return true;
  }
  return false;
}

function isLongRunningApiMutation(pathname) {
  return (
    pathname === '/api/health-coach/pre-workout/generate' ||
    pathname === '/api/health-coach/routine-advisor' ||
    pathname === '/api/health-coach/generate' ||
    /^\/api\/health-coach\/post-workout\/\d+\/generate$/.test(pathname) ||
    pathname.startsWith('/api/health-coach/chat/') ||
    /^\/api\/wrapped\/[^/]+\/generate$/.test(pathname) ||
    /^\/api\/wrapped\/[^/]+\/regenerate-profile$/.test(pathname) ||
    /^\/api\/wrapped\/[^/]+\/reroll-character$/.test(pathname)
  );
}

function offlineText(request, kind) {
  const isEn = request && request.headers && request.headers.get('X-Petao-Locale') === 'en';
  if (kind === 'no_cache') {
    return isEn
      ? 'Offline and no local cached data'
      : 'Sin conexión y sin datos en caché local';
  }
  return isEn ? 'Offline' : 'Sin conexión';
}

function fetchWithTimeout(request, timeoutMs) {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(request, { signal: controller.signal }).finally(() => {
    clearTimeout(timerId);
  });
}

async function notifyWindowClients(payload) {
  if (!self.clients || typeof self.clients.matchAll !== 'function') return;
  const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clientList) {
    client.postMessage(payload);
  }
}

let apiCacheGeneration = 0;

function bumpApiCacheGeneration() {
  apiCacheGeneration += 1;
}

async function invalidateApiDataCache(onlySettings = false) {
  bumpApiCacheGeneration();
  revalidationCooldownUntil.clear();
  const cache = await caches.open(API_CACHE);
  const keys = await cache.keys();
  await Promise.all(
    keys
      .filter((req) => {
        const pathname = new URL(req.url).pathname;
        if (onlySettings) return pathname === '/api/settings';
        return pathname !== '/api/auth/status';
      })
      .map((req) => cache.delete(req))
  );
}

self.addEventListener('install', (event) => {
  const urls = Array.from(new Set([...SHELL_ASSETS, ...PRECACHE_ASSETS]));
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) =>
        Promise.all(
          urls.map(async (url) => {
            try {
              const fullUrl = new URL(url, self.location.origin).toString();
              const req =
                url === '/' || url === '/manifest.webmanifest'
                  ? new Request(fullUrl, { cache: 'reload' })
                  : fullUrl;
              const response = await fetch(req);
              if (response && response.ok) {
                await cache.put(url, response);
              }
            } catch {
              // Ignorar fallos puntuales de precache para no bloquear la instalación
            }
          })
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== STATIC_CACHE && key !== API_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'CLEAR_API_CACHE') {
    bumpApiCacheGeneration();
    revalidationCooldownUntil.clear();
    event.waitUntil(
      caches.delete(API_CACHE).finally(() => {
        event.ports?.[0]?.postMessage({ ok: true });
      })
    );
  } else if (data.type === 'INVALIDATE_API_DATA_CACHE') {
    event.waitUntil(
      invalidateApiDataCache().finally(() => {
        event.ports?.[0]?.postMessage({ ok: true });
      })
    );
  } else if (data.type === 'SKIP_WAITING') {
    event.waitUntil(self.skipWaiting());
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  // Mutaciones API: invalidar caché de lectura al completar, sin atrapar fallos de red
  if (request.method !== 'GET' && url.pathname.startsWith('/api/')) {
    if (isLongRunningApiMutation(url.pathname) || url.pathname === '/api/v1/live-workout') {
      return;
    }
    event.respondWith(
      fetch(request).then(async (response) => {
        if (response.status === 401 && url.pathname !== '/api/auth/login' && url.pathname !== '/api/auth/setup') {
          bumpApiCacheGeneration();
          revalidationCooldownUntil.clear();
          await caches.delete(API_CACHE);
          await notifyWindowClients({ type: 'PETAO_AUTH_EXPIRED' });
          return response;
        }
        if (response.ok) {
          if (url.pathname === '/api/auth/logout') {
            bumpApiCacheGeneration();
            revalidationCooldownUntil.clear();
            await caches.delete(API_CACHE);
          } else if (
            url.pathname === '/api/settings' &&
            request.headers.get('X-Petao-Mutation-Kind') === 'view-prefs'
          ) {
            await invalidateApiDataCache(true);
          } else {
            await invalidateApiDataCache(false);
          }
        }
        return response;
      })
    );
    return;
  }

  if (request.method !== 'GET') return;

  // Estado de autenticación: Network-First con timeout corto y fallback en caché
  if (url.pathname === '/api/auth/status') {
    event.respondWith(
      fetchWithTimeout(request, AUTH_TIMEOUT_MS)
        .then(async (response) => {
          if (isJsonResponse(response)) {
            const copy = response.clone();
            try {
              const data = await response.clone().json();
              if (data && data.authenticated === true) {
                const cache = await caches.open(API_CACHE);
                await cache.put(request, copy);
              } else if (data && data.authenticated === false) {
                revalidationCooldownUntil.clear();
                await caches.delete(API_CACHE);
              }
            } catch {
              // Ignorar errores al inspeccionar JSON
            }
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(API_CACHE);
          const cached = await cache.match(request);
          return (
            cached ||
            new Response(JSON.stringify({ error: offlineText(request, 'offline') }), {
              status: 503,
              headers: { 'Content-Type': 'application/json; charset=utf-8' },
            })
          );
        })
    );
    return;
  }

  // Lecturas API esenciales con Stale-While-Revalidate
  if (isSwrApiPath(url.pathname)) {
    const bypassSw = request.headers.get('X-Petao-Bypass-Sw') === '1';
    const cacheKey = url.href;

    const revalidateAndStore = (oldTextPromise, isBackground = false) => {
      if (isBackground && inFlightRevalidations.has(cacheKey)) {
        return inFlightRevalidations.get(cacheKey);
      }

      const startGeneration = apiCacheGeneration;
      const work = (async () => {
        const response = await fetch(request);
        if (response.status === 401) {
          bumpApiCacheGeneration();
          revalidationCooldownUntil.clear();
          await caches.delete(API_CACHE);
          await notifyWindowClients({ type: 'PETAO_AUTH_EXPIRED' });
          return response;
        }
        if (isJsonResponse(response) && startGeneration === apiCacheGeneration) {
          const cacheCopy = response.clone();
          const newText = await response.clone().text().catch(() => null);
          const oldText = oldTextPromise ? await oldTextPromise : null;
          if (startGeneration !== apiCacheGeneration) {
            return response;
          }
          const cache = await caches.open(API_CACHE);
          await cache.put(request, cacheCopy);
          if (isBackground) {
            revalidationCooldownUntil.set(cacheKey, Date.now() + SWR_REVALIDATE_COOLDOWN_MS);
            if (
              oldText !== null &&
              newText !== null &&
              normalizeJsonTextForDiff(newText) !== normalizeJsonTextForDiff(oldText)
            ) {
              await notifyWindowClients({
                type: 'PETAO_API_REVALIDATED',
                pathname: url.pathname,
                url: url.pathname + url.search,
              });
            }
          }
        }
        return response;
      })();

      if (!isBackground) {
        return work;
      }

      const tracked = work.finally(() => {
        if (inFlightRevalidations.get(cacheKey) === tracked) {
          inFlightRevalidations.delete(cacheKey);
        }
      });
      inFlightRevalidations.set(cacheKey, tracked);
      return tracked;
    };

    if (bypassSw) {
      revalidationCooldownUntil.delete(cacheKey);
      event.respondWith(
        revalidateAndStore(null, false).catch(
          () =>
            new Response(JSON.stringify({ error: offlineText(request, 'offline') }), {
              status: 503,
              headers: { 'Content-Type': 'application/json; charset=utf-8' },
            })
        )
      );
      return;
    }

    event.respondWith(
      caches.open(API_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) {
          const cooldownUntil = revalidationCooldownUntil.get(cacheKey) || 0;
          if (Date.now() >= cooldownUntil) {
            const oldTextPromise = cached.clone().text().catch(() => null);
            event.waitUntil(revalidateAndStore(oldTextPromise, true).catch(() => {}));
          }
          return cached;
        }
        try {
          return await revalidateAndStore(null, false);
        } catch {
          return new Response(
            JSON.stringify({ error: offlineText(request, 'no_cache') }),
            {
              status: 503,
              headers: { 'Content-Type': 'application/json; charset=utf-8' },
            }
          );
        }
      })
    );
    return;
  }

  // Otras rutas API (SSE, healthcheck, backups, sync, etc.) no se cachean
  if (url.pathname.startsWith('/api/')) {
    return;
  }

  // Bundles versionados de Vite: Cache-First en STATIC_CACHE
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const response = await fetch(request);
          if (isCacheableStaticResponse(response)) {
            await cache.put(request, response.clone());
          }
          return response;
        } catch {
          return new Response('', { status: 503 });
        }
      })
    );
    return;
  }

  // Navegación SPA y manifest: Network-First con timeout y fallback offline
  if (request.mode === 'navigate' || url.pathname === '/manifest.webmanifest') {
    const fallbackUrl = request.mode === 'navigate' ? '/' : '/manifest.webmanifest';
    event.respondWith(
      fetchWithTimeout(request, NAVIGATE_TIMEOUT_MS)
        .then(async (response) => {
          if (response.ok) {
            const cache = await caches.open(STATIC_CACHE);
            await cache.put(request, response.clone());
            if (request.mode === 'navigate' && url.pathname === '/') {
              await cache.put('/', response.clone());
            }
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(STATIC_CACHE);
          const cached = (await cache.match(request)) || (await cache.match(fallbackUrl));
          return (
            cached ||
            new Response(offlineText(request, 'offline'), {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            })
          );
        })
    );
    return;
  }

  // Resto de recursos estáticos raíz (iconos, etc.): Stale-While-Revalidate
  event.respondWith(
    caches.open(STATIC_CACHE).then(async (cache) => {
      const cached = await cache.match(request);
      if (cached) {
        event.waitUntil(
          fetch(request)
            .then((response) => {
              if (isCacheableStaticResponse(response)) {
                return cache.put(request, response.clone());
              }
              return undefined;
            })
            .catch(() => {})
        );
        return cached;
      }

      try {
        const response = await fetch(request);
        if (isCacheableStaticResponse(response)) {
          await cache.put(request, response.clone());
        }
        return response;
      } catch {
        return new Response('', { status: 503 });
      }
    })
  );
});
