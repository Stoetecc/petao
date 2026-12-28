export type LlmPriority = 'interactive' | 'background';

interface QueuedTask<T> {
  priority: LlmPriority;
  fn: () => Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

/**
 * Cola única de acceso al LLM local (LM Studio) con dos carriles de prioridad:
 * - `interactive` (Chat SSE, Pre-entreno, Post-entreno) adelanta siempre a
 * - `background` (informes automáticos matinal/nocturno, Wrapped anual).
 *
 * Evita concurrencia simultánea contra la GPU local y cancela limpiamente tareas en espera
 * si su `AbortSignal` se dispara antes de obtener turno.
 */
export class LlmPriorityQueue {
  private readonly interactive: Array<QueuedTask<unknown>> = [];
  private readonly background: Array<QueuedTask<unknown>> = [];
  private running = false;

  get pendingCount(): number {
    return this.interactive.length + this.background.length;
  }

  get pendingInteractiveCount(): number {
    return this.interactive.length;
  }

  get pendingBackgroundCount(): number {
    return this.background.length;
  }

  enqueue<T>(
    fn: () => Promise<T>,
    options: { priority?: LlmPriority; signal?: AbortSignal } = {}
  ): Promise<T> {
    const priority = options.priority ?? 'background';
    const signal = options.signal;

    if (signal?.aborted) {
      return Promise.reject(
        signal.reason instanceof Error
          ? signal.reason
          : new DOMException('Petición LLM cancelada en cola', 'AbortError')
      );
    }

    return new Promise<T>((resolve, reject) => {
      const task: QueuedTask<T> = { priority, fn, resolve, reject, signal };
      const lane = priority === 'interactive' ? this.interactive : this.background;

      if (signal) {
        const onAbort = () => {
          const idx = lane.indexOf(task as QueuedTask<unknown>);
          if (idx !== -1) {
            lane.splice(idx, 1);
            reject(
              signal.reason instanceof Error
                ? signal.reason
                : new DOMException('Petición LLM cancelada en cola', 'AbortError')
            );
          }
        };
        task.onAbort = onAbort;
        signal.addEventListener('abort', onAbort, { once: true });
      }

      lane.push(task as QueuedTask<unknown>);
      void this.drain();
    });
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;

    try {
      while (this.interactive.length > 0 || this.background.length > 0) {
        const next =
          this.interactive.shift() ?? this.background.shift();
        if (!next) break;

        if (next.signal && next.onAbort) {
          next.signal.removeEventListener('abort', next.onAbort);
        }

        if (next.signal?.aborted) {
          next.reject(
            next.signal.reason instanceof Error
              ? next.signal.reason
              : new DOMException('Petición LLM cancelada en cola', 'AbortError')
          );
          continue;
        }

        try {
          const value = await next.fn();
          next.resolve(value);
        } catch (err) {
          next.reject(err);
        }
      }
    } finally {
      this.running = false;
    }
  }
}

/** Instancia global compartida por proceso entre Coach IA y Wrapped. */
export const sharedLlmQueue = new LlmPriorityQueue();
