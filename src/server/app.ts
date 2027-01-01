import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { loadConfig, type AppConfig } from './config.js';
import { createDatabase, type DatabaseContext } from './db/index.js';
import { SettingsService } from './services/settings.js';
import { AuthService } from './auth/service.js';
import { requireAuth } from './auth/middleware.js';
import { SyncStateManager } from './services/sync-state.js';
import { FitnessService } from './services/fitness.js';
import { LiveWorkoutService } from './services/fitness/live-workout.js';
import { FitnessBannerService } from './services/fitness-banner.js';
import { GoogleHealthService } from './services/google-health.js';
import { HealthCoachService } from './services/health-coach/service.js';
import { NtfyService } from './services/ntfy.js';
import { PerimeterReminderService } from './services/perimeter-reminder.js';
import { BackupService } from './services/backup.js';
import { DailyCheckinService } from './services/checkins.js';
import { TrazaMusicService } from './services/traza-music.js';
import { WrappedService } from './services/wrapped.js';
import { HevyService } from './services/hevy.js';
import { SchedulerService } from './jobs/scheduler.js';
import { createAuthRoutes } from './routes/auth.js';
import { createCheckinsRoutes } from './routes/checkins.js';
import { createSettingsRoutes } from './routes/settings.js';
import { createSyncRoutes } from './routes/sync.js';
import { createFitnessRoutes } from './routes/fitness.js';
import { createHealthOAuthCallbackRoutes, createHealthWebhookRoutes } from './routes/health.js';
import { createHealthCoachRoutes } from './routes/health-coach.js';
import { createBackupRoutes } from './routes/backups.js';
import { createExternalV1Routes } from './routes/external-v1.js';
import { createWrappedRoutes } from './routes/wrapped.js';

export interface PetaoContext {
  app: Hono;
  config: AppConfig;
  dbCtx: DatabaseContext;
  settings: SettingsService;
  auth: AuthService;
  syncState: SyncStateManager;
  fitness: FitnessService;
  liveWorkout: LiveWorkoutService;
  fitnessBanner: FitnessBannerService;
  googleHealth: GoogleHealthService;
  healthCoach: HealthCoachService;
  checkins: DailyCheckinService;
  ntfy: NtfyService;
  perimeterReminder: PerimeterReminderService;
  trazaMusic: TrazaMusicService;
  wrapped: WrappedService;
  hevy: HevyService;
  backups: BackupService;
  scheduler: SchedulerService;
}

export interface CreateAppOptions {
  configOverrides?: Partial<AppConfig>;
  fetchImpl?: typeof fetch;
  clientDistDir?: string;
  shutdownSignal?: AbortSignal;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function readAppVersion(): string {
  try {
    const pkgPath = path.resolve(process.cwd(), 'package.json');
    const raw = fs.readFileSync(pkgPath, 'utf-8');
    const parsed = JSON.parse(raw) as { version?: string };
    return parsed.version ?? '0.1.0';
  } catch {
    return '0.1.0';
  }
}

export function createPetaoApp(options: CreateAppOptions = {}): PetaoContext {
  const config = loadConfig(options.configOverrides);
  const dbCtx = createDatabase(config.dbPath);
  const settings = new SettingsService(dbCtx.db, config);
  settings.seedDefaultsFromEnv();

  const auth = new AuthService(dbCtx.db, settings, config);
  auth.seedInitialPasswordIfConfigured();

  const syncState = new SyncStateManager(dbCtx.db);
  const fitness = new FitnessService(dbCtx.db, dbCtx.sqlite, config.timeZone);
  const fitnessBanner = new FitnessBannerService(dbCtx.sqlite, settings, fitness, config.timeZone);
  const googleHealth = new GoogleHealthService(
    dbCtx.db,
    dbCtx.sqlite,
    settings,
    syncState,
    fitness,
    config.timeZone,
    options.fetchImpl
  );
  fitness.setHealthOverviewProvider((year) => googleHealth.getHealthOverview(year));
  const ntfy = new NtfyService(settings, options.fetchImpl, config.timeZone);
  googleHealth.setNtfy(ntfy);
  const trazaMusic = new TrazaMusicService(
    dbCtx.sqlite,
    settings,
    config.timeZone,
    options.fetchImpl
  );
  const perimeterReminder = new PerimeterReminderService(
    dbCtx.sqlite,
    settings,
    ntfy,
    config.timeZone
  );
  const checkins = new DailyCheckinService(dbCtx.sqlite, config.timeZone);
  const healthCoach = new HealthCoachService(
    dbCtx.db,
    dbCtx.sqlite,
    settings,
    config.timeZone,
    options.fetchImpl,
    ntfy,
    trazaMusic,
    options.shutdownSignal
  );
  googleHealth.setOnHealthDataUpdated(() => {
    void healthCoach.checkWakeupAndRun().catch((err) => {
      console.error('[WakeupCoach] Error evaluando despertar:', err);
    });
  });
  const backups = new BackupService(dbCtx.sqlite, config.backupsDir, config.timeZone);
  const wrapped = new WrappedService(
    dbCtx.sqlite,
    settings,
    trazaMusic,
    ntfy,
    config.timeZone,
    options.fetchImpl
  );
  const hevy = new HevyService(dbCtx.sqlite, settings, fitness, options.fetchImpl, trazaMusic);
  const liveWorkout = new LiveWorkoutService(
    dbCtx.sqlite,
    fitness,
    settings,
    healthCoach,
    config.timeZone
  );
  const scheduler = new SchedulerService(
    settings,
    syncState,
    backups,
    config.timeZone,
    googleHealth,
    healthCoach,
    ntfy,
    undefined,
    perimeterReminder,
    wrapped
  );
  const appVersion = readAppVersion();

  const app = new Hono();

  app.use(
    '*',
    secureHeaders({
      xFrameOptions: 'DENY',
      xContentTypeOptions: 'nosniff',
      referrerPolicy: 'same-origin',
      strictTransportSecurity: false,
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: [
          "'self'",
          'data:',
          'blob:',
          'https://pump-app.s3.eu-west-2.amazonaws.com',
          'https://*.cloudfront.net',
          'https://*.basemaps.cartocdn.com',
        ],
        connectSrc: ["'self'"],
        workerSrc: ["'self'"],
        manifestSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
      },
    })
  );

