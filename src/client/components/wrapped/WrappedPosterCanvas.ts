import type { AnnualWrappedPayloadDTO } from '../../../shared/types.js';
import type { AppLocale } from '../../../shared/i18n.js';

const ACCENT_COLORS: Record<string, string> = {
  emerald: '#34d399',
  orange: '#fb923c',
  amber: '#fbbf24',
  sky: '#38bdf8',
  cyan: '#22d3ee',
  violet: '#a78bfa',
  teal: '#2dd4bf',
};

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function fitSingleLine(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  const clean = text.trim();
  if (ctx.measureText(clean).width <= maxWidth) return clean;
  let end = clean.length;
  while (end > 1 && ctx.measureText(`${clean.slice(0, end).trimEnd()}…`).width > maxWidth) {
    end -= 1;
  }
  return `${clean.slice(0, end).trimEnd()}…`;
}

export function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!;
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (lines.length === maxLines - 1) {
      const remaining = [current, ...words.slice(i)].filter(Boolean).join(' ');
      lines.push(fitSingleLine(ctx, remaining, maxWidth));
      return lines;
    } else {
      if (current) lines.push(fitSingleLine(ctx, current, maxWidth));
      current = word;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(fitSingleLine(ctx, current, maxWidth));
  }
  return lines;
}

const POSTER_STAT_LABEL_EN: Record<string, string> = {
  Sesiones: 'Sessions',
  'Horas activas': 'Active hours',
  Tonelaje: 'Tonnage',
  'Cardio / GPS': 'Cardio / GPS',
  'Distancia GPS': 'GPS distance',
  'Desnivel +': 'Elevation +',
  'Series efectivas': 'Effective sets',
  'Series totales': 'Work sets',
  'Récords (PR)': 'Records (PR)',
  'Vías encadenadas': 'Routes sent',
  'Pasos anuales': 'Annual steps',
  'Artista top': 'Top artist',
  'Mejor racha': 'Best streak',
};

function localizePosterSubtitle(raw: string, year: number, isPreview: boolean, locale: AppLocale): string {
  if (locale !== 'en') return raw;
  return isPreview ? `Preview ${year}` : `Final summary ${year}`;
}

function localizePosterLabel(raw: string, locale: AppLocale): string {
  if (locale !== 'en') return raw;
  return POSTER_STAT_LABEL_EN[raw] ?? raw;
}

function localizePosterValue(raw: string, locale: AppLocale): string {
  if (locale !== 'en') return raw;
  return raw.replace(/\bsem\b/g, 'wks').replace(/\bseries\b/g, 'sets');
}

export interface PosterVerdictChip {
  text: string;
  accent: string;
}

/**
 * Selecciona hasta 3 mini-datos para el bloque Veredicto del Año del póster,
 * evitando duplicar las métricas que ya aparecen en las 6 tarjetas superiores.
 */
export function buildPosterVerdictChips(
  payload: AnnualWrappedPayloadDTO,
  locale: AppLocale = 'es'
): PosterVerdictChip[] {
  const chips: PosterVerdictChip[] = [];

  if (payload.overview.bestWeeklyStreak > 0 && payload.music.hasData) {
    chips.push({
      text:
        locale === 'en'
          ? `🔥 ${payload.overview.bestWeeklyStreak} wk streak`
          : `🔥 Racha ${payload.overview.bestWeeklyStreak} sem`,
      accent: 'amber',
    });
  }

  if (payload.strength.biggestE1RmGain && payload.strength.biggestE1RmGain.deltaPct > 0) {
    chips.push({
      text: `📈 ${payload.strength.biggestE1RmGain.name} +${payload.strength.biggestE1RmGain.deltaPct}%`,
      accent: 'orange',
    });
  } else if (
    payload.strength.topExercise &&
    payload.music.hasData &&
    payload.music.topTracks[0]
  ) {
    chips.push({
      text: `🏋️ ${payload.strength.topExercise.name}`,
      accent: 'orange',
    });
  }

  if (payload.health.avgHrvMs !== null) {
    chips.push({
      text: `❤️ HRV ${Math.round(payload.health.avgHrvMs)} ms`,
      accent: 'cyan',
    });
  } else if (payload.health.totalSleepHours > 0 && payload.health.totalSleepDays > 0) {
    chips.push({
      text: `😴 ${(payload.health.totalSleepHours / payload.health.totalSleepDays).toFixed(1)} h/n`,
      accent: 'cyan',
    });
  }

  if (payload.climbing.sessionsCount > 0 && payload.climbing.bestGradeLabel) {
    chips.push({
      text:
        locale === 'en'
          ? `🧗 Max ${payload.climbing.bestGradeLabel}`
          : `🧗 Máx ${payload.climbing.bestGradeLabel}`,
      accent: 'sky',
    });
  }

  if (payload.overview.peakMonth) {
    chips.push({
      text:
        locale === 'en'
          ? `📅 Peak: ${payload.overview.peakMonth.monthLabel}`
          : `📅 Pico: ${payload.overview.peakMonth.monthLabel}`,
      accent: 'emerald',
    });
  }

  if (payload.climbing.sessionsCount > 0 && payload.health.totalKm >= 1) {
    chips.push({
      text: `👟 ${Math.round(payload.health.totalKm)} km`,
      accent: 'sky',
    });
  }

  const card5ShowedClimbingOrSteps =
    payload.climbing.sessionsCount > 0 || payload.health.totalSteps > 0;
  if (card5ShowedClimbingOrSteps && payload.strength.totalSets > 0) {
    chips.push({
      text:
        locale === 'en'
          ? `🧱 ${payload.strength.totalSets} sets`
          : `🧱 ${payload.strength.totalSets} series`,
      accent: 'orange',
    });
  }

  return chips.slice(0, 3);
}

