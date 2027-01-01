import type Database from 'better-sqlite3';
import type { AppLocale } from '../../../shared/i18n.js';
import type { AnnualWrappedPayloadDTO } from '../../../shared/types.js';
import { getLocalHourMinuteInTz } from '../../utils/time.js';
import type { LlmPriority } from '../health-coach/llm-queue.js';
import type { NtfyService } from '../ntfy.js';
import type { SettingsService } from '../settings.js';
import {
  ATHLETIC_PROFILE_PROMPT_VERSION,
  WRAPPED_PAYLOAD_VERSION,
  resolveWrappedClickUrl,
} from './helpers.js';
import type { WrappedLocale } from './i18n-narrative.js';

export const UNLOCK_TARGET_WORKOUTS = 5;
export const UNLOCK_TARGET_TRACKED_DAYS = 14;
export const CONFIDENCE_RANK: Record<string, number> = { alta: 3, media: 2, baja: 1 };

export type LocalesCacheMap = Partial<Record<WrappedLocale, AnnualWrappedPayloadDTO>>;

export function parseLocalesCache(
  raw: string | null | undefined,
  fallbackPayload?: AnnualWrappedPayloadDTO | null
): LocalesCacheMap {
  const map: LocalesCacheMap = {};
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        if (parsed.es && typeof parsed.es === 'object') {
          map.es = parsed.es as AnnualWrappedPayloadDTO;
        }
        if (parsed.en && typeof parsed.en === 'object') {
          map.en = parsed.en as AnnualWrappedPayloadDTO;
        }
      }
    } catch {
      // Ignorar cache corrupta
    }
  }
  if (fallbackPayload) {
    const loc: WrappedLocale = fallbackPayload.locale === 'en' ? 'en' : 'es';
    if (!map[loc]) map[loc] = fallbackPayload;
  }
  return map;
}

export function isPayloadValidV3(
  payload: AnnualWrappedPayloadDTO | undefined,
  healthEnabled: boolean
): payload is AnnualWrappedPayloadDTO {
  if (!payload) return false;
  if ((payload.payloadVersion ?? 0) < WRAPPED_PAYLOAD_VERSION) return false;
  if (!Array.isArray(payload.overview?.monthlyWorkouts)) return false;
  if (!payload.coach?.athleticRadar || !payload.coach?.athleticProfile) return false;
  if (payload.coach.athleticProfile.promptVersion !== ATHLETIC_PROFILE_PROMPT_VERSION) return false;
  if (!healthEnabled && (payload.health?.loggedDays ?? 0) > 0) return false;
  return true;
}

export function saveSnapshotLocale(
  sqlite: Database.Database,
  year: number,
  isPreview: boolean,
  payload: AnnualWrappedPayloadDTO,
  nowSec: number,
  existingNotifiedAt: number | null
): void {
  const existing = sqlite
    .prepare('SELECT payload_json, locales_cache_json FROM annual_wrapped_snapshots WHERE year = ? LIMIT 1')
    .get(year) as { payload_json: string; locales_cache_json: string | null } | undefined;

  let fallbackPayload: AnnualWrappedPayloadDTO | null = null;
  if (existing?.payload_json) {
    try {
      fallbackPayload = JSON.parse(existing.payload_json) as AnnualWrappedPayloadDTO;
    } catch {
      fallbackPayload = null;
    }
  }
  const cacheMap = parseLocalesCache(existing?.locales_cache_json, fallbackPayload);
  const locale: WrappedLocale = payload.locale === 'en' ? 'en' : 'es';
  cacheMap[locale] = payload;

  sqlite
    .prepare(
      `INSERT INTO annual_wrapped_snapshots (
         year, status, is_preview, payload_json, narrative_json, locales_cache_json,
         generated_at, notified_at, updated_at
       ) VALUES (?, 'ready', ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(year) DO UPDATE SET
         status = excluded.status,
         is_preview = excluded.is_preview,
         payload_json = excluded.payload_json,
         narrative_json = excluded.narrative_json,
         locales_cache_json = excluded.locales_cache_json,
         generated_at = excluded.generated_at,
         updated_at = excluded.updated_at`
    )
    .run(
      year,
      isPreview ? 1 : 0,
      JSON.stringify(payload),
      JSON.stringify(payload.coach.narrative),
      JSON.stringify(cacheMap),
      nowSec,
      existingNotifiedAt,
      nowSec
    );
}

