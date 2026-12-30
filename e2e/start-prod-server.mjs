import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const port = Number(process.env.PETAO_E2E_PORT || '4110');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-e2e-'));
const entryPoint = path.resolve(process.cwd(), 'dist', 'server', 'server', 'index.js');

if (!fs.existsSync(entryPoint)) {
  console.error(`[E2E] No existe ${entryPoint}. Ejecuta "npm run build" antes de "npm run test:e2e".`);
  process.exit(1);
}

const child = spawn(process.execPath, [entryPoint], {
  stdio: 'inherit',
  env: {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(port),
    DATA_DIR: dataDir,
    PETAO_PASSWORD: process.env.PETAO_E2E_PASSWORD || 'e2e-test-password',
    TZ: 'Europe/Madrid',
  },
});

let cleaningUp = false;
function cleanup(exitCode = 0) {
  if (cleaningUp) return;
  cleaningUp = true;
  if (!child.killed) {
    try {
      child.kill('SIGTERM');
    } catch {
      // ignorar si ya salió
    }
  }
  const timer = setTimeout(() => {
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
    } catch {
      // ignorar si Windows mantiene descriptor un instante
    }
    process.exit(exitCode);
  }, 400);
  timer.unref();
}

child.on('exit', (code) => {
  cleanup(code ?? 0);
});

process.on('SIGINT', () => cleanup(0));
process.on('SIGTERM', () => cleanup(0));
