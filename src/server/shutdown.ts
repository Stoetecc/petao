export interface GracefulShutdownDeps {
  scheduler: { stop(): Promise<void> | void };
  dbCtx: { close(): void };
  server: {
    close(cb: () => void): void;
    closeAllConnections?: () => void;
  };
  shutdownController: AbortController;
  timeoutMs?: number;
  exit?: (code: number) => void;
  log?: (msg: string) => void;
}

/**
 * Crea un manejador idempotente para apagar servidor, streams SSE, scheduler y SQLite
 * antes de que Docker envíe SIGKILL.
 */
export function createGracefulShutdown(deps: GracefulShutdownDeps): () => void {
  const timeoutMs = deps.timeoutMs ?? 5_000;
  const exit = deps.exit ?? ((code: number) => process.exit(code));
  const log = deps.log ?? ((msg: string) => console.log(msg));

  let shuttingDown = false;
  let finalized = false;
  let forceTimer: ReturnType<typeof setTimeout> | null = null;

  const finalize = () => {
    if (finalized) return;
    finalized = true;
    if (forceTimer) {
      clearTimeout(forceTimer);
      forceTimer = null;
    }
    try {
      deps.dbCtx.close();
    } catch {
      // Ignorar errores al cerrar SQLite durante el apagado
    }
    exit(0);
  };

  return () => {
    if (shuttingDown) return;
    shuttingDown = true;

    log('[Petao] Cerrando servidor...');
    deps.shutdownController.abort();

    let serverClosed = false;
    let schedulerStopped = false;
    const tryFinalize = () => {
      if (serverClosed && schedulerStopped) {
        finalize();
      }
    };

    forceTimer = setTimeout(() => {
      deps.server.closeAllConnections?.();
      finalize();
    }, timeoutMs);
    forceTimer.unref?.();

    const stopResult = deps.scheduler.stop();
    if (
      stopResult &&
      typeof (stopResult as PromiseLike<void>).then === 'function'
    ) {
      Promise.resolve(stopResult)
        .catch(() => {})
        .finally(() => {
          schedulerStopped = true;
          tryFinalize();
        });
    } else {
      schedulerStopped = true;
    }

    deps.server.close(() => {
      serverClosed = true;
      tryFinalize();
    });
    deps.server.closeAllConnections?.();
  };
}
