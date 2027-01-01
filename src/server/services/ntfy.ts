import type { AppDateFormat, AppLocale } from '../../shared/i18n.js';
import type { CoachPostPeriodWakeupDTO, CoachRunDetailDTO } from '../../shared/types.js';
import { getTodayIsoMadrid, shiftDateIso } from '../utils/time.js';
import type { SettingsService } from './settings.js';

export interface NtfySendParams {
  title: string;
  message: string;
  tags?: string[];
  priority?: 1 | 2 | 3 | 4 | 5;
  clickUrl?: string;
  actionLabel?: string;
  baseUrlOverride?: string;
  topicOverride?: string;
  tokenOverride?: string | null;
}

export interface NtfyNotificationOverrides {
  ntfyBaseUrl?: string;
  ntfyTopic?: string;
  ntfyToken?: string | null;
  ntfyClickUrl?: string;
}

export type NtfyTestKind = 'coach' | 'perimeter_eve' | 'perimeter_day';

export interface PerimeterReminderMessageParams {
  targetDateIso: string;
  intervalDays: number;
  lastMeasuredDateIso: string | null;
  daysSinceLast: number | null;
  locale?: AppLocale;
  dateFormat?: AppDateFormat;
}

export interface NtfySendResult {
  ok: true;
  baseUrl: string;
  topic: string;
}