export async function renderWrappedPosterBlob(
  payload: AnnualWrappedPayloadDTO,
  locale: AppLocale = 'es'
): Promise<Blob> {
  const width = 1080;
  const height = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo inicializar el lienzo 2D');
  }

  // Dark graphite background
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, width, height);

  // Ambient neon glows
  const glowTop = ctx.createRadialGradient(220, 260, 40, 220, 260, 620);
  glowTop.addColorStop(0, 'rgba(16, 185, 129, 0.24)');
  glowTop.addColorStop(1, 'rgba(16, 185, 129, 0)');
  ctx.fillStyle = glowTop;
  ctx.fillRect(0, 0, width, height);

  const glowBottom = ctx.createRadialGradient(860, 1540, 40, 860, 1540, 650);
  glowBottom.addColorStop(0, 'rgba(139, 92, 246, 0.24)');
  glowBottom.addColorStop(1, 'rgba(139, 92, 246, 0)');
  ctx.fillStyle = glowBottom;
  ctx.fillRect(0, 0, width, height);

  const glowMid = ctx.createRadialGradient(860, 620, 20, 860, 620, 480);
  glowMid.addColorStop(0, 'rgba(245, 158, 11, 0.14)');
  glowMid.addColorStop(1, 'rgba(245, 158, 11, 0)');
  ctx.fillStyle = glowMid;
  ctx.fillRect(0, 0, width, height);

  // Outer subtle border
  drawRoundedRect(ctx, 44, 44, width - 88, height - 88, 44);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Header badge
  ctx.fillStyle = '#34d399';
  ctx.font = '700 28px system-ui, -apple-system, sans-serif';
  const subtitleText = localizePosterSubtitle(
    payload.poster.subtitle,
    payload.year,
    payload.isPreview,
    locale
  ).toUpperCase();
  ctx.fillText(fitSingleLine(ctx, subtitleText, width - 192), 96, 148);

  // Main title
  ctx.fillStyle = '#fafafa';
  ctx.font = '800 84px system-ui, -apple-system, sans-serif';
  ctx.fillText('PETAO', 96, 244);
  ctx.fillStyle = '#34d399';
  ctx.fillText(`WRAPPED ${payload.year}`, 96, 336);

  // Athletic Identity pill
  drawRoundedRect(ctx, 96, 386, width - 192, 150, 28);
  ctx.fillStyle = 'rgba(16, 185, 129, 0.12)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.42)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#6ee7b7';
  ctx.font = '600 24px system-ui, -apple-system, sans-serif';
  ctx.fillText(locale === 'en' ? 'ATHLETIC IDENTITY' : 'IDENTIDAD ATLÉTICA', 132, 434);
  ctx.fillStyle = '#ffffff';
  const archetypeMaxW = width - 264;
  ctx.font = '800 44px system-ui, -apple-system, sans-serif';
  if (ctx.measureText(payload.coach.archetypeTitle).width > archetypeMaxW) {
    ctx.font = '800 36px system-ui, -apple-system, sans-serif';
  }
  ctx.fillText(fitSingleLine(ctx, payload.coach.archetypeTitle, archetypeMaxW), 132, 496);

  // 2x3 Stats grid
  const stats = payload.poster.stats.slice(0, 6);
  const cardW = 426;
  const cardH = 220;
  const gapX = 36;
  const gapY = 32;
  const startX = 96;
  const startY = 588;

  stats.forEach((st, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = startX + col * (cardW + gapX);
    const y = startY + row * (cardH + gapY);
    const accent = ACCENT_COLORS[st.accent] ?? '#34d399';

    drawRoundedRect(ctx, x, y, cardW, cardH, 28);
    ctx.fillStyle = 'rgba(24, 24, 27, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(63, 63, 70, 0.8)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.fillRect(x + 28, y + 32, 56, 6);

    ctx.fillStyle = '#a1a1aa';
    ctx.font = '600 24px system-ui, -apple-system, sans-serif';
    ctx.fillText(
      fitSingleLine(ctx, localizePosterLabel(st.label, locale).toUpperCase(), cardW - 56),
      x + 28,
      y + 84
    );

    const valText = localizePosterValue(st.value, locale);
    const maxValW = cardW - 56;
    ctx.fillStyle = '#fafafa';
    ctx.font = '800 54px system-ui, -apple-system, sans-serif';
    if (ctx.measureText(valText).width > maxValW) {
      ctx.font = '800 38px system-ui, -apple-system, sans-serif';
    }
    const valLines = wrapLines(ctx, valText, maxValW, 2);
    const valLineHeight = valLines.length >= 2 ? 44 : 52;
    const valStartY = valLines.length >= 2 ? y + 140 : y + 150;
    valLines.forEach((ln, li) => {
      ctx.fillText(ln, x + 28, valStartY + li * valLineHeight);
    });
  });

  // Coach verdict, archetype tagline, mini-barras 12 meses, extra chips & soundtrack callout
  const boxX = 96;
  const boxY = 1326;
  const boxW = width - 192;
  const boxH = 438;
  const boxBottom = boxY + boxH;
  const innerX = 132;
  const innerW = width - 264;

  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 32);
  ctx.fillStyle = 'rgba(24, 24, 27, 0.80)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(63, 63, 70, 0.72)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#34d399';
  ctx.font = '700 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(locale === 'en' ? 'SEASON VERDICT' : 'VEREDICTO DE TEMPORADA', innerX, boxY + 44);

  const headlineText = (payload.coach.narrative.headline ?? '').trim();
  ctx.fillStyle = '#fafafa';
  ctx.font = '700 32px system-ui, -apple-system, sans-serif';
  const headlineLines = headlineText ? wrapLines(ctx, headlineText, innerW, 2) : [];
  headlineLines.forEach((ln, li) => {
    ctx.fillText(ln, innerX, boxY + 90 + li * 40);
  });
  let cursorY =
    headlineLines.length > 0 ? boxY + 90 + (headlineLines.length - 1) * 40 : boxY + 90;

  // Mini-gráfico de barras de los 12 meses
  const monthly = payload.overview.monthlyWorkouts ?? [];
  if (monthly.length === 12) {
    const maxW = Math.max(1, ...monthly.map((m) => m.workouts));
    const chartTop = cursorY + 18;
    const chartH = 50;
    const barGap = 10;
    const barW = Math.floor((innerW - barGap * 11) / 12);
    monthly.forEach((m, idx) => {
      const bx = innerX + idx * (barW + barGap);
      const isPeak = m.workouts > 0 && m.workouts === maxW;
      const bh = m.workouts > 0 ? Math.max(10, Math.round((m.workouts / maxW) * chartH)) : 4;
      drawRoundedRect(ctx, bx, chartTop + chartH - bh, barW, bh, 5);
      ctx.fillStyle =
        m.workouts === 0 ? 'rgba(63, 63, 70, 0.55)' : isPeak ? '#34d399' : 'rgba(52, 211, 153, 0.55)';
      ctx.fill();

      ctx.fillStyle = '#71717a';
      ctx.font = '600 15px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(m.label.slice(0, 1).toUpperCase(), bx + barW / 2, chartTop + chartH + 17);
    });
    ctx.textAlign = 'left';
    cursorY = chartTop + chartH + 24;
  } else {
    const taglineRaw = (
      payload.coach.narrative.archetypeTagline ||
      payload.coach.archetypeReason ||
      ''
    ).trim();
    if (taglineRaw && taglineRaw.toLowerCase() !== headlineText.toLowerCase()) {
      ctx.fillStyle = '#a1a1aa';
      ctx.font = '500 24px system-ui, -apple-system, sans-serif';
      const taglineLines = wrapLines(ctx, taglineRaw, innerW, 2);
      if (taglineLines.length > 0) {
        const taglineStartY = cursorY + 42;
        taglineLines.forEach((ln, li) => {
          ctx.fillText(ln, innerX, taglineStartY + li * 32);
        });
        cursorY = taglineStartY + (taglineLines.length - 1) * 32;
      }
    }
  }

  let calloutText = '';
  let calloutColor = '#fbbf24';
  if (payload.music.hasData && payload.music.topTracks[0]) {
    const tr = payload.music.topTracks[0];
    calloutText =
      locale === 'en'
        ? `🎵 Anthem: ${tr.artistName} — ${tr.title}`
        : `🎵 Himno: ${tr.artistName} — ${tr.title}`;
    calloutColor = '#fbbf24';
  } else if (payload.strength.topExercise) {
    calloutText =
      locale === 'en'
        ? `🏋️ Signature: ${payload.strength.topExercise.name} (${payload.strength.topExercise.setsCount} sets)`
        : `🏋️ Insignia: ${payload.strength.topExercise.name} (${payload.strength.topExercise.setsCount} series)`;
    calloutColor = '#fb923c';
  }

  ctx.font = '600 24px system-ui, -apple-system, sans-serif';
  const calloutLines = calloutText ? wrapLines(ctx, calloutText, innerW, 2) : [];
  const dividerY =
    calloutLines.length >= 2
      ? boxBottom - 96
      : calloutLines.length === 1
        ? boxBottom - 76
        : boxBottom - 20;

  const chips = buildPosterVerdictChips(payload, locale);
  if (chips.length > 0) {
    const chipH = 40;
    const chipGap = 14;
    const padX = 18;
    const minChipY = cursorY + 10;
    const maxChipY = dividerY - chipH - 12;
    const chipY = Math.max(minChipY, Math.round((minChipY + maxChipY) / 2));

    if (chipY + chipH <= dividerY - 4) {
      ctx.font = '600 21px system-ui, -apple-system, sans-serif';
      const naturalWidths = chips.map((ch) => Math.ceil(ctx.measureText(ch.text).width) + padX * 2);
      const availableW = innerW - (chips.length - 1) * chipGap;
      const totalNatural = naturalWidths.reduce((sum, w) => sum + w, 0);

      let chipWidths = naturalWidths;
      if (totalNatural > availableW) {
        const sorted = [...naturalWidths].sort((a, b) => a - b);
        let remaining = availableW;
        let cap = availableW / chips.length;
        for (let i = 0; i < sorted.length; i += 1) {
          const left = sorted.length - i;
          if (sorted[i]! <= remaining / left) {
            remaining -= sorted[i]!;
          } else {
            cap = remaining / left;
            break;
          }
        }
        chipWidths = naturalWidths.map((w) => Math.floor(Math.min(w, cap)));
      }

      let chipX = innerX;
      chips.forEach((ch, idx) => {
        const chipW = chipWidths[idx]!;
        const accentHex = ACCENT_COLORS[ch.accent] ?? '#34d399';
        drawRoundedRect(ctx, chipX, chipY, chipW, chipH, 14);
        ctx.fillStyle = 'rgba(39, 39, 42, 0.85)';
        ctx.fill();

        ctx.save();
        ctx.globalAlpha = 0.4;
        ctx.strokeStyle = accentHex;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();

        ctx.fillStyle = '#e4e4e7';
        ctx.font = '600 21px system-ui, -apple-system, sans-serif';
        ctx.fillText(fitSingleLine(ctx, ch.text, chipW - padX * 2), chipX + padX, chipY + 27);

        chipX += chipW + chipGap;
      });
    }
  }

  if (calloutLines.length > 0) {
    ctx.beginPath();
    ctx.moveTo(innerX, dividerY);
    ctx.lineTo(width - innerX, dividerY);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = calloutColor;
    ctx.font = '600 24px system-ui, -apple-system, sans-serif';
    if (calloutLines.length >= 2) {
      ctx.fillText(calloutLines[0]!, innerX, boxBottom - 58);
      ctx.fillText(calloutLines[1]!, innerX, boxBottom - 26);
    } else {
      ctx.fillText(calloutLines[0]!, innerX, boxBottom - 34);
    }
  }

  // Footer
  ctx.fillStyle = '#71717a';
  ctx.font = '600 24px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    locale === 'en'
      ? 'PETAO · TRAINING · BIOMETRICS · MUSIC'
      : 'PETAO · ENTRENO · BIOMETRÍA · MÚSICA',
    96,
    1812
  );
  ctx.fillStyle = '#34d399';
  ctx.font = '700 26px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`${payload.year}`, width - 96, 1812);
  ctx.textAlign = 'left';

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error('No se pudo generar la imagen PNG'));
      else resolve(blob);
    }, 'image/png');
  });
}
