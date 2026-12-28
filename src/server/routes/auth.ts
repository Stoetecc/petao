import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { zJsonValidator } from '../utils/validation.js';
import {
  changePasswordSchema,
  loginSchema,
  redeemWearPairCodeSchema,
  setupPasswordSchema,
} from '../../shared/schemas.js';
import { AuthService, SESSION_COOKIE_NAME, SESSION_MAX_AGE_SECONDS } from '../auth/service.js';
import type { AppConfig } from '../config.js';
import { requireAuth } from '../auth/middleware.js';
import type { LiveWorkoutService } from '../services/fitness/live-workout.js';

const LOGIN_RATE_LIMIT_MAX_ATTEMPTS = 10;
const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_RATE_LIMIT_MAX_ENTRIES = 1000;

interface LoginRateLimitEntry {
  count: number;
  resetAt: number;
}

function isSecureRequest(c: Context): boolean {
  const forwardedProto = c.req.header('x-forwarded-proto');
  if (forwardedProto) {
    const firstProto = forwardedProto.split(',')[0]?.trim().toLowerCase();
    return firstProto === 'https';
  }
  try {
    return new URL(c.req.url).protocol === 'https:';
  } catch {
    return false;
  }
}

function setSessionCookie(c: Context, token: string): void {
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isSecureRequest(c),
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

function getClientIp(c: Context): string {
  const forwardedFor = c.req.header('x-forwarded-for');
  if (forwardedFor) {
    // Usar el último salto añadido por el reverse proxy local para evitar spoofing del primer header
    const parts = forwardedFor.split(',').map((s) => s.trim()).filter(Boolean);
    const lastIp = parts[parts.length - 1];
    if (lastIp) return lastIp;
  }
  const realIp = c.req.header('x-real-ip')?.trim();
  if (realIp) return realIp;
  return 'local';
}

export function createAuthRoutes(
  authService: AuthService,
  config: AppConfig,
  liveWorkout?: LiveWorkoutService,
  appVersion = '0.1.0'
): Hono {
  const app = new Hono();
  const loginAttempts = new Map<string, LoginRateLimitEntry>();

  const pruneExpiredAttempts = (now: number): void => {
    for (const [ip, entry] of loginAttempts) {
      if (now >= entry.resetAt) {
        loginAttempts.delete(ip);
      }
    }
    while (loginAttempts.size >= LOGIN_RATE_LIMIT_MAX_ENTRIES) {
      const oldestKey = loginAttempts.keys().next().value;
      if (oldestKey === undefined) break;
      loginAttempts.delete(oldestKey);
    }
  };

  app.get('/status', (c) => {
    const token = getCookie(c, SESSION_COOKIE_NAME);
    const setupRequired = authService.isSetupRequired();
    const authenticated = !setupRequired && authService.validateSession(token);
    const prefs = authService.getUiRegionalPrefs();
    return c.json({
      authenticated,
      setupRequired,
      username: config.username,
      locale: prefs.locale,
      dateFormat: prefs.dateFormat,
      timeFormat: prefs.timeFormat,
    });
  });

  app.post('/setup', zJsonValidator(setupPasswordSchema), async (c) => {
    if (!authService.isSetupRequired()) {
      return c.json({ error: 'La cuenta ya ha sido configurada' }, 400);
    }
    const { password, locale } = c.req.valid('json');
    try {
      const token = await authService.setupInitialPassword(password, c.req.header('user-agent'), locale);
      setSessionCookie(c, token);
      return c.json({ ok: true, username: config.username });
    } catch {
      return c.json({ error: 'La cuenta ya ha sido configurada' }, 400);
    }
  });

  app.post('/login', zJsonValidator(loginSchema), async (c) => {
    if (authService.isSetupRequired()) {
      return c.json({ error: 'Debes configurar la contraseña inicial primero' }, 400);
    }
    const now = Date.now();
    pruneExpiredAttempts(now);
    const clientIp = getClientIp(c);
    const existingEntry = loginAttempts.get(clientIp);
    if (existingEntry && now < existingEntry.resetAt && existingEntry.count >= LOGIN_RATE_LIMIT_MAX_ATTEMPTS) {
      const retryAfter = Math.max(1, Math.ceil((existingEntry.resetAt - now) / 1000));
      c.header('Retry-After', String(retryAfter));
      return c.json({ error: 'Demasiados intentos fallidos. Inténtalo de nuevo más tarde.' }, 429);
    }

    // Reservar el intento ANTES de scrypt para impedir ráfagas concurrentes (TOCTOU)
    if (!existingEntry || now >= existingEntry.resetAt) {
      loginAttempts.set(clientIp, { count: 1, resetAt: now + LOGIN_RATE_LIMIT_WINDOW_MS });
    } else {
      existingEntry.count += 1;
    }

    const { password } = c.req.valid('json');
    const token = await authService.login(password, c.req.header('user-agent'));
    if (!token) {
      return c.json({ error: 'Contraseña incorrecta' }, 401);
    }

    loginAttempts.delete(clientIp);
    setSessionCookie(c, token);
    return c.json({ ok: true, username: config.username });
  });

  app.post('/logout', (c) => {
    const token = getCookie(c, SESSION_COOKIE_NAME);
    authService.logout(token);
    deleteCookie(c, SESSION_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      secure: isSecureRequest(c),
    });
    return c.json({ ok: true });
  });

  app.post('/change-password', requireAuth(authService), zJsonValidator(changePasswordSchema), async (c) => {
    const { currentPassword, newPassword } = c.req.valid('json');
    const newToken = await authService.changePassword(
      currentPassword,
      newPassword,
      c.req.header('user-agent')
    );
    if (!newToken) {
      return c.json({ error: 'La contraseña actual no coincide' }, 400);
    }
    setSessionCookie(c, newToken);
    return c.json({ ok: true });
  });

  if (liveWorkout) {
    app.post('/wear-pair', zJsonValidator(redeemWearPairCodeSchema), (c) => {
      const now = Date.now();
      pruneExpiredAttempts(now);
      const clientIp = `wear:${getClientIp(c)}`;
      const existingEntry = loginAttempts.get(clientIp);
      if (
        existingEntry &&
        now < existingEntry.resetAt &&
        existingEntry.count >= LOGIN_RATE_LIMIT_MAX_ATTEMPTS
      ) {
        const retryAfter = Math.max(1, Math.ceil((existingEntry.resetAt - now) / 1000));
        c.header('Retry-After', String(retryAfter));
        return c.json({ error: 'Demasiados intentos fallidos. Inténtalo más tarde.' }, 429);
      }

      const { code } = c.req.valid('json');
      const token = liveWorkout.redeemWearPairingCode(code);
      if (!token) {
        if (!existingEntry || now >= existingEntry.resetAt) {
          loginAttempts.set(clientIp, { count: 1, resetAt: now + LOGIN_RATE_LIMIT_WINDOW_MS });
        } else {
          existingEntry.count += 1;
        }
        return c.json({ error: 'Código inválido o caducado' }, 401);
      }

      loginAttempts.delete(clientIp);
      return c.json({
        ok: true,
        token,
        appVersion,
        timeZone: config.timeZone,
      });
    });
  }

  return app;
}