function formatMinutesHm(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${m}m`;
}

function truncateCodePoints(str: string, max: number): string {
  return Array.from(str).slice(0, max).join('');
}

function formatShortDate(iso: string, dateFormat: AppDateFormat = 'dd/mm/yyyy'): string {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return iso;
  return dateFormat === 'mm/dd/yyyy' ? `${match[2]}/${match[3]}` : `${match[3]}/${match[2]}`;
}

export function resolveBodyPerimetersClickUrl(rawClickUrl: string): string {
  const trimmed = rawClickUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return new URL('/body?logPerimeters=1', parsed.origin).toString();
  } catch {
    return '';
  }
}

export function buildPerimeterEveMessage(params: PerimeterReminderMessageParams): string {
  const en = params.locale === 'en';
  const targetShort = formatShortDate(params.targetDateIso, params.dateFormat);
  if (en) {
    const lines: string[] = [
      `Tomorrow (${targetShort}) is your body perimeter check-in (every ${params.intervalDays} days).`,
    ];
    if (params.lastMeasuredDateIso && params.daysSinceLast !== null) {
      lines.push(
        `Last measurement: ${formatShortDate(params.lastMeasuredDateIso, params.dateFormat)} (${params.daysSinceLast} days ago).`
      );
    } else {
      lines.push('This will be your baseline measurement to track waist and proportions.');
    }
    lines.push('');
    lines.push(
      'Prep: keep the tape measure handy tonight so you can measure right after waking, fasted, after the bathroom and before training.'
    );
    return lines.join('\n');
  }
  const lines: string[] = [
    `Mañana (${targetShort}) toca registrar tus perímetros corporales (cadencia cada ${params.intervalDays} días).`,
  ];
  if (params.lastMeasuredDateIso && params.daysSinceLast !== null) {
    lines.push(
      `Última medición: ${formatShortDate(params.lastMeasuredDateIso, params.dateFormat)} (hace ${params.daysSinceLast} días).`
    );
  } else {
    lines.push('Será tu medición base inicial para seguir la evolución de cintura y proporciones.');
  }
  lines.push('');
  lines.push(
    'Preparación: deja la cinta métrica a mano esta noche para medirte mañana nada más levantarte, en ayunas, tras ir al baño y antes de entrenar.'
  );
  return lines.join('\n');
}

export function buildPerimeterDayMessage(params: PerimeterReminderMessageParams): string {
  const en = params.locale === 'en';
  const targetShort = formatShortDate(params.targetDateIso, params.dateFormat);
  if (en) {
    const lines: string[] = [
      `Today (${targetShort}) is your body perimeter check-in (every ${params.intervalDays} days).`,
    ];
    if (params.lastMeasuredDateIso && params.daysSinceLast !== null) {
      lines.push(
        `Last reference: ${formatShortDate(params.lastMeasuredDateIso, params.dateFormat)} (${params.daysSinceLast} days ago).`
      );
    }
    lines.push('');
    lines.push('Quick protocol for a reliable measurement:');
    lines.push('• Fasted, after the bathroom and before training or coffee.');
    lines.push('• Waist: at navel level, relaxed core, end of a normal exhale.');
    lines.push('• Chest, hip, arm and thigh: level tape snug to skin without compressing.');
    lines.push('• In a rush: measuring waist alone already updates WHtR and RFM body fat %.');
    return lines.join('\n');
  }
  const lines: string[] = [
    `Hoy (${targetShort}) toca medir perímetros (cadencia cada ${params.intervalDays} días).`,
  ];
  if (params.lastMeasuredDateIso && params.daysSinceLast !== null) {
    lines.push(
      `Última referencia: ${formatShortDate(params.lastMeasuredDateIso, params.dateFormat)} (hace ${params.daysSinceLast} días).`
    );
  }
  lines.push('');
  lines.push('Protocolo rápido para una medición fiable:');
  lines.push('• En ayunas, tras ir al baño y antes de entrenar o beber café.');
  lines.push('• Cintura: a la altura del ombligo, abdomen relajado y al final de una exhalación normal.');
  lines.push('• Pecho, cadera, brazo y muslo: cinta horizontal, pegada a la piel sin comprimir.');
  lines.push('• Con prisa: medir solo la cintura ya actualiza WHtR y el % de grasa RFM.');
  return lines.join('\n');
}

function normalizeHttpUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('La URL del servidor ntfy no es válida');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('La URL de ntfy debe usar http:// o https://');
  }
  return trimmed;
}

export class NtfyService {
  constructor(
    private readonly settings: SettingsService,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeZone?: string
  ) {}

  async send(params: NtfySendParams): Promise<NtfySendResult> {
    const cfg = this.settings.getInternal();
    const rawBaseUrl = params.baseUrlOverride?.trim() || cfg.ntfyBaseUrl;
    const rawTopic = params.topicOverride?.trim() || cfg.ntfyTopic;
    const rawToken =
      params.tokenOverride === null
        ? ''
        : params.tokenOverride?.trim()
          ? params.tokenOverride.trim()
          : cfg.ntfyToken;
    const clickUrl = (params.clickUrl ?? cfg.ntfyClickUrl ?? '').trim();

    const baseUrl = normalizeHttpUrl(rawBaseUrl);
    const topic = rawTopic.replace(/^\/+|\/+$/g, '');
    if (!topic) {
      throw new Error('Falta configurar el topic de ntfy');
    }
    if (/[\s/]/.test(topic)) {
      throw new Error('El topic de ntfy no puede contener espacios ni barras internas');
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
    };
    if (rawToken) {
      headers.Authorization = `Bearer ${rawToken}`;
    }

    const payload: Record<string, unknown> = {
      topic,
      title: truncateCodePoints(params.title, 160),
      message: truncateCodePoints(params.message, 3500),
      priority: params.priority ?? 3,
      tags: params.tags ?? ['brain', 'sunrise'],
    };

    if (clickUrl) {
      try {
        const parsedClick = new URL(clickUrl);
        if (parsedClick.protocol === 'http:' || parsedClick.protocol === 'https:') {
          const defaultLabel = cfg.locale === 'en' ? 'Open AI Coach' : 'Abrir Coach IA';
          const actionLabel = params.actionLabel?.trim() || defaultLabel;
          payload.click = clickUrl;
          payload.actions = [{ action: 'view', label: actionLabel, url: clickUrl }];
        }
      } catch {
        // Ignore invalid optional click URL
      }
    }

    const res = await this.fetchImpl(baseUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8_000),
    });

    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).trim().slice(0, 180);
      throw new Error(`Error ntfy (HTTP ${res.status})${detail ? `: ${detail}` : ''}`);
    }

    return { ok: true, baseUrl, topic };
  }

  async sendPerimeterReminderNotification(params: {
    phase: 'eve' | 'day';
    targetDateIso: string;
    intervalDays: number;
    lastMeasuredDateIso: string | null;
    daysSinceLast: number | null;
    isTest?: boolean;
    locale?: AppLocale;
    overrides?: NtfyNotificationOverrides;
  }): Promise<NtfySendResult> {
    const cfg = this.settings.getInternal();
    const locale: AppLocale = params.locale ?? cfg.locale;
    const en = locale === 'en';
    const rawClick = params.overrides?.ntfyClickUrl ?? cfg.ntfyClickUrl ?? '';
    const clickUrl = resolveBodyPerimetersClickUrl(rawClick);

    const baseTitle = en
      ? params.phase === 'eve'
        ? 'Tomorrow: measure body perimeters'
        : 'Today: measure body perimeters'
      : params.phase === 'eve'
        ? 'Mañana toca medir perímetros'
        : 'Hoy toca medir perímetros';
    const title = params.isTest ? `${baseTitle} · ${en ? 'Test' : 'Prueba'}` : baseTitle;
    const msgParams: PerimeterReminderMessageParams = {
      ...params,
      locale,
      dateFormat: cfg.dateFormat,
    };
    const message =
      params.phase === 'eve'
        ? buildPerimeterEveMessage(msgParams)
        : buildPerimeterDayMessage(msgParams);
    const tags =
      params.phase === 'eve'
        ? ['straight_ruler', 'calendar']
        : ['straight_ruler', 'alarm_clock'];

    return this.send({
      title,
      message,
      tags,
      priority: 3,
      clickUrl,
      actionLabel: en ? 'Log perimeters' : 'Registrar perímetros',
      baseUrlOverride: params.overrides?.ntfyBaseUrl,
      topicOverride: params.overrides?.ntfyTopic,
      tokenOverride: params.overrides?.ntfyToken,
    });
  }

  async sendTestNotification(
    overrides?: NtfyNotificationOverrides & { kind?: NtfyTestKind; locale?: AppLocale }
  ): Promise<NtfySendResult> {
    const cfg = this.settings.getInternal();
    const locale: AppLocale = overrides?.locale ?? cfg.locale;
    const en = locale === 'en';
    const kind = overrides?.kind ?? 'coach';
    if (kind === 'perimeter_eve' || kind === 'perimeter_day') {
      const todayIso = getTodayIsoMadrid(new Date(), this.timeZone);
      const targetDateIso = kind === 'perimeter_eve' ? shiftDateIso(todayIso, 1) : todayIso;
      return this.sendPerimeterReminderNotification({
        phase: kind === 'perimeter_eve' ? 'eve' : 'day',
        targetDateIso,
        intervalDays: cfg.perimeterReminderIntervalDays,
        lastMeasuredDateIso: null,
        daysSinceLast: null,
        isTest: true,
        locale,
        overrides,
      });
    }

    return this.send({
      title: en ? 'Petao AI Coach · ntfy test' : 'Petao Coach IA · Prueba de ntfy',
      message: en
        ? 'Test notification from Petao AI Coach. You will receive your wake-up Executive Report here.'
        : 'Notificación de prueba desde Petao Coach IA. Recibirás aquí tu Informe Ejecutivo al despertar.',
      tags: ['white_check_mark', 'brain'],
      priority: 3,
      baseUrlOverride: overrides?.ntfyBaseUrl,
      topicOverride: overrides?.ntfyTopic,
      tokenOverride: overrides?.ntfyToken,
      clickUrl: overrides?.ntfyClickUrl,
    });
  }

  /**
   * Envía una alerta operativa preventiva (p. ej. OAuth caducado o fallo de informe automático)
   * respetando un cooldown en `app_settings` (24 h por defecto) para evitar ruido repetido.
   */
  async notifyOperationalAlert(params: {
    key: string;
    title: string;
    message: string;
    cooldownSec?: number;
  }): Promise<boolean> {
    const cfg = this.settings.getInternal();
    if (!cfg.ntfyEnabled || !cfg.ntfyBaseUrl || !cfg.ntfyTopic) {
      return false;
    }
    const settingKey = `ops.alert_last_sent.${params.key}`;
    const cooldownSec = params.cooldownSec ?? 86_400;
    const nowSec = Math.floor(Date.now() / 1000);
    const lastSentRaw = this.settings.getRaw(settingKey);
    const lastSent = lastSentRaw ? Number(lastSentRaw) : 0;
    if (Number.isFinite(lastSent) && lastSent > 0 && nowSec - lastSent < cooldownSec) {
      return false;
    }
    const res = await this.send({
      title: params.title,
      message: params.message,
      tags: ['warning'],
      priority: 4,
    });
    if (res.ok) {
      this.settings.setRaw(settingKey, String(nowSec));
      return true;
    }
    return false;
  }

  clearOperationalAlertCooldown(key: string): void {
    const settingKey = `ops.alert_last_sent.${key}`;
    if (this.settings.getRaw(settingKey)) {
      this.settings.setRaw(settingKey, '0');
    }
  }

  async notifyCoachRunCompleted(
    run: CoachRunDetailDTO,
    opts: { isWakeupUpdate?: boolean; isEveningClose?: boolean; locale?: AppLocale } = {}
  ): Promise<boolean> {
    const cfg = this.settings.getInternal();
    const en = (opts.locale ?? cfg.locale) === 'en';
    if (!cfg.ntfyEnabled || !cfg.ntfyBaseUrl || !cfg.ntfyTopic) {
      return false;
    }
    if (run.status !== 'done' || !run.output) {
      return false;
    }

    const periodPrefix = en
      ? run.period === 'day'
        ? run.edition === 'morning'
          ? `Morning AI Report (${run.rangeStart})`
          : run.edition === 'evening' || opts.isEveningClose
            ? `Evening AI Report (${run.rangeStart})`
            : `AI Report (${run.rangeStart})`
        : run.period === 'week'
          ? `Weekly AI Report (${run.rangeStart} → ${run.rangeEnd})`
          : `Monthly AI Report (${run.rangeStart.slice(0, 7)})`
      : run.period === 'day'
        ? run.edition === 'morning'
          ? `Informe IA matinal (${run.rangeStart})`
          : run.edition === 'evening' || opts.isEveningClose
            ? `Informe IA nocturno (${run.rangeStart})`
            : `Informe IA (${run.rangeStart})`
        : run.period === 'week'
          ? `Informe Semanal IA (${run.rangeStart} → ${run.rangeEnd})`
          : `Informe Mensual IA (${run.rangeStart.slice(0, 7)})`;

    const title = opts.isWakeupUpdate
      ? `${periodPrefix} (${en ? 'updated' : 'actualizado'}): ${run.output.titular}`
      : `${periodPrefix}: ${run.output.titular}`;
    const lines: string[] = [];

    const inputObj =
      run.input && typeof run.input === 'object'
        ? (run.input as {
            postPeriodWakeup?: CoachPostPeriodWakeupDTO;
            sleep?: { durationMin?: { current?: number | null } };
            recovery?: { hrvMs?: { current?: number | null } };
            readiness?: { score?: number | null };
          })
        : null;
    const wakeup = inputObj?.postPeriodWakeup;
    if (wakeup && typeof wakeup.sleepMinutes === 'number') {
      const wakeupParts = [
        `${en ? 'Wake-up' : 'Despertar'} ${wakeup.dateIso}: ${formatMinutesHm(wakeup.sleepMinutes)}`,
        wakeup.hrvMs != null ? `HRV ${wakeup.hrvMs} ms` : null,
        wakeup.readiness?.score != null ? `Readiness ${wakeup.readiness.score}` : null,
      ].filter(Boolean);
      lines.push(wakeupParts.join(' · '));
    } else if (run.period === 'day' && run.edition === 'morning') {
      const sleepMinutes = inputObj?.sleep?.durationMin?.current;
      const hrvMs = inputObj?.recovery?.hrvMs?.current;
      const readinessScore = inputObj?.readiness?.score ?? run.readiness?.score;
      if (typeof sleepMinutes === 'number') {
        const wakeupParts = [
          `${en ? 'Wake-up' : 'Despertar'} ${run.rangeStart}: ${formatMinutesHm(sleepMinutes)}`,
          typeof hrvMs === 'number' ? `HRV ${hrvMs} ms` : null,
          typeof readinessScore === 'number' ? `Readiness ${readinessScore}` : null,
        ].filter(Boolean);
        lines.push(wakeupParts.join(' · '));
      }
    }

    lines.push(run.output.resumen);

    const recs = run.output.sugerencias.slice(0, 2);
    if (recs.length > 0) {
      lines.push('');
      lines.push(en ? 'Recommendations:' : 'Recomendaciones:');
      for (const rec of recs) {
        lines.push(`• ${rec.texto}`);
      }
    }

    try {
      await this.send({
        title,
        message: lines.join('\n'),
        tags: ['brain', 'sunrise'],
        priority: 3,
      });
      return true;
    } catch (err) {
      console.error('[ntfy] Error enviando notificación:', err);
      return false;
    }
  }
}
