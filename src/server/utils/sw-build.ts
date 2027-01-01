import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const BUILD_ID_PLACEHOLDER_SINGLE = "'__PETAO_BUILD_ID__'";
const BUILD_ID_PLACEHOLDER_DOUBLE = '"__PETAO_BUILD_ID__"';
const PRECACHE_PLACEHOLDER = '/* __PETAO_PRECACHE_ASSETS__ */ []';

/**
 * Recorre `distDir/assets` y devuelve las URLs POSIX ordenadas de los bundles generados,
 * excluyendo sourcemaps (`.map`).
 */
export function collectDistAssetUrls(distDir: string): string[] {
  const assetsDir = path.join(distDir, 'assets');
  if (!fs.existsSync(assetsDir)) return [];

  const urls: string[] = [];

  function walk(currentDir: string): void {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.map')) continue;
        const rel = path.relative(distDir, fullPath).split(path.sep).join('/');
        urls.push(`/${rel}`);
      }
    }
  }

  walk(assetsDir);
  urls.sort((a, b) => a.localeCompare(b));
  return urls;
}

/**
 * Calcula un identificador de build corto (12 hex chars) a partir de la versión de la app,
 * el listado de assets versionados y el `index.html` generado.
 */
export function computeSwBuildId(
  distDir: string,
  assetUrls: ReadonlyArray<string>,
  appVersion = '0.0.0'
): string {
  const hash = crypto.createHash('sha256');
  hash.update(`version:${appVersion}\n`);
  hash.update(assetUrls.join('\n'));
  hash.update('\n');

  const indexPath = path.join(distDir, 'index.html');
  if (fs.existsSync(indexPath)) {
    hash.update(fs.readFileSync(indexPath));
  }

  return hash.digest('hex').slice(0, 12);
}

/**
 * Inyecta el `buildId` y la lista de `PRECACHE_ASSETS` en la plantilla de `public/sw.js`.
 */
export function renderSwWithPrecache(
  swTemplate: string,
  buildId: string,
  assetUrls: ReadonlyArray<string>
): string {
  let rendered = swTemplate;

  if (rendered.includes(BUILD_ID_PLACEHOLDER_SINGLE)) {
    rendered = rendered.replace(BUILD_ID_PLACEHOLDER_SINGLE, JSON.stringify(buildId));
  } else if (rendered.includes(BUILD_ID_PLACEHOLDER_DOUBLE)) {
    rendered = rendered.replace(BUILD_ID_PLACEHOLDER_DOUBLE, JSON.stringify(buildId));
  } else {
    throw new Error('No se encontró el marcador __PETAO_BUILD_ID__ en sw.js');
  }

  if (!rendered.includes(PRECACHE_PLACEHOLDER)) {
    throw new Error('No se encontró el marcador /* __PETAO_PRECACHE_ASSETS__ */ [] en sw.js');
  }

  rendered = rendered.replace(PRECACHE_PLACEHOLDER, JSON.stringify(assetUrls));
  return rendered;
}

const DEFERRED_PRECACHE_ASSET_RE = /^\/assets\/(en|glossary\.en|charts|WrappedPage|CoachPage)-/;

/**
 * Excluye de `PRECACHE_ASSETS` los chunks diferidos pesados (se cachean *Cache-First* al abrirse),
 * manteniendo el hash `computeSwBuildId` sobre todos los assets del build.
 */
export function filterPrecacheAssetUrls(assetUrls: ReadonlyArray<string>): string[] {
  return assetUrls.filter((url) => !DEFERRED_PRECACHE_ASSET_RE.test(url));
}

/**
 * Actualiza `distDir/sw.js` tras el build de Vite inyectando el hash de build y los bundles de `/assets/`.
 */
export function injectPrecacheIntoDistSw(
  distDir: string,
  appVersion = '0.0.0'
): { buildId: string; assetUrls: string[] } {
  const swPath = path.join(distDir, 'sw.js');
  if (!fs.existsSync(swPath)) {
    throw new Error(`No se encontró ${swPath} para inyectar precache`);
  }

  const assetUrls = collectDistAssetUrls(distDir);
  const precacheUrls = filterPrecacheAssetUrls(assetUrls);
  const buildId = computeSwBuildId(distDir, assetUrls, appVersion);
  const template = fs.readFileSync(swPath, 'utf-8');
  const rendered = renderSwWithPrecache(template, buildId, precacheUrls);
  fs.writeFileSync(swPath, rendered, 'utf-8');
  return { buildId, assetUrls: precacheUrls };
}
