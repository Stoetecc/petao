import { getLocale } from '../i18n/index.js';

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
  }
}

export interface ApiRequestInit extends RequestInit {
  timeoutMs?: number;
}

/**
 * Devuelve `true` cuando el error indica ausencia de red, timeout o caída transitoria del upstream
 * (nunca para errores de validación/negocio 4xx o 500 internos).
 */
export function isOfflineOrTransientNetworkError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return (
      error.status === 0 ||
      error.status === 408 ||
      error.status === 502 ||
      error.status === 503 ||
      error.status === 504
    );
  }
  return error instanceof Error || (error !== null && typeof error === 'object');
}

export async function apiFetch<T>(url: string, init?: ApiRequestInit): Promise<T> {
  const { timeoutMs, ...fetchInit } = init ?? {};
  let controller: AbortController | null = null;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  if (timeoutMs && timeoutMs > 0 && !fetchInit.signal) {
    controller = new AbortController();
    timerId = setTimeout(() => controller?.abort(), timeoutMs);
  }

  let res: Response;
  try {
    res = await fetch(url, {
      credentials: 'include',
      ...fetchInit,
      signal: fetchInit.signal ?? controller?.signal,
      headers: {
        'X-Petao-Locale': getLocale(),
        ...(fetchInit.body ? { 'Content-Type': 'application/json' } : {}),
        ...(fetchInit.headers ?? {}),
      },
    });
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const obj = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : null;
    let msg: string | null = null;
    if (obj && obj.error !== undefined && obj.error !== null) {
      if (typeof obj.error === 'string') {
        msg = obj.error.trim() || null;
      } else if (typeof obj.error === 'object') {
        const errObj = obj.error as { issues?: Array<{ message?: unknown }>; message?: unknown };
        if (Array.isArray(errObj.issues) && typeof errObj.issues[0]?.message === 'string') {
          msg = errObj.issues[0].message;
        } else if (typeof errObj.message === 'string') {
          msg = errObj.message;
        }
      }
    }
    if (!msg && obj && typeof obj.message === 'string' && obj.message.trim()) {
      msg = obj.message.trim();
    }
    if (!msg && typeof data === 'string' && data.trim() && !data.trim().startsWith('<')) {
      msg = data.trim().slice(0, 200);
    }
    throw new ApiError(msg || `Error HTTP ${res.status}`, res.status);
  }

  return data as T;
}