  const globalApiBodyLimit = bodyLimit({
    maxSize: 2 * 1024 * 1024,
    onError: (c) =>
      c.json({ error: 'El cuerpo de la petición excede el tamaño máximo permitido' }, 413),
  });
  app.use('/api/*', async (c, next) => {
    if (c.req.method === 'POST' && (c.req.path === '/api/backups/restore' || c.req.path === '/api/fitness/workouts/import-track')) {
      return next();
    }
    return globalApiBodyLimit(c, next);
  });

  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      const msg =
        err.status === 400 && /json/i.test(err.message)
          ? 'JSON malformado en el cuerpo de la petición'
          : err.message || 'Error en la petición';
      return c.json({ error: msg }, err.status);
    }
    console.error('[API] Error no controlado:', err);
    return c.json({ error: 'Error interno del servidor' }, 500);
  });

  app.get('/api/health', (c) => {
    return c.json({ status: 'ok', app: 'petao', version: appVersion, timeZone: config.timeZone });
  });

  app.route('/api/auth', createAuthRoutes(auth, config, liveWorkout, appVersion));
  app.route('/api/webhooks/health', createHealthWebhookRoutes(settings, googleHealth));
  app.route(
    '/api/v1',
    createExternalV1Routes(
      auth,
      settings,
      fitness,
      googleHealth,
      healthCoach,
      config.timeZone,
      liveWorkout,
      trazaMusic,
      hevy
    )
  );

  // Protect all remaining /api/* routes
  app.use('/api/*', requireAuth(auth));

  app.route('/api/health-sync', createHealthOAuthCallbackRoutes(googleHealth));
  app.route('/api/settings', createSettingsRoutes(settings, googleHealth, ntfy, trazaMusic, hevy, liveWorkout));
  app.route('/api/sync', createSyncRoutes(syncState, settings, googleHealth));
  app.route(
    '/api/fitness',
    createFitnessRoutes(fitness, googleHealth, fitnessBanner, settings, perimeterReminder, trazaMusic, hevy, liveWorkout)
  );
  app.route('/api/checkins', createCheckinsRoutes(checkins));
  app.route('/api/health-coach', createHealthCoachRoutes(healthCoach, options.shutdownSignal));
  app.route('/api/wrapped', createWrappedRoutes(wrapped));
  app.route(
    '/api/backups',
    createBackupRoutes(backups, dbCtx.sqlite, settings, config.timeZone, () => {
      settings.invalidateCache();
    })
  );

  app.all('/api/*', (c) => c.json({ error: 'Ruta API no encontrada' }, 404));

  // Serve built frontend assets in production (or when clientDistDir exists)
  const distDir = options.clientDistDir ?? path.resolve(process.cwd(), 'dist/client');
  if (fs.existsSync(distDir)) {
    const resolvedDist = path.resolve(distDir);
    const tryStatFile = async (filePath: string): Promise<fs.Stats | null> => {
      try {
        const st = await fs.promises.stat(filePath);
        return st.isFile() ? st : null;
      } catch {
        return null;
      }
    };
    const streamFile = (filePath: string): ReadableStream =>
      Readable.toWeb(fs.createReadStream(filePath)) as unknown as ReadableStream;

    app.get('*', async (c) => {
      const reqPath = c.req.path === '/' ? '/index.html' : c.req.path;
      const safeRel = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
      const candidate = path.resolve(resolvedDist, `.${safeRel.startsWith(path.sep) ? '' : path.sep}${safeRel}`);

      const candidateAllowed =
        candidate === resolvedDist || candidate.startsWith(resolvedDist + path.sep);
      const candidateStat = candidateAllowed ? await tryStatFile(candidate) : null;
      if (candidateStat) {
        const ext = path.extname(candidate).toLowerCase();
        c.header('Content-Type', MIME_TYPES[ext] ?? 'application/octet-stream');
        c.header('Content-Length', String(candidateStat.size));
        if (safeRel.includes(`${path.sep}assets${path.sep}`) || safeRel.startsWith('/assets/')) {
          c.header('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (reqPath === '/sw.js' || reqPath === '/manifest.webmanifest' || reqPath === '/index.html') {
          c.header('Cache-Control', 'no-cache');
        }
        return c.body(streamFile(candidate));
      }

      if (reqPath.startsWith('/assets/') || path.extname(reqPath) !== '') {
        c.header('Cache-Control', 'no-store');
        return c.text('Not Found', 404);
      }

      const indexHtml = path.join(resolvedDist, 'index.html');
      const indexStat = await tryStatFile(indexHtml);
      if (indexStat) {
        c.header('Content-Type', 'text/html; charset=utf-8');
        c.header('Cache-Control', 'no-cache');
        c.header('Content-Length', String(indexStat.size));
        return c.body(streamFile(indexHtml));
      }
      return c.text('Not Found', 404);
    });
  }

  return {
    app,
    config,
    dbCtx,
    settings,
    auth,
    syncState,
    fitness,
    liveWorkout,
    fitnessBanner,
    googleHealth,
    healthCoach,
    checkins,
    ntfy,
    perimeterReminder,
    trazaMusic,
    wrapped,
    hevy,
    backups,
    scheduler,
  };
}
