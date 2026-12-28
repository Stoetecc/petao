import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';

const tempDirs: string[] = [];

function createTestContext(): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-auth-'));
  tempDirs.push(dir);
  return createPetaoApp({
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: '',
      isProduction: false,
    },
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Auth flow', () => {
  it('requires setup initially, creates session cookie on setup, protects routes, and supports login/logout', async () => {
    const ctx = createTestContext();
    try {
      // Unauthenticated protected route fails with 401
      const unauthRes = await ctx.app.request('/api/fitness/exercises');
      expect(unauthRes.status).toBe(401);

      // Status reports setupRequired = true
      const status1 = await ctx.app.request('/api/auth/status');
      expect(status1.status).toBe(200);
      expect(await status1.json()).toEqual({
        authenticated: false,
        setupRequired: true,
        username: 'admin',
        locale: 'es',
        dateFormat: 'dd/mm/yyyy',
        timeFormat: '24h',
      });

      // Setup initial password
      const setupRes = await ctx.app.request('/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'mi-clave-segura' }),
      });
      expect(setupRes.status).toBe(200);
      const setCookie = setupRes.headers.get('set-cookie');
      expect(setCookie).toContain('petao_session=');
      const cookiePair = setCookie!.split(';')[0]!;

      // Protected route succeeds with session cookie
      const exRes = await ctx.app.request('/api/fitness/exercises', {
        headers: { Cookie: cookiePair },
      });
      expect(exRes.status).toBe(200);

      // Logout invalidates cookie
      await ctx.app.request('/api/auth/logout', {
        method: 'POST',
        headers: { Cookie: cookiePair },
      });
      const afterLogout = await ctx.app.request('/api/fitness/exercises', {
        headers: { Cookie: cookiePair },
      });
      expect(afterLogout.status).toBe(401);

      // Wrong password fails
      const badLogin = await ctx.app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'incorrecta' }),
      });
      expect(badLogin.status).toBe(401);

      // Valid password logs back in
      const goodLogin = await ctx.app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'mi-clave-segura' }),
      });
      expect(goodLogin.status).toBe(200);
      expect(goodLogin.headers.get('set-cookie')).toContain('petao_session=');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('sets Secure cookie dynamically based on HTTPS or X-Forwarded-Proto', async () => {
    const ctx = createTestContext();
    try {
      // Plain HTTP request -> no Secure flag
      const setupRes = await ctx.app.request('http://localhost/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'mi-clave-segura' }),
      });
      expect(setupRes.status).toBe(200);
      const httpCookie = setupRes.headers.get('set-cookie')!;
      expect(httpCookie).toContain('HttpOnly');
      expect(httpCookie).not.toContain('Secure');

      // X-Forwarded-Proto: https -> Secure flag set
      const forwardedHttpsRes = await ctx.app.request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-Proto': 'https',
        },
        body: JSON.stringify({ password: 'mi-clave-segura' }),
      });
      expect(forwardedHttpsRes.status).toBe(200);
      expect(forwardedHttpsRes.headers.get('set-cookie')).toContain('Secure');

      // Direct https:// URL -> Secure flag set
      const directHttpsRes = await ctx.app.request('https://petao.example.com/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'mi-clave-segura' }),
      });
      expect(directHttpsRes.status).toBe(200);
      expect(directHttpsRes.headers.get('set-cookie')).toContain('Secure');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('revokes all existing sessions and rotates current cookie on change-password', async () => {
    const ctx = createTestContext();
    try {
      const setupRes = await ctx.app.request('/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'clave-inicial' }),
      });
      const cookieA = setupRes.headers.get('set-cookie')!.split(';')[0]!;

      const loginBRes = await ctx.app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'clave-inicial' }),
      });
      const cookieB = loginBRes.headers.get('set-cookie')!.split(';')[0]!;
      expect(cookieB).not.toBe(cookieA);

      // Device A changes password
      const changeRes = await ctx.app.request('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieA,
        },
        body: JSON.stringify({
          currentPassword: 'clave-inicial',
          newPassword: 'clave-nueva-super-segura',
        }),
      });
      expect(changeRes.status).toBe(200);
      const rotatedCookieA = changeRes.headers.get('set-cookie')!.split(';')[0]!;
      expect(rotatedCookieA).toContain('petao_session=');
      expect(rotatedCookieA).not.toBe(cookieA);

      // Old cookie A and cookie B are revoked
      const oldARes = await ctx.app.request('/api/fitness/exercises', {
        headers: { Cookie: cookieA },
      });
      expect(oldARes.status).toBe(401);

      const oldBRes = await ctx.app.request('/api/fitness/exercises', {
        headers: { Cookie: cookieB },
      });
      expect(oldBRes.status).toBe(401);

      // Rotated cookie A remains valid
      const rotatedARes = await ctx.app.request('/api/fitness/exercises', {
        headers: { Cookie: rotatedCookieA },
      });
      expect(rotatedARes.status).toBe(200);

      // Old password fails, new password works
      const oldPwdLogin = await ctx.app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'clave-inicial' }),
      });
      expect(oldPwdLogin.status).toBe(401);

      const newPwdLogin = await ctx.app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'clave-nueva-super-segura' }),
      });
      expect(newPwdLogin.status).toBe(200);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('rejects passwords exceeding 128 characters on login and change-password', async () => {
    const ctx = createTestContext();
    try {
      const setupRes = await ctx.app.request('/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'mi-clave-segura' }),
      });
      const cookie = setupRes.headers.get('set-cookie')!.split(';')[0]!;
      const oversized = 'a'.repeat(129);

      const loginRes = await ctx.app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: oversized }),
      });
      expect(loginRes.status).toBe(400);

      const changeRes = await ctx.app.request('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookie,
        },
        body: JSON.stringify({
          currentPassword: oversized,
          newPassword: 'nueva-clave-valida',
        }),
      });
      expect(changeRes.status).toBe(400);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('rate-limits /login after 10 failed attempts per IP and resets on success', async () => {
    const ctx = createTestContext();
    try {
      await ctx.app.request('/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'mi-clave-segura' }),
      });

      // 10 failed attempts from 10.0.0.1
      for (let i = 0; i < 10; i++) {
        const res = await ctx.app.request('/api/auth/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': '10.0.0.1',
          },
          body: JSON.stringify({ password: 'incorrecta' }),
        });
        expect(res.status).toBe(401);
      }

      // 11th attempt (even with valid password) is blocked with 429 + Retry-After
      const blockedRes = await ctx.app.request('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '10.0.0.1',
        },
        body: JSON.stringify({ password: 'mi-clave-segura' }),
      });
      expect(blockedRes.status).toBe(429);
      const retryAfter = Number(blockedRes.headers.get('retry-after'));
      expect(Number.isFinite(retryAfter)).toBe(true);
      expect(retryAfter).toBeGreaterThan(0);

      // Different IP 10.0.0.2 is unaffected
      const otherIpRes = await ctx.app.request('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '10.0.0.2',
        },
        body: JSON.stringify({ password: 'mi-clave-segura' }),
      });
      expect(otherIpRes.status).toBe(200);

      // Failed attempts (< 10) on 10.0.0.3 are cleared after a valid login
      for (let i = 0; i < 6; i++) {
        const res = await ctx.app.request('/api/auth/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': '10.0.0.3',
          },
          body: JSON.stringify({ password: 'incorrecta' }),
        });
        expect(res.status).toBe(401);
      }

      const resetRes = await ctx.app.request('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '10.0.0.3',
        },
        body: JSON.stringify({ password: 'mi-clave-segura' }),
      });
      expect(resetRes.status).toBe(200);

      // Can fail 6 more times without hitting 429 because counter was reset
      for (let i = 0; i < 6; i++) {
        const res = await ctx.app.request('/api/auth/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': '10.0.0.3',
          },
          body: JSON.stringify({ password: 'incorrecta' }),
        });
        expect(res.status).toBe(401);
      }
    } finally {
      ctx.dbCtx.close();
    }
  });
});
