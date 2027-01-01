import type {
  AnnualWrappedAthleticProfileDTO,
  AnnualWrappedAthleticRadarDTO,
} from '../../../shared/types.js';
import type { AppLocale } from '../../../shared/i18n.js';

export type AthleticCardCanvasMode = 'radar' | 'chronicle' | 'audit';

const TIER_PALETTE: Record<
  AnnualWrappedAthleticProfileDTO['tier'],
  { labelEs: string; labelEn: string; accent: string; glow: string; border: string }
> = {
  elite: {
    labelEs: 'ÉLITE',
    labelEn: 'ELITE',
    accent: '#34d399',
    glow: 'rgba(16, 185, 129, 0.22)',
    border: 'rgba(52, 211, 153, 0.55)',
  },
  avanzado: {
    labelEs: 'AVANZADO',
    labelEn: 'ADVANCED',
    accent: '#38bdf8',
    glow: 'rgba(56, 189, 248, 0.20)',
    border: 'rgba(56, 189, 248, 0.50)',
  },
  consolidado: {
    labelEs: 'CONSOLIDADO',
    labelEn: 'CONSOLIDATED',
    accent: '#2dd4bf',
    glow: 'rgba(45, 212, 191, 0.18)',
    border: 'rgba(45, 212, 191, 0.45)',
  },
  base: {
    labelEs: 'BASE',
    labelEn: 'BASE',
    accent: '#a1a1aa',
    glow: 'rgba(161, 161, 170, 0.15)',
    border: 'rgba(113, 113, 122, 0.50)',
  },
};

const RADAR_AXES: Array<{
  key: keyof AnnualWrappedAthleticRadarDTO;
  labelEs: string;
  labelEn: string;
  color: string;
}> = [
  { key: 'consistency', labelEs: 'Constancia', labelEn: 'Consistency', color: '#34d399' },
  { key: 'strength', labelEs: 'Fuerza', labelEn: 'Strength', color: '#fb923c' },
  { key: 'endurance', labelEs: 'Motor', labelEn: 'Endurance', color: '#2dd4bf' },
  { key: 'progression', labelEs: 'Progresión', labelEn: 'Progression', color: '#fbbf24' },
  { key: 'recovery', labelEs: 'Recup.', labelEn: 'Recovery', color: '#38bdf8' },
  { key: 'versatility', labelEs: 'Versatilidad', labelEn: 'Versatility', color: '#22d3ee' },
];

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

/**
 * Renderiza la Tarjeta de Identidad Atlética de Petao Wrapped en formato 4:5 (1080×1350 px).
 * Soporta 3 modos exportables: `radar`, `chronicle` y `audit`.
 */
