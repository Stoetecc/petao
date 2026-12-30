import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

const ROOT_DIR = process.cwd();
const DIST_SERVER_ENTRY = path.join(ROOT_DIR, 'dist', 'server', 'server', 'index.js');
const DIST_SERVER_DIR = path.join(ROOT_DIR, 'dist', 'server');
const DIST_CLIENT_INDEX = path.join(ROOT_DIR, 'dist', 'client', 'index.html');

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function ensureDistBuilt(): void {
  if (fs.existsSync(DIST_SERVER_ENTRY) && fs.existsSync(DIST_CLIENT_INDEX)) {
    return;
  }
  if (process.platform === 'win32') {
    execFileSync('cmd.exe', ['/d', '/s', '/c', 'npm run build'], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
    });
  } else {
    execFileSync('npm', ['run', 'build'], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
    });
  }
}

function walkJsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      out.push(full);
    }
  }
  return out;
}

function toPackageName(specifier: string): string {
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/');
    return parts.slice(0, 2).join('/');
  }
  return specifier.split('/')[0]!;
}

function extractModuleSpecifiers(code: string): string[] {
  const specs: string[] = [];
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(code)) !== null) {
      if (match[1]) specs.push(match[1]);
    }
  }
  return specs;
}

async function getFreePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('No se pudo obtener un puerto efímero libre');
  }
  const { port } = addr;
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
  return port;
}

function spawnProdServer(port: number, dataDir: string): ChildProcess {
  return spawn(process.execPath, [DIST_SERVER_ENTRY], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      DATA_DIR: dataDir,
      PETAO_PASSWORD: 'prod-smoke-pass-123',
      TZ: 'Europe/Madrid',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function stopServerAndWait(child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exitPromise = once(child, 'exit');
  child.kill('SIGTERM');
  const timeout = new Promise<void>((resolve) => {
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
      resolve();
    }, 5000).unref();
  });
  await Promise.race([exitPromise, timeout]);
  if (child.exitCode === null && child.signalCode === null) {
    await exitPromise;
  }
}

async function waitForHealth(port: number, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const url = `http://127.0.0.1:${port}/api/health`;
  let lastErr: unknown = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status === 200) {
        const body = (await res.json()) as { status: string; app: string };
        if (body.status === 'ok' && body.app === 'petao') return;
      }
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`El servidor en ${url} no respondió OK en ${timeoutMs} ms: ${String(lastErr)}`);
}

