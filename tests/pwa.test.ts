import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import {
  collectDistAssetUrls,
  injectPrecacheIntoDistSw,
} from '../src/server/utils/sw-build.js';

const PUBLIC_DIR = path.resolve(process.cwd(), 'public');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const tempDirs: string[] = [];

function createStaticTestContext(clientDistDir: string = PUBLIC_DIR): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-pwa-'));
  tempDirs.push(dir);
  return createPetaoApp({
    clientDistDir,
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: '',
      isProduction: false,
    },
  });
}

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  expect(buf.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
  expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

interface WebManifest {
  id?: string;
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  icons: ManifestIcon[];
}

interface SwSandboxHarness {
  cacheStore: Map<string, Map<string, Response>>;
  postedMessages: unknown[];
  getSkipWaitingCalls: () => number;
  dispatchInstall: () => Promise<void>;
  dispatchActivate: () => Promise<void>;
  dispatchFetch: (request: Request) => Promise<Response | undefined>;
  dispatchMessage: (data: unknown) => Promise<void>;
}

function createSwSandbox(
  swSource: string,
  fetchHandler: (req: Request) => Promise<Response>
): SwSandboxHarness {
  const cacheStore = new Map<string, Map<string, Response>>();
  const postedMessages: unknown[] = [];
  const listeners = new Map<string, Array<(event: unknown) => void>>();

  const toKey = (input: Request | string): string => {
    const url = typeof input === 'string' ? input : input.url;
    const parsed = new URL(url, 'https://petao.example.com');
    return parsed.pathname + parsed.search;
  };

  const caches = {
    async open(name: string) {
      let bucket = cacheStore.get(name);
      if (!bucket) {
        bucket = new Map<string, Response>();
        cacheStore.set(name, bucket);
      }
      return {
        async put(req: Request | string, res: Response) {
          bucket!.set(toKey(req), res.clone());
        },
        async match(req: Request | string) {
          const hit = bucket!.get(toKey(req));
          return hit ? hit.clone() : undefined;
        },
        async keys() {
          return Array.from(bucket!.keys()).map(
            (key) => new Request(`https://petao.example.com${key}`)
          );
        },
        async delete(req: Request | string) {
          return bucket!.delete(toKey(req));
        },
      };
    },
    async keys() {
      return Array.from(cacheStore.keys());
    },
    async delete(name: string) {
      return cacheStore.delete(name);
    },
    async match(req: Request | string) {
      const key = toKey(req);
      for (const bucket of cacheStore.values()) {
        const hit = bucket.get(key);
        if (hit) return hit.clone();
      }
      return undefined;
    },
  };

  let skipWaitingCalls = 0;

  const selfObj = {
    location: new URL('https://petao.example.com/sw.js'),
    skipWaiting: async () => {
      skipWaitingCalls += 1;
    },
    clients: {
      claim: async () => {},
      matchAll: async () => [
        {
          postMessage: (msg: unknown) => {
            postedMessages.push(msg);
          },
        },
      ],
    },
    addEventListener(type: string, fn: (event: unknown) => void) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
  };

  const SandboxRequest = function (input: Request | string, init?: RequestInit) {
    const resolved =
      typeof input === 'string'
        ? new URL(input, 'https://petao.example.com').toString()
        : input;
    if (init && 'cache' in init) {
      const { cache: _ignored, ...rest } = init;
      return new Request(resolved, rest);
    }
    return new Request(resolved, init);
  } as unknown as typeof Request;

  const sandbox = {
    self: selfObj,
    caches,
    fetch: (input: Request | string, init?: RequestInit) => {
      if (input instanceof Request) {
        return fetchHandler(init ? new SandboxRequest(input.url, init) : input);
      }
      return fetchHandler(
        new SandboxRequest(new URL(input, 'https://petao.example.com').toString(), init)
      );
    },
    Request: SandboxRequest,
    Response,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
  };

  vm.runInNewContext(swSource, sandbox);

  const runExtendable = async (type: string, extra: Record<string, unknown> = {}) => {
    const waiters: Array<Promise<unknown>> = [];
    const handlers = listeners.get(type) ?? [];
    for (const h of handlers) {
      h({
        ...extra,
        waitUntil: (p: Promise<unknown>) => {
          waiters.push(Promise.resolve(p));
        },
      });
    }
    await Promise.all(waiters);
  };

  return {
    cacheStore,
    postedMessages,
    getSkipWaitingCalls: () => skipWaitingCalls,
    dispatchInstall: () => runExtendable('install'),
    dispatchActivate: () => runExtendable('activate'),
    dispatchMessage: (data: unknown) => runExtendable('message', { data }),
    dispatchFetch: async (request: Request) => {
      let responded: Promise<Response> | null = null;
      const waiters: Array<Promise<unknown>> = [];
      const handlers = listeners.get('fetch') ?? [];
      for (const h of handlers) {
        h({
          request,
          respondWith: (p: Promise<Response> | Response) => {
            responded = Promise.resolve(p);
          },
          waitUntil: (p: Promise<unknown>) => {
            waiters.push(Promise.resolve(p));
          },
        });
      }
      const res = responded ? await responded : undefined;
      await Promise.all(waiters);
      return res;
    },
  };
}

describe('PWA assets, manifest, precache build & service worker', () => {
  it('provides a Chrome-installable manifest with valid PNG icons', () => {
    const raw = fs.readFileSync(path.join(PUBLIC_DIR, 'manifest.webmanifest'), 'utf-8');
    const manifest = JSON.parse(raw) as WebManifest;

    expect(manifest.id).toBe('/');
    expect(manifest.name).toBeTruthy();
    expect(manifest.short_name).toBeTruthy();
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');

    const purposes = manifest.icons.map((icon) => icon.purpose ?? 'any');
    expect(purposes.every((p) => p !== 'any maskable')).toBe(true);

    const required = [
      { sizes: '192x192', purpose: 'any' },
      { sizes: '512x512', purpose: 'any' },
      { sizes: '192x192', purpose: 'maskable' },
      { sizes: '512x512', purpose: 'maskable' },
    ];

    for (const req of required) {
      const match = manifest.icons.find(
        (icon) => icon.type === 'image/png' && icon.sizes === req.sizes && icon.purpose === req.purpose
      );
      expect(match).toBeDefined();
      const rel = match!.src.replace(/^\//, '');
      const iconPath = path.join(PUBLIC_DIR, rel);
      expect(fs.existsSync(iconPath)).toBe(true);
      const [expectedW, expectedH] = req.sizes.split('x').map(Number);
      expect(readPngDimensions(iconPath)).toEqual({ width: expectedW, height: expectedH });
    }

    const appleTouchPath = path.join(PUBLIC_DIR, 'apple-touch-icon.png');
    expect(fs.existsSync(appleTouchPath)).toBe(true);
    expect(readPngDimensions(appleTouchPath)).toEqual({ width: 180, height: 180 });
  });

  it('serves manifest, service worker, and PNG icons with proper headers', async () => {
    const ctx = createStaticTestContext();
    try {
      const manifestRes = await ctx.app.request('/manifest.webmanifest');
      expect(manifestRes.status).toBe(200);
      expect(manifestRes.headers.get('content-type')).toBe('application/manifest+json; charset=utf-8');
      expect(manifestRes.headers.get('cache-control')).toBe('no-cache');

      const swRes = await ctx.app.request('/sw.js');
      expect(swRes.status).toBe(200);
      expect(swRes.headers.get('content-type')).toBe('application/javascript; charset=utf-8');
      expect(swRes.headers.get('cache-control')).toBe('no-cache');

      const icon192Res = await ctx.app.request('/icon-192.png');
      expect(icon192Res.status).toBe(200);
      expect(icon192Res.headers.get('content-type')).toBe('image/png');

      const icon512Res = await ctx.app.request('/icon-512.png');
      expect(icon512Res.status).toBe(200);
      expect(icon512Res.headers.get('content-type')).toBe('image/png');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('returns 404 instead of SPA index.html for missing hashed assets and files with extensions', async () => {
    const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-dist-'));
    tempDirs.push(distDir);
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>Petao</body></html>');

    const ctx = createStaticTestContext(distDir);
    try {
      const missingChunkRes = await ctx.app.request('/assets/FitnessPage-oldhash.js');
      expect(missingChunkRes.status).toBe(404);
      expect(missingChunkRes.headers.get('cache-control')).toBe('no-store');
      expect(missingChunkRes.headers.get('content-type')).not.toContain('text/html');

      const missingFileRes = await ctx.app.request('/missing-file.png');
      expect(missingFileRes.status).toBe(404);
      expect(missingFileRes.headers.get('cache-control')).toBe('no-store');

      const spaRouteRes = await ctx.app.request('/routines');
      expect(spaRouteRes.status).toBe(200);
      expect(spaRouteRes.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(spaRouteRes.headers.get('cache-control')).toBe('no-cache');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('injects buildId and Vite /assets/ bundles into dist sw.js while excluding sourcemaps', () => {
    const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-sw-build-'));
    tempDirs.push(distDir);
    fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html></html>');
    fs.writeFileSync(path.join(distDir, 'assets', 'index-abc123.js'), 'console.log(1);');
    fs.writeFileSync(path.join(distDir, 'assets', 'SessionsPage-def456.js'), 'console.log(2);');
    fs.writeFileSync(path.join(distDir, 'assets', 'index-7890.css'), 'body{}');
    fs.writeFileSync(path.join(distDir, 'assets', 'index-abc123.js.map'), '{}');
    fs.copyFileSync(path.join(PUBLIC_DIR, 'sw.js'), path.join(distDir, 'sw.js'));

    const assets = collectDistAssetUrls(distDir);
    expect(assets).toEqual([
      '/assets/index-7890.css',
      '/assets/index-abc123.js',
      '/assets/SessionsPage-def456.js',
    ]);

    const first = injectPrecacheIntoDistSw(distDir, '1.2.5');
    expect(first.buildId).toMatch(/^[a-f0-9]{12}$/);
    const renderedSw = fs.readFileSync(path.join(distDir, 'sw.js'), 'utf-8');
    expect(renderedSw).not.toContain('__PETAO_BUILD_ID__');
    expect(renderedSw).not.toContain('__PETAO_PRECACHE_ASSETS__');
    expect(renderedSw).toContain('/assets/SessionsPage-def456.js');

    // Al cambiar un chunk hash debe cambiar el buildId
    fs.unlinkSync(path.join(distDir, 'assets', 'SessionsPage-def456.js'));
    fs.writeFileSync(path.join(distDir, 'assets', 'SessionsPage-newhash.js'), 'console.log(3);');
    fs.copyFileSync(path.join(PUBLIC_DIR, 'sw.js'), path.join(distDir, 'sw.js'));
    const second = injectPrecacheIntoDistSw(distDir, '1.2.5');
    expect(second.buildId).not.toBe(first.buildId);
  });

  it('precaches /assets/, serves offline SWR API reads, invalidates on mutations, and cleans old caches', async () => {
    const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-sw-vm-'));
    tempDirs.push(distDir);
    fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>Petao</body></html>');
    fs.writeFileSync(path.join(distDir, 'assets', 'SessionsPage-def456.js'), 'export const ok = true;');
    fs.copyFileSync(path.join(PUBLIC_DIR, 'sw.js'), path.join(distDir, 'sw.js'));

    const { buildId } = injectPrecacheIntoDistSw(distDir, '1.2.5');
    const swSource = fs.readFileSync(path.join(distDir, 'sw.js'), 'utf-8');

    let isOnline = true;
    let serverOverviewVersion = 1;

    const harness = createSwSandbox(swSource, async (req) => {
      if (!isOnline) {
        throw new TypeError('Failed to fetch');
      }
      const pathname = new URL(req.url).pathname;
      if (pathname === '/' || pathname === '/routines') {
        return new Response('<!doctype html><html><body>Petao</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
      if (pathname === '/assets/SessionsPage-def456.js') {
        return new Response('export const ok = true;', {
          status: 200,
          headers: { 'Content-Type': 'application/javascript; charset=utf-8' },
        });
      }
      if (pathname === '/assets/MissingChunk.js') {
        return new Response('Not Found', {
          status: 404,
          headers: { 'Content-Type': 'text/plain' },
        });
      }
      if (pathname === '/api/auth/status') {
        return new Response(JSON.stringify({ authenticated: true, username: 'alex' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathname === '/api/fitness/overview') {
        return new Response(JSON.stringify({ version: serverOverviewVersion }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathname === '/api/health-coach/pre-workout') {
        return new Response(JSON.stringify({ trafficLight: 'green' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathname === '/api/fitness/workouts' && req.method === 'POST') {
        return new Response(JSON.stringify({ id: 99, name: 'Empuje' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathname === '/api/auth/logout' && req.method === 'POST') {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathname === '/api/health') {
        return new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('', { status: 200 });
    });

    // Simular cachés antiguos y petao-api-v1 previo antes de activar
    harness.cacheStore.set('petao-shell-v1', new Map());
    harness.cacheStore.set('petao-static-oldhash', new Map());
    harness.cacheStore.set('petao-api-v1', new Map());

    await harness.dispatchInstall();
    await harness.dispatchActivate();

    const staticCacheName = `petao-static-${buildId}`;
    expect(harness.cacheStore.has(staticCacheName)).toBe(true);
    expect(harness.cacheStore.get(staticCacheName)!.has('/')).toBe(true);
    expect(harness.cacheStore.get(staticCacheName)!.has('/assets/SessionsPage-def456.js')).toBe(true);
    expect(harness.cacheStore.has('petao-api-v1')).toBe(true);
    expect(harness.cacheStore.has('petao-shell-v1')).toBe(false);
    expect(harness.cacheStore.has('petao-static-oldhash')).toBe(false);

    // 1. Online: poblar SWR API cache y auth status
    const authRes1 = await harness.dispatchFetch(
      new Request('https://petao.example.com/api/auth/status')
    );
    expect(await authRes1!.json()).toEqual({ authenticated: true, username: 'alex' });

    const ovRes1 = await harness.dispatchFetch(
      new Request('https://petao.example.com/api/fitness/overview')
    );
    expect(await ovRes1!.json()).toEqual({ version: 1 });

    const pwRes1 = await harness.dispatchFetch(
      new Request('https://petao.example.com/api/health-coach/pre-workout?routineId=5')
    );
    expect(await pwRes1!.json()).toEqual({ trafficLight: 'green' });

    // 2. Online con nueva versión en servidor: devuelve versión 1 cacheada, revalida a 2 y avisa al cliente
    serverOverviewVersion = 2;
    const ovRes2 = await harness.dispatchFetch(
      new Request('https://petao.example.com/api/fitness/overview')
    );
    expect(await ovRes2!.json()).toEqual({ version: 1 });
    expect(harness.postedMessages).toContainEqual({
      type: 'PETAO_API_REVALIDATED',
      pathname: '/api/fitness/overview',
      url: '/api/fitness/overview',
    });

    // 3. Sin cobertura: sirve shell, chunk /assets/, auth/status y API desde caché local
    isOnline = false;
    const navBase = new Request('https://petao.example.com/routines');
    const navReq = new Proxy(navBase, {
      get(target, prop) {
        if (prop === 'mode') return 'navigate';
        const val = Reflect.get(target, prop, target);
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
    const offlineNav = await harness.dispatchFetch(navReq);
    expect(offlineNav!.status).toBe(200);
    expect(await offlineNav!.text()).toContain('Petao');

    const offlineChunk = await harness.dispatchFetch(
      new Request('https://petao.example.com/assets/SessionsPage-def456.js')
    );
    expect(offlineChunk!.status).toBe(200);
    expect(await offlineChunk!.text()).toBe('export const ok = true;');

    const offlineMissingChunk = await harness.dispatchFetch(
      new Request('https://petao.example.com/assets/DoesNotExist.js')
    );
    expect(offlineMissingChunk!.status).toBe(503);

    const offlineOv = await harness.dispatchFetch(
      new Request('https://petao.example.com/api/fitness/overview')
    );
    expect(offlineOv!.status).toBe(200);
    expect(await offlineOv!.json()).toEqual({ version: 2 });

    const offlineAuth = await harness.dispatchFetch(
      new Request('https://petao.example.com/api/auth/status')
    );
    expect(offlineAuth!.status).toBe(200);
    expect(await offlineAuth!.json()).toEqual({ authenticated: true, username: 'alex' });

    // 4. Rutas excluidas (ej. /api/health, /api/health-coach/stream) no interceptadas / no cacheadas
    const healthPass = await harness.dispatchFetch(
      new Request('https://petao.example.com/api/health')
    );
    expect(healthPass).toBeUndefined();

    // 5. Mutación POST online invalida datos API cacheados pero conserva /api/auth/status
    isOnline = true;
    const postRes = await harness.dispatchFetch(
      new Request('https://petao.example.com/api/fitness/workouts', {
        method: 'POST',
        body: JSON.stringify({ name: 'Empuje' }),
      })
    );
    expect(postRes!.status).toBe(201);
    const apiBucket = harness.cacheStore.get('petao-api-v1')!;
    expect(apiBucket.has('/api/fitness/overview')).toBe(false);
    expect(apiBucket.has('/api/health-coach/pre-workout?routineId=5')).toBe(false);
    expect(apiBucket.has('/api/auth/status')).toBe(true);

    // 6. Logout limpia todo petao-api-v1
    const logoutRes = await harness.dispatchFetch(
      new Request('https://petao.example.com/api/auth/logout', { method: 'POST' })
    );
    expect(logoutRes!.status).toBe(200);
    expect(harness.cacheStore.has('petao-api-v1')).toBe(false);
  });

  it('soporta mensajes CLEAR_API_CACHE / SKIP_WAITING, bypass SW, 401 en SWR/mutaciones y authenticated=false', async () => {
    const swSource = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf-8');
    let isOnline = true;
    let overviewStatus = 200;
    let overviewVersion = 10;
    let workoutPostStatus = 201;
    let authAuthenticated = true;

    const harness = createSwSandbox(swSource, async (req) => {
      if (!isOnline) {
        throw new TypeError('Failed to fetch');
      }
      const pathname = new URL(req.url).pathname;
      if (pathname === '/api/fitness/overview') {
        return new Response(
          JSON.stringify(overviewStatus === 200 ? { version: overviewVersion } : { error: 'No autorizado' }),
          { status: overviewStatus, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (pathname === '/api/fitness/workouts' && req.method === 'POST') {
        return new Response(JSON.stringify({ ok: workoutPostStatus === 201 }), {
          status: workoutPostStatus,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathname === '/api/auth/login' && req.method === 'POST') {
        return new Response(JSON.stringify({ error: 'Credenciales inválidas' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathname === '/api/auth/status') {
        return new Response(JSON.stringify({ authenticated: authAuthenticated }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    await harness.dispatchInstall();
    await harness.dispatchActivate();
    const initialSkips = harness.getSkipWaitingCalls();

    // Mensaje SKIP_WAITING invoca self.skipWaiting()
    await harness.dispatchMessage({ type: 'SKIP_WAITING' });
    expect(harness.getSkipWaitingCalls()).toBe(initialSkips + 1);

    // Poblar API cache y comprobar CLEAR_API_CACHE conservando static cache
    await harness.dispatchFetch(new Request('https://petao.example.com/api/fitness/overview'));
    expect(harness.cacheStore.has('petao-api-v1')).toBe(true);
    await harness.dispatchMessage({ type: 'CLEAR_API_CACHE' });
    expect(harness.cacheStore.has('petao-api-v1')).toBe(false);
    expect(harness.cacheStore.has('petao-static-dev-v1')).toBe(true);

    // Cabecera X-Petao-Bypass-Sw: '1' ignora la caché previa y consulta red directamente
    await harness.dispatchFetch(new Request('https://petao.example.com/api/fitness/overview'));
    overviewVersion = 20;
    const bypassed = await harness.dispatchFetch(
      new Request('https://petao.example.com/api/fitness/overview', {
        headers: { 'X-Petao-Bypass-Sw': '1' },
      })
    );
    expect(await bypassed!.json()).toEqual({ version: 20 });

    isOnline = false;
    const bypassOffline = await harness.dispatchFetch(
      new Request('https://petao.example.com/api/fitness/overview', {
        headers: { 'X-Petao-Bypass-Sw': '1' },
      })
    );
    expect(bypassOffline!.status).toBe(503);
    isOnline = true;

    // 401 en POST /api/auth/login NO limpia cache ni emite PETAO_AUTH_EXPIRED
    const beforeLoginMsgs = harness.postedMessages.length;
    const loginFail = await harness.dispatchFetch(
      new Request('https://petao.example.com/api/auth/login', { method: 'POST', body: '{}' })
    );
    expect(loginFail!.status).toBe(401);
    expect(harness.cacheStore.has('petao-api-v1')).toBe(true);
    expect(harness.postedMessages.length).toBe(beforeLoginMsgs);

    // 401 en GET SWR limpia cache y emite PETAO_AUTH_EXPIRED
    overviewStatus = 401;
    await harness.dispatchFetch(new Request('https://petao.example.com/api/fitness/overview'));
    expect(harness.cacheStore.has('petao-api-v1')).toBe(false);
    expect(harness.postedMessages).toContainEqual({ type: 'PETAO_AUTH_EXPIRED' });

    // Repoblar y provocar 401 en mutación POST /api/fitness/workouts
    overviewStatus = 200;
    await harness.dispatchFetch(new Request('https://petao.example.com/api/fitness/overview'));
    expect(harness.cacheStore.has('petao-api-v1')).toBe(true);
    const msgsBeforePost = harness.postedMessages.length;
    workoutPostStatus = 401;
    const mut401 = await harness.dispatchFetch(
      new Request('https://petao.example.com/api/fitness/workouts', { method: 'POST', body: '{}' })
    );
    expect(mut401!.status).toBe(401);
    expect(harness.cacheStore.has('petao-api-v1')).toBe(false);
    expect(harness.postedMessages.slice(msgsBeforePost)).toContainEqual({
      type: 'PETAO_AUTH_EXPIRED',
    });

    // /api/auth/status con authenticated: false borra petao-api-v1
    await harness.dispatchFetch(new Request('https://petao.example.com/api/fitness/overview'));
    expect(harness.cacheStore.has('petao-api-v1')).toBe(true);
    authAuthenticated = false;
    await harness.dispatchFetch(new Request('https://petao.example.com/api/auth/status'));
    expect(harness.cacheStore.has('petao-api-v1')).toBe(false);
  });

  it('ignora computedMs volátil en analytics, aplica cooldown tras revalidar y deduplica revalidaciones en vuelo', async () => {
    const swSource = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf-8');
    let analyticsPayload = { period: 'day', computedMs: 12, score: 80 };
    let overviewVersion = 1;
    let analyticsFetchCount = 0;
    let overviewFetchCount = 0;
    let deferOverview = false;
    let resolveDeferredOverview: ((res: Response) => void) | null = null;

    const harness = createSwSandbox(swSource, async (req) => {
      const pathname = new URL(req.url).pathname;
      if (pathname === '/api/health-coach/analytics') {
        analyticsFetchCount += 1;
        return new Response(JSON.stringify(analyticsPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathname === '/api/fitness/overview') {
        overviewFetchCount += 1;
        if (deferOverview) {
          return await new Promise<Response>((resolve) => {
            resolveDeferredOverview = resolve;
          });
        }
        return new Response(JSON.stringify({ version: overviewVersion }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathname === '/api/fitness/workouts' && req.method === 'POST') {
        return new Response(JSON.stringify({ ok: true }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    await harness.dispatchInstall();
    await harness.dispatchActivate();

    const analyticsUrl =
      'https://petao.example.com/api/health-coach/analytics?period=day&rangeStart=2026-12-11&window=30d';

    // 1. Primer fetch (cache miss) + segundo fetch donde solo cambia computedMs -> NO notifica
    const a1 = await harness.dispatchFetch(new Request(analyticsUrl));
    expect(await a1!.json()).toEqual({ period: 'day', computedMs: 12, score: 80 });
    analyticsPayload = { period: 'day', computedMs: 47, score: 80 };
    const a2 = await harness.dispatchFetch(new Request(analyticsUrl));
    expect(await a2!.json()).toEqual({ period: 'day', computedMs: 12, score: 80 });
    expect(harness.postedMessages).toEqual([]);
    expect(analyticsFetchCount).toBe(2);

    // Mutación limpia caché y cooldown; repoblar y luego cambiar un dato real -> SÍ notifica
    await harness.dispatchFetch(
      new Request('https://petao.example.com/api/fitness/workouts', { method: 'POST', body: '{}' })
    );
    analyticsPayload = { period: 'day', computedMs: 12, score: 80 };
    await harness.dispatchFetch(new Request(analyticsUrl));
    analyticsPayload = { period: 'day', computedMs: 51, score: 85 };
    await harness.dispatchFetch(new Request(analyticsUrl));
    expect(harness.postedMessages).toEqual([
      {
        type: 'PETAO_API_REVALIDATED',
        pathname: '/api/health-coach/analytics',
        url: '/api/health-coach/analytics?period=day&rangeStart=2026-12-11&window=30d',
      },
    ]);

    // 2. Cooldown post-revalidación evita revalidaciones repetidas y mutación limpia cooldown
    const ovUrl = 'https://petao.example.com/api/fitness/overview';
    await harness.dispatchFetch(new Request(ovUrl)); // miss (fetch #1)
    expect(overviewFetchCount).toBe(1);
    overviewVersion = 2;
    const ov2 = await harness.dispatchFetch(new Request(ovUrl)); // hit -> revalida en background (fetch #2)
    expect(await ov2!.json()).toEqual({ version: 1 });
    expect(overviewFetchCount).toBe(2);

    // Petición inmediata tras invalidación: sirve v2 de caché con 0 fetches extra
    const ov3 = await harness.dispatchFetch(new Request(ovUrl));
    expect(await ov3!.json()).toEqual({ version: 2 });
    expect(overviewFetchCount).toBe(2);

    // Mutación POST invalida caché y limpia cooldown; siguiente GET vuelve a ir a red
    await harness.dispatchFetch(
      new Request('https://petao.example.com/api/fitness/workouts', { method: 'POST', body: '{}' })
    );
    const ovAfterMut = await harness.dispatchFetch(new Request(ovUrl));
    expect(await ovAfterMut!.json()).toEqual({ version: 2 });
    expect(overviewFetchCount).toBe(3);

    // 3. Deduplicación en vuelo: dos GET concurrentes con entrada cacheada disparan 1 solo fetch
    overviewVersion = 3;
    deferOverview = true;
    resolveDeferredOverview = null;
    const p1 = harness.dispatchFetch(new Request(ovUrl));
    const p2 = harness.dispatchFetch(new Request(ovUrl));
    // Esperar a que ambos handlers entren en revalidateAndStore
    await new Promise((r) => setTimeout(r, 10));
    expect(overviewFetchCount).toBe(4);
    expect(resolveDeferredOverview).not.toBeNull();
    resolveDeferredOverview!(
      new Response(JSON.stringify({ version: 3 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const [c1, c2] = await Promise.all([p1, p2]);
    expect(await c1!.json()).toEqual({ version: 2 });
    expect(await c2!.json()).toEqual({ version: 2 });
    expect(overviewFetchCount).toBe(4);
  });

  it('no intercepta mutaciones IA de larga duración y soporta INVALIDATE_API_DATA_CACHE conservando /api/auth/status', async () => {
    const swSource = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf-8');
    let networkCalls = 0;
    const harness = createSwSandbox(swSource, async (req) => {
      networkCalls += 1;
      const pathname = new URL(req.url).pathname;
      if (pathname === '/api/auth/status') {
        return new Response(JSON.stringify({ authenticated: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    await harness.dispatchInstall();
    await harness.dispatchActivate();
    networkCalls = 0;

    const longMutationPaths = [
      '/api/health-coach/pre-workout/generate',
      '/api/health-coach/post-workout/12/generate',
      '/api/health-coach/routine-advisor',
      '/api/health-coach/generate',
      '/api/health-coach/chat/threads/1/messages',
      '/api/wrapped/2026/generate',
      '/api/wrapped/2026/regenerate-profile',
      '/api/wrapped/2026/reroll-character',
    ];
    for (const p of longMutationPaths) {
      const res = await harness.dispatchFetch(
        new Request(`https://petao.example.com${p}`, { method: 'POST', body: '{}' })
      );
      expect(res).toBeUndefined();
    }
    expect(networkCalls).toBe(0);

    // /api/fitness/workouts/:id/soundtrack NO entra en SWR cache
    const soundRes = await harness.dispatchFetch(
      new Request('https://petao.example.com/api/fitness/workouts/42/soundtrack')
    );
    expect(soundRes).toBeUndefined();
    expect(harness.cacheStore.get('petao-api-v1')?.has('/api/fitness/workouts/42/soundtrack')).toBeFalsy();

    // Poblar /api/auth/status y /api/health-coach/pre-workout y comprobar INVALIDATE_API_DATA_CACHE
    await harness.dispatchFetch(new Request('https://petao.example.com/api/auth/status'));
    await harness.dispatchFetch(new Request('https://petao.example.com/api/health-coach/pre-workout'));
    const apiBucket = harness.cacheStore.get('petao-api-v1')!;
    expect(apiBucket.has('/api/auth/status')).toBe(true);
    expect(apiBucket.has('/api/health-coach/pre-workout')).toBe(true);

    await harness.dispatchMessage({ type: 'INVALIDATE_API_DATA_CACHE' });
    expect(apiBucket.has('/api/health-coach/pre-workout')).toBe(false);
    expect(apiBucket.has('/api/auth/status')).toBe(true);
  });
});