export async function renderWrappedAthleticCardBlob(
  profile: AnnualWrappedAthleticProfileDTO,
  radar: AnnualWrappedAthleticRadarDTO,
  year: number,
  locale: AppLocale = 'es',
  mode: AthleticCardCanvasMode = 'radar'
): Promise<Blob> {
  const width = 1080;
  const height = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo inicializar canvas 2D');

  const isEn = locale === 'en';
  const pal = TIER_PALETTE[profile.tier] ?? TIER_PALETTE.consolidado;
  const accent = mode === 'audit' ? '#fb923c' : pal.accent;
  const border = mode === 'audit' ? 'rgba(251, 146, 60, 0.5)' : pal.border;
  const glowColor = mode === 'audit' ? 'rgba(249, 115, 22, 0.20)' : pal.glow;

  // Fondo grafito oscuro
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, width, height);

  const topGlow = ctx.createRadialGradient(width * 0.5, 170, 40, width * 0.5, 220, 620);
  topGlow.addColorStop(0, glowColor);
  topGlow.addColorStop(1, 'rgba(9, 9, 11, 0)');
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, width, height);

  // Marco principal
  const pad = 48;
  const cardW = width - pad * 2;
  const cardH = height - pad * 2;
  drawRoundedRect(ctx, pad, pad, cardW, cardH, 40);
  ctx.fillStyle = 'rgba(18, 18, 22, 0.90)';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = border;
  ctx.stroke();

  const innerX = pad + 56;
  const innerW = cardW - 112;
  let y = pad + 64;

  // Badge superior + disciplina
  const badgeText = `${isEn ? pal.labelEn : pal.labelEs} · ${year}`;
  ctx.font = '700 22px system-ui, -apple-system, sans-serif';
  const badgeW = ctx.measureText(badgeText).width + 44;
  drawRoundedRect(ctx, innerX, y, badgeW, 46, 23);
  ctx.fillStyle = glowColor;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = border;
  ctx.stroke();
  ctx.fillStyle = accent;
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, innerX + 22, y + 24);

  if (profile.disciplineTag) {
    ctx.font = '600 22px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#d4d4d8';
    ctx.textAlign = 'right';
    ctx.fillText(
      fitSingleLine(ctx, profile.disciplineTag, innerW - badgeW - 32),
      innerX + innerW,
      y + 24
    );
    ctx.textAlign = 'left';
  }
  y += 68;

  // Título e identidad
  ctx.textBaseline = 'top';
  ctx.font = '900 54px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#ffffff';
  const titleLines = wrapLines(ctx, profile.title, innerW, 2);
  for (const line of titleLines) {
    ctx.fillText(line, innerX, y);
    y += 60;
  }
  y += 6;

  // Motto
  ctx.font = '500 24px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#cbd5e1';
  const mottoLines = wrapLines(ctx, profile.motto, innerW, 2);
  for (const line of mottoLines) {
    ctx.fillText(line, innerX, y);
    y += 30;
  }
  y += 20;

  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fillRect(innerX, y, innerW, 2);
  y += 24;

  const footerY = pad + cardH - 58;

  if (mode === 'radar') {
    // Polígono hexagonal radar (centro en mitad superior)
    const cx = width / 2;
    const cy = y + 210;
    const radius = 152;
    const n = RADAR_AXES.length;

    const getPoint = (idx: number, ratio: number) => {
      const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / n;
      return {
        x: cx + Math.cos(angle) * radius * ratio,
        y: cy + Math.sin(angle) * radius * ratio,
      };
    };

    // Anillos concéntricos
    [0.25, 0.5, 0.75, 1].forEach((level) => {
      ctx.beginPath();
      for (let i = 0; i < n; i += 1) {
        const pt = getPoint(i, level);
        if (i === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      ctx.closePath();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = level === 1 ? 2 : 1.2;
      ctx.stroke();
    });

    // Radios
    for (let i = 0; i < n; i += 1) {
      const pt = getPoint(i, 1);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(pt.x, pt.y);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // Área del atleta
    ctx.beginPath();
    RADAR_AXES.forEach((ax, i) => {
      const raw = radar[ax.key];
      const clamped = Number.isFinite(raw) ? Math.max(15, Math.min(99, raw)) : 15;
      const pt = getPoint(i, clamped / 100);
      if (i === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.closePath();
    ctx.fillStyle = 'rgba(52, 211, 153, 0.24)';
    ctx.fill();
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Puntos y etiquetas
    RADAR_AXES.forEach((ax, i) => {
      const raw = radar[ax.key];
      const clamped = Number.isFinite(raw) ? Math.max(15, Math.min(99, raw)) : 15;
      const pt = getPoint(i, clamped / 100);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 7, 0, Math.PI * 2);
      ctx.fillStyle = ax.color;
      ctx.fill();

      const lblPt = getPoint(i, 1.3);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 20px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#e4e4e7';
      ctx.fillText(isEn ? ax.labelEn : ax.labelEs, lblPt.x, lblPt.y - 12);
      ctx.font = '900 24px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = ax.color;
      ctx.fillText(String(clamped), lblPt.x, lblPt.y + 15);
    });
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    y += 450;

    // 4 Pilares en cuadrícula 2x2
    const maxPillarsBottom = footerY - 30;
    const colGap = 22;
    const rowGap = 18;
    const boxW = (innerW - colGap) / 2;
    const boxH = Math.min(162, Math.floor((maxPillarsBottom - y - rowGap) / 2));

    const pillars = [
      {
        heading: isEn ? 'Signature strength' : 'Disciplina insignia',
        color: '#34d399',
        data: profile.signatureStrength,
      },
      {
        heading: isEn ? 'Key habit' : 'Hábito clave',
        color: '#38bdf8',
        data: profile.keyHabit,
      },
      {
        heading: isEn ? 'Competitive edge' : 'Ventaja competitiva',
        color: '#fbbf24',
        data: profile.competitiveEdge,
      },
      {
        heading: isEn ? 'Blind spot' : 'Punto ciego',
        color: '#fb923c',
        data: profile.blindSpot,
      },
    ];

    pillars.forEach((pl, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const bx = innerX + col * (boxW + colGap);
      const by = y + row * (boxH + rowGap);
      drawRoundedRect(ctx, bx, by, boxW, boxH, 22);
      ctx.fillStyle = 'rgba(9, 9, 11, 0.85)';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(63, 63, 70, 0.9)';
      ctx.stroke();

      ctx.font = '700 17px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = pl.color;
      ctx.fillText(pl.heading.toUpperCase(), bx + 22, by + 20);

      ctx.font = '800 24px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(fitSingleLine(ctx, pl.data.title, boxW - 44), bx + 22, by + 50);

      ctx.font = '400 19px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#a1a1aa';
      const detailLines = wrapLines(ctx, pl.data.detail, boxW - 44, 3);
      detailLines.forEach((ln, li) => ctx.fillText(ln, bx + 22, by + 84 + li * 23));
    });
  } else {
    // Modo editorial: Crónica de temporada o Auditoría sin filtro
    const isAudit = mode === 'audit';
    const sectionLabel = isAudit
      ? isEn
        ? 'HONEST PERFORMANCE AUDIT'
        : 'AUDITORÍA SIN FILTRO'
      : isEn
        ? 'SEASON CHRONICLE'
        : 'CRÓNICA DE TEMPORADA';
    const bodyText = isAudit ? profile.honestAudit : profile.seasonChronicle;
    const paragraphs = bodyText
      .split(/\n{2,}|\n/)
      .map((p) => p.trim())
      .filter(Boolean);

    const boxH = Math.max(240, footerY - y - 42);
    drawRoundedRect(ctx, innerX, y, innerW, boxH, 28);
    ctx.fillStyle = isAudit ? 'rgba(249, 115, 22, 0.08)' : 'rgba(16, 185, 129, 0.08)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = isAudit ? 'rgba(251, 146, 60, 0.35)' : 'rgba(52, 211, 153, 0.35)';
    ctx.stroke();

    ctx.font = '700 20px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = isAudit ? '#fdba74' : '#6ee7b7';
    ctx.fillText(sectionLabel, innerX + 36, y + 36);

    ctx.font = '400 26px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#f4f4f5';
    let textY = y + 86;
    const maxTextY = y + boxH - 36;
    for (const para of paragraphs) {
      if (textY >= maxTextY - 30) break;
      const lines = wrapLines(ctx, para, innerW - 72, 6);
      for (const ln of lines) {
        if (textY >= maxTextY) break;
        ctx.fillText(ln, innerX + 36, textY);
        textY += 36;
      }
      textY += 20;
    }
  }

  // Pie de tarjeta
  ctx.font = '800 22px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#a1a1aa';
  ctx.fillText(`PETAO WRAPPED ${year}`, innerX, footerY);

  ctx.font = '500 20px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#71717a';
  ctx.textAlign = 'right';
  const sourceText =
    profile.source === 'llm'
      ? isEn
        ? 'AI Coach · Athletic Profile'
        : 'Coach IA · Identidad Atlética'
      : isEn
        ? 'Local Snapshot'
        : 'Resumen local';
  ctx.fillText(sourceText, innerX + innerW, footerY);
  ctx.textAlign = 'left';

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('No se pudo exportar la tarjeta a PNG'));
      },
      'image/png',
      0.95
    );
  });
}
