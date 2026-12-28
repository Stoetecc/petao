import type { MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { AuthService, SESSION_COOKIE_NAME } from './service.js';

export function requireAuth(authService: AuthService): MiddlewareHandler {
  return async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE_NAME);
    if (!authService.validateSession(token)) {
      return c.json({ error: 'No autenticado' }, 401);
    }
    await next();
  };
}