describe('Smoke de build de producción y restore en frío', () => {
  beforeAll(() => {
    ensureDistBuilt();
  }, 60_000);

  it('verifica que dist/server solo importa paquetes de dependencies (ninguno de devDependencies)', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const runtimeDeps = new Set(Object.keys(pkg.dependencies ?? {}));
    const devDeps = new Set(Object.keys(pkg.devDependencies ?? {}));

    const jsFiles = walkJsFiles(DIST_SERVER_DIR);
    expect(jsFiles.length).toBeGreaterThan(0);

    const externalPackages = new Set<string>();
    for (const file of jsFiles) {
      const code = fs.readFileSync(file, 'utf8');
      for (const spec of extractModuleSpecifiers(code)) {
        if (spec.startsWith('.') || spec.startsWith('node:')) continue;
        externalPackages.add(toPackageName(spec));
      }
    }

    expect(externalPackages.size).toBeGreaterThan(0);
    for (const dep of externalPackages) {
      expect(devDeps.has(dep), `Dependencia de desarrollo filtrada al runtime: ${dep}`).toBe(false);
      expect(runtimeDeps.has(dep), `Paquete no declarado en dependencies: ${dep}`).toBe(true);
    }
  });

  it('arranca dist/server en producción, sirve SPA/SW/assets y sobrevive al ciclo Backup → Pérdida → Restore en frío', async () => {
    ensureDistBuilt();
    const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-prod-smoke-'));
    tempDirs.push(tmpDataDir);

    let firstServer: ChildProcess | null = null;
    let secondServer: ChildProcess | null = null;

    try {
      const port1 = await getFreePort();
      firstServer = spawnProdServer(port1, tmpDataDir);
      await waitForHealth(port1, 10_000);
      const base1 = `http://127.0.0.1:${port1}`;

      // SPA + cabeceras de seguridad
      const spaRes = await fetch(`${base1}/`);
      expect(spaRes.status).toBe(200);
      const html = await spaRes.text();
      expect(html).toContain('<html');
      expect(spaRes.headers.get('content-security-policy')).toBeTruthy();
      expect(spaRes.headers.get('x-frame-options')).toBe('DENY');

      // Service Worker con precache inyectado de /assets/*
      const swRes = await fetch(`${base1}/sw.js`);
      expect(swRes.status).toBe(200);
      const swText = await swRes.text();
      const assetMatch = swText.match(/\/assets\/[A-Za-z0-9._-]+\.js/);
      expect(assetMatch, 'sw.js debe incluir assets hasheados /assets/*.js').not.toBeNull();

      const assetRes = await fetch(`${base1}${assetMatch![0]}`);
      expect(assetRes.status).toBe(200);
      expect(assetRes.headers.get('content-type') ?? '').toContain('javascript');

      // Login y creación de datos reales
      const login1 = await fetch(`${base1}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'prod-smoke-pass-123' }),
      });
      expect(login1.status).toBe(200);
      const cookie1 = login1.headers.get('set-cookie')!.split(';')[0]!;
      const auth1 = { Cookie: cookie1, 'Content-Type': 'application/json' };

      const exRes = await fetch(`${base1}/api/fitness/exercises`, {
        method: 'POST',
        headers: auth1,
        body: JSON.stringify({
          name: 'Dominada Prod Smoke',
          muscleGroup: 'back',
          equipment: 'bodyweight',
        }),
      });
      expect(exRes.status).toBe(201);
      const ex = (await exRes.json()) as { id: number };

      const nowSec = Math.floor(Date.now() / 1000);
      const wkRes = await fetch(`${base1}/api/fitness/workouts`, {
        method: 'POST',
        headers: auth1,
        body: JSON.stringify({
          name: 'Sesión Smoke Producción',
          dateIso: '2026-12-30',
          startedAt: nowSec - 1800,
          finishedAt: nowSec,
          durationMinutes: 30,
          sets: [
            {
              exerciseId: ex.id,
              setNumber: 1,
              setType: 'normal',
              weightKg: 0,
              reps: 10,
              isCompleted: true,
            },
          ],
        }),
      });
      expect(wkRes.status).toBe(201);

      // Crear y descargar backup verificado
      const backupCreate = await fetch(`${base1}/api/backups`, {
        method: 'POST',
        headers: { Cookie: cookie1 },
      });
      expect(backupCreate.status).toBe(201);
      const { filename } = (await backupCreate.json()) as { filename: string };

      const dlRes = await fetch(`${base1}/api/backups/${filename}`, {
        headers: { Cookie: cookie1 },
      });
      expect(dlRes.status).toBe(200);
      const backupBuf = Buffer.from(await dlRes.arrayBuffer());
      expect(backupBuf.subarray(0, 15).toString('utf8')).toBe('SQLite format 3');

      // Parar primer servidor esperando explícitamente exit
      await stopServerAndWait(firstServer);
      firstServer = null;

      // Simular pérdida/corrupción borrando BD + WAL/SHM y restaurando backup
      for (const name of ['petao.db', 'petao.db-wal', 'petao.db-shm']) {
        const target = path.join(tmpDataDir, name);
        if (fs.existsSync(target)) fs.rmSync(target, { force: true });
      }
      fs.writeFileSync(path.join(tmpDataDir, 'petao.db'), backupBuf);

      // Segundo arranque sobre el backup restaurado en frío
      const port2 = await getFreePort();
      secondServer = spawnProdServer(port2, tmpDataDir);
      await waitForHealth(port2, 10_000);
      const base2 = `http://127.0.0.1:${port2}`;

      const login2 = await fetch(`${base2}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'prod-smoke-pass-123' }),
      });
      expect(login2.status).toBe(200);
      const cookie2 = login2.headers.get('set-cookie')!.split(';')[0]!;

      const listRes = await fetch(`${base2}/api/fitness/workouts`, {
        headers: { Cookie: cookie2 },
      });
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as { items: Array<{ name: string }> };
      expect(listJson.items.map((w) => w.name)).toContain('Sesión Smoke Producción');
    } finally {
      await stopServerAndWait(firstServer);
      await stopServerAndWait(secondServer);
    }
  }, 30_000);
});
