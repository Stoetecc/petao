import 'dotenv/config';
import { serve } from '@hono/node-server';
import { createPetaoApp } from './app.js';
import { createGracefulShutdown } from './shutdown.js';

const shutdownController = new AbortController();
const ctx = createPetaoApp({ shutdownSignal: shutdownController.signal });
ctx.scheduler.start();

const server = serve(
  {
    fetch: ctx.app.fetch,
    port: ctx.config.port,
    hostname: '0.0.0.0',
  },
  (info) => {
    console.log(`[Petao] Servidor escuchando en http://0.0.0.0:${info.port} (TZ=${ctx.config.timeZone})`);
  }
);

const shutdown = createGracefulShutdown({
  scheduler: ctx.scheduler,
  dbCtx: ctx.dbCtx,
  server,
  shutdownController,
});

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
