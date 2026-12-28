import crypto from 'node:crypto';
import { eq, lt } from 'drizzle-orm';
import type { DrizzleDb } from '../db/index.js';
import { sessions } from '../db/schema.js';
import type { AppLocale, UiRegionalPrefs } from '../../shared/i18n.js';
import type { AppConfig } from '../config.js';
import { SETTING_KEYS, SettingsService } from '../services/settings.js';
import { nowUnix } from '../utils/time.js';

export const SESSION_COOKIE_NAME = 'petao_session';
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 180; // 180 days

function hashPasswordSync(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function scryptAsync(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(derivedKey);
    });
  });
}

async function hashPasswordAsync(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt)).toString('hex');
  return `${salt}:${derived}`;
}

async function verifyPasswordHashAsync(password: string, stored: string): Promise<boolean> {
  const [salt, keyHex] = stored.split(':');
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = await scryptAsync(password, salt);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export class AuthService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly settings: SettingsService,
    private readonly config: AppConfig
  ) {}

  private setupInProgress = false;

  seedInitialPasswordIfConfigured(): void {
    const existing = this.settings.getRaw(SETTING_KEYS.PASSWORD_HASH);
    if (!existing && this.config.initialPassword) {
      this.settings.setRaw(SETTING_KEYS.PASSWORD_HASH, hashPasswordSync(this.config.initialPassword));
    }
  }

  isSetupRequired(): boolean {
    return !this.settings.getRaw(SETTING_KEYS.PASSWORD_HASH);
  }

  getUiRegionalPrefs(): UiRegionalPrefs {
    const s = this.settings.getInternal();
    return {
      locale: s.locale,
      dateFormat: s.dateFormat,
      timeFormat: s.timeFormat,
    };
  }

  async setupInitialPassword(
    password: string,
    userAgent?: string,
    initialLocale?: AppLocale
  ): Promise<string> {
    if (this.setupInProgress || !this.isSetupRequired()) {
      throw new Error('La contraseña inicial ya está configurada');
    }
    this.setupInProgress = true;
    try {
      const hash = await hashPasswordAsync(password);
      if (!this.isSetupRequired()) {
        throw new Error('La contraseña inicial ya está configurada');
      }
      this.settings.setRaw(SETTING_KEYS.PASSWORD_HASH, hash);
      if (initialLocale) {
        this.settings.setRaw(SETTING_KEYS.LOCALE, initialLocale);
      }
      return this.createSession(userAgent);
    } finally {
      this.setupInProgress = false;
    }
  }

  async login(password: string, userAgent?: string): Promise<string | null> {
    const stored = this.settings.getRaw(SETTING_KEYS.PASSWORD_HASH);
    if (!stored) return null;
    if (!(await verifyPasswordHashAsync(password, stored))) return null;
    return this.createSession(userAgent);
  }

  async changePassword(
    currentPassword: string,
    newPassword: string,
    userAgent?: string
  ): Promise<string | null> {
    const stored = this.settings.getRaw(SETTING_KEYS.PASSWORD_HASH);
    if (!stored || !(await verifyPasswordHashAsync(currentPassword, stored))) {
      return null;
    }
    this.settings.setRaw(SETTING_KEYS.PASSWORD_HASH, await hashPasswordAsync(newPassword));
    // Revocar todas las sesiones activas y rotar la del dispositivo actual
    this.db.delete(sessions).run();
    return this.createSession(userAgent);
  }

  createSession(userAgent?: string): string {
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const ts = nowUnix();
    this.db.delete(sessions).where(lt(sessions.expiresAt, ts)).run();
    this.db
      .insert(sessions)
      .values({
        tokenHash,
        createdAt: ts,
        expiresAt: ts + SESSION_MAX_AGE_SECONDS,
        lastSeenAt: ts,
        userAgent: userAgent?.slice(0, 200) ?? null,
      })
      .run();
    return rawToken;
  }

  validateSession(rawToken: string | undefined): boolean {
    if (!rawToken) return false;
    const tokenHash = hashToken(rawToken);
    const row = this.db.select().from(sessions).where(eq(sessions.tokenHash, tokenHash)).get();
    if (!row) return false;
    const ts = nowUnix();
    if (row.expiresAt < ts) {
      this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash)).run();
      return false;
    }
    // Slide lastSeenAt sparingly (every hour)
    if (ts - row.lastSeenAt > 3600) {
      this.db
        .update(sessions)
        .set({ lastSeenAt: ts })
        .where(eq(sessions.tokenHash, tokenHash))
        .run();
    }
    return true;
  }

  logout(rawToken: string | undefined): void {
    if (!rawToken) return;
    const tokenHash = hashToken(rawToken);
    this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash)).run();
  }
}