export async function runNewYearTriggerAndNotify(
  deps: {
    sqlite: Database.Database;
    settings: SettingsService;
    ntfy?: NtfyService;
    timeZone: string;
    hasLlm: boolean;
    getOrGenerateWrapped: (
      year: number,
      opts: { useLlm?: boolean; priority?: LlmPriority; locale?: AppLocale }
    ) => Promise<{ payload: AnnualWrappedPayloadDTO }>;
    generateWrapped: (
      year: number,
      opts: {
        force?: boolean;
        useLlm?: boolean;
        isPreviewOverride?: boolean;
        nowUnixSec?: number;
        priority?: LlmPriority;
        locale?: AppLocale;
      }
    ) => Promise<{ payload: AnnualWrappedPayloadDTO }>;
  },
  now = new Date()
): Promise<{ triggered: boolean; year?: number; notified?: boolean }> {
  const hm = getLocalHourMinuteInTz(now, deps.timeZone);
  const mmdd = hm.iso.slice(5);
  const inTriggerWindow =
    (mmdd === '01-01' && hm.hour >= 9) || (mmdd >= '01-02' && mmdd <= '01-07');
  if (!inTriggerWindow) return { triggered: false };

  const targetYear = Number(hm.iso.slice(0, 4)) - 1;
  const cfg = deps.settings.getInternal();
  const yearStart = `${targetYear}-01-01`;
  const yearEnd = `${targetYear}-12-31`;
  const hasYearData = cfg.healthModuleEnabled
    ? deps.sqlite
        .prepare(
          `SELECT 1 FROM fitness_workouts WHERE date_iso >= ? AND date_iso <= ?
           UNION ALL
           SELECT 1 FROM health_daily_logs WHERE date_iso >= ? AND date_iso <= ?
           UNION ALL
           SELECT 1 FROM body_metrics WHERE date_iso >= ? AND date_iso <= ?
           UNION ALL
           SELECT 1 FROM daily_checkins WHERE date_iso >= ? AND date_iso <= ?
           LIMIT 1`
        )
        .get(yearStart, yearEnd, yearStart, yearEnd, yearStart, yearEnd, yearStart, yearEnd)
    : deps.sqlite
        .prepare(
          `SELECT 1 FROM fitness_workouts WHERE date_iso >= ? AND date_iso <= ?
           UNION ALL
           SELECT 1 FROM body_metrics WHERE date_iso >= ? AND date_iso <= ?
           UNION ALL
           SELECT 1 FROM daily_checkins WHERE date_iso >= ? AND date_iso <= ?
           LIMIT 1`
        )
        .get(yearStart, yearEnd, yearStart, yearEnd, yearStart, yearEnd);
  if (!hasYearData) return { triggered: false, year: targetYear, notified: false };

  const existing = deps.sqlite
    .prepare(
      'SELECT year, is_preview, notified_at, payload_json FROM annual_wrapped_snapshots WHERE year = ? LIMIT 1'
    )
    .get(targetYear) as
    | { year: number; is_preview: number; notified_at: number | null; payload_json: string }
    | undefined;

  const ntfyReady = Boolean(deps.ntfy && cfg.ntfyEnabled && cfg.ntfyBaseUrl && cfg.ntfyTopic);
  let wasDeterministicBefore = false;

  if (existing && existing.is_preview === 0) {
    let needsUpgrade = false;
    try {
      const parsed = JSON.parse(existing.payload_json) as {
        isUnlocked?: boolean;
        coach?: { athleticProfile?: { source?: string } };
      };
      const unlocked = parsed.isUnlocked !== false;
      wasDeterministicBefore = unlocked && parsed.coach?.athleticProfile?.source === 'deterministic';
      needsUpgrade = deps.hasLlm && wasDeterministicBefore;
    } catch {
      needsUpgrade = false;
    }

    if (existing.notified_at !== null && !needsUpgrade) {
      return { triggered: false, year: targetYear, notified: false };
    }
    if (existing.notified_at === null && !ntfyReady && !needsUpgrade) {
      return { triggered: false, year: targetYear, notified: false };
    }
  }

  const nowSec = Math.floor(now.getTime() / 1000);
  const en = cfg.locale === 'en';
  const wrapped =
    existing && existing.is_preview === 0
      ? await deps.getOrGenerateWrapped(targetYear, {
          useLlm: true,
          priority: 'background',
          locale: cfg.locale,
        })
      : await deps.generateWrapped(targetYear, {
          force: true,
          useLlm: true,
          isPreviewOverride: false,
          nowUnixSec: nowSec,
          priority: 'background',
          locale: cfg.locale,
        });

  const upgradedToLlm =
    wasDeterministicBefore && wrapped.payload.coach.athleticProfile?.source === 'llm';

  if (existing && existing.is_preview === 0 && existing.notified_at !== null) {
    return { triggered: upgradedToLlm, year: targetYear, notified: false };
  }

  const postponeNtfyForLlm =
    mmdd === '01-01' &&
    hm.hour >= 9 &&
    hm.hour < 12 &&
    wrapped.payload.isUnlocked &&
    wrapped.payload.coach.athleticProfile?.source === 'deterministic';

  let notified = false;
  if (deps.ntfy && ntfyReady && existing?.notified_at == null && !postponeNtfyForLlm) {
    try {
      const clickUrl = resolveWrappedClickUrl(cfg.ntfyClickUrl, targetYear);
      const totalAllPrs = wrapped.payload.strength.totalPrs + wrapped.payload.climbing.prCount;
      await deps.ntfy.send({
        title: en
          ? `Your Petao Wrapped ${targetYear} is ready`
          : `Tu Petao Wrapped ${targetYear} ya está listo`,
        message: en
          ? `${wrapped.payload.overview.totalWorkouts} workouts · ${wrapped.payload.strength.volumeTons} t lifted · ${totalAllPrs} PRs. Tap to view your annual recap.`
          : `${wrapped.payload.overview.totalWorkouts} sesiones · ${wrapped.payload.strength.volumeTons} t movidas · ${totalAllPrs} PRs. Pulsa para ver tu resumen anual.`,
        tags: ['tada', 'muscle'],
        priority: 3,
        ...(clickUrl
          ? {
              clickUrl,
              actionLabel: en ? `View Wrapped ${targetYear}` : `Ver Wrapped ${targetYear}`,
            }
          : {}),
      });
      deps.sqlite
        .prepare('UPDATE annual_wrapped_snapshots SET notified_at = ?, updated_at = ? WHERE year = ?')
        .run(nowSec, nowSec, targetYear);
      notified = true;
    } catch (err) {
      console.warn(
        '[Wrapped] Error enviando push ntfy de Año Nuevo:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  return { triggered: true, year: targetYear, notified };
}
