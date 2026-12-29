import type {
  AnnualWrappedCharacterCardDTO,
  AnnualWrappedRpgStatsDTO,
} from '../../../shared/types.js';
import type { AppLocale } from '../../../shared/i18n.js';

const RARITY_PALETTE: Record<
  AnnualWrappedCharacterCardDTO['rarity'],
  { labelEs: string; labelEn: string; accent: string; glow: string; border: string }
> = {
  legendario: {
    labelEs: 'LEGENDARIO',
    labelEn: 'LEGENDARY',
    accent: '#fbbf24',
    glow: 'rgba(245, 158, 11, 0.24)',
    border: 'rgba(251, 191, 36, 0.55)',
  },
  epico: {
    labelEs: 'ÉPICO',
    labelEn: 'EPIC',
    accent: '#a78bfa',
    glow: 'rgba(139, 92, 246, 0.26)',
    border: 'rgba(167, 139, 250, 0.55)',
  },
  raro: {
    labelEs: 'RARO',
    labelEn: 'RARE',
    accent: '#38bdf8',
    glow: 'rgba(56, 189, 248, 0.22)',
    border: 'rgba(56, 189, 248, 0.5)',
  },
  comun: {
    labelEs: 'COMÚN',
    labelEn: 'COMMON',
    accent: '#a1a1aa',
    glow: 'rgba(161, 161, 170, 0.16)',
    border: 'rgba(113, 113, 122, 0.55)',
  },
};

const STAT_META: Array<{
  key: keyof AnnualWrappedRpgStatsDTO;
  code: string;
  labelEs: string;
  labelEn: string;
  color: string;
}> = [
  { key: 'str', code: 'STR', labelEs: 'Fuerza', labelEn: 'Strength', color: '#34d399' },
  { key: 'dex', code: 'DEX', labelEs: 'Pared', labelEn: 'Wall', color: '#fbbf24' },
  { key: 'con', code: 'CON', labelEs: 'Recup.', labelEn: 'Recov.', color: '#38bdf8' },
  { key: 'sta', code: 'STA', labelEs: 'Motor', labelEn: 'Engine', color: '#22d3ee' },
  { key: 'wis', code: 'WIS', labelEs: 'Mente', labelEn: 'Mind', color: '#a78bfa' },
  { key: 'brd', code: 'BRD', labelEs: 'Ritmo', labelEn: 'Rhythm', color: '#fb923c' },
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
 * Renderiza la Ficha RPG de Petao Wrapped como imagen PNG vertical (1080×1350 px).
 */
export async function renderWrappedRpgCardBlob(
  card: AnnualWrappedCharacterCardDTO,
  stats: AnnualWrappedRpgStatsDTO,
  year: number,
  locale: AppLocale = 'es'
): Promise<Blob> {
  const width = 1080;
  const height = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo inicializar canvas 2D');

  const isEn = locale === 'en';
  const pal = RARITY_PALETTE[card.rarity] ?? RARITY_PALETTE.epico;

  // Fondo grafito oscuro
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, width, height);

  // Halos según rareza
  const topGlow = ctx.createRadialGradient(width * 0.5, 160, 40, width * 0.5, 220, 620);
  topGlow.addColorStop(0, pal.glow);
  topGlow.addColorStop(1, 'rgba(9, 9, 11, 0)');
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, width, height);

  const botGlow = ctx.createRadialGradient(width * 0.85, height * 0.9, 20, width * 0.8, height * 0.85, 500);
  botGlow.addColorStop(0, 'rgba(52, 211, 153, 0.14)');
  botGlow.addColorStop(1, 'rgba(9, 9, 11, 0)');
  ctx.fillStyle = botGlow;
  ctx.fillRect(0, 0, width, height);

  // Marco principal de carta
  const pad = 48;
  const cardW = width - pad * 2;
  const cardH = height - pad * 2;
  drawRoundedRect(ctx, pad, pad, cardW, cardH, 40);
  ctx.fillStyle = 'rgba(18, 18, 22, 0.86)';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = pal.border;
  ctx.stroke();

  const innerX = pad + 56;
  const innerW = cardW - 112;
  let y = pad + 72;

  // Badge de rareza + clase
  const badgeText = `✦ ${isEn ? pal.labelEn : pal.labelEs} · ${year}`;
  ctx.font = '700 22px system-ui, -apple-system, sans-serif';
  const badgeW = ctx.measureText(badgeText).width + 44;
  drawRoundedRect(ctx, innerX, y, badgeW, 48, 24);
  ctx.fillStyle = pal.glow;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = pal.border;
  ctx.stroke();
  ctx.fillStyle = pal.accent;
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, innerX + 22, y + 25);

  ctx.font = '600 22px system-ui, -apple-system, sans-serif';
  const classLabel = fitSingleLine(ctx, card.characterClass, innerW - badgeW - 32);
  ctx.fillStyle = '#d4d4d8';
  ctx.textAlign = 'right';
  ctx.fillText(classLabel, innerX + innerW, y + 25);
  ctx.textAlign = 'left';
  y += 74;

  // Título épico
  ctx.textBaseline = 'top';
  ctx.font = '900 58px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#ffffff';
  const titleLines = wrapLines(ctx, card.title, innerW, 2);
  for (const line of titleLines) {
    ctx.fillText(line, innerX, y);
    y += 64;
  }
  y += 6;

  // Grito de batalla
  ctx.font = 'italic 500 25px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#ddd6fe';
  const cryLines = wrapLines(ctx, card.battleCry, innerW, 2);
  for (const line of cryLines) {
    ctx.fillText(line, innerX, y);
    y += 32;
  }
  y += 22;

  // Separador
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fillRect(innerX, y, innerW, 2);
  y += 24;

  // 6 atributos RPG (grid 2x3)
  const colGap = 24;
  const rowGap = 16;
  const boxW = (innerW - colGap) / 2;
  const boxH = 88;

  STAT_META.forEach((st, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const bx = innerX + col * (boxW + colGap);
    const by = y + row * (boxH + rowGap);
    const rawVal = stats[st.key];
    const val = Number.isFinite(rawVal) ? Math.max(0, Math.min(99, rawVal)) : 0;

    drawRoundedRect(ctx, bx, by, boxW, boxH, 20);
    ctx.fillStyle = 'rgba(9, 9, 11, 0.8)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(63, 63, 70, 0.9)';
    ctx.stroke();

    ctx.font = '700 21px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = st.color;
    ctx.fillText(st.code, bx + 22, by + 20);
    const codeW = ctx.measureText(st.code).width;
    ctx.font = '500 20px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#a1a1aa';
    ctx.fillText(` · ${isEn ? st.labelEn : st.labelEs}`, bx + 22 + codeW, by + 20);

    ctx.font = '900 28px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'right';
    ctx.fillText(String(val), bx + boxW - 22, by + 16);
    ctx.textAlign = 'left';

    const barX = bx + 22;
    const barY = by + 60;
    const barW = boxW - 44;
    drawRoundedRect(ctx, barX, barY, barW, 12, 6);
    ctx.fillStyle = '#27272a';
    ctx.fill();

    drawRoundedRect(ctx, barX, barY, Math.max(12, Math.round((barW * val) / 100)), 12, 6);
    ctx.fillStyle = st.color;
    ctx.fill();
  });

  y += 3 * boxH + 2 * rowGap + 24;

  // Arma y Reliquia (2 columnas)
  const itemH = 144;
  const drawEquipBox = (
    bx: number,
    heading: string,
    headingColor: string,
    name: string,
    note: string
  ) => {
    drawRoundedRect(ctx, bx, y, boxW, itemH, 22);
    ctx.fillStyle = 'rgba(9, 9, 11, 0.85)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(63, 63, 70, 0.9)';
    ctx.stroke();

    ctx.font = '700 18px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = headingColor;
    ctx.fillText(heading.toUpperCase(), bx + 22, y + 20);

    ctx.font = '800 24px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(fitSingleLine(ctx, name, boxW - 44), bx + 22, y + 52);

    ctx.font = '400 19px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#a1a1aa';
    const lines = wrapLines(ctx, note, boxW - 44, 2);
    lines.forEach((ln, i) => ctx.fillText(ln, bx + 22, y + 88 + i * 24));
  };

  drawEquipBox(
    innerX,
    isEn ? '⚔ Weapon' : '⚔ Arma',
    '#6ee7b7',
    card.weaponName,
    card.weaponNote
  );
  drawEquipBox(
    innerX + boxW + colGap,
    isEn ? '✦ Relic' : '✦ Reliquia',
    '#fcd34d',
    card.relicName,
    card.relicNote
  );
  y += itemH + 22;

  // Buff Pasivo
  const drawEffectBox = (
    bg: string,
    border: string,
    headingColor: string,
    heading: string,
    body: string
  ) => {
    const h = 118;
    drawRoundedRect(ctx, innerX, y, innerW, h, 22);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = border;
    ctx.stroke();

    ctx.font = '700 18px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = headingColor;
    ctx.fillText(fitSingleLine(ctx, heading.toUpperCase(), innerW - 48), innerX + 24, y + 20);

    ctx.font = '500 21px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#f4f4f5';
    const lines = wrapLines(ctx, body, innerW - 48, 2);
    lines.forEach((ln, i) => ctx.fillText(ln, innerX + 24, y + 52 + i * 26));
    y += h + 18;
  };

  drawEffectBox(
    'rgba(16, 185, 129, 0.12)',
    'rgba(52, 211, 153, 0.35)',
    '#6ee7b7',
    `⚡ ${isEn ? 'Passive buff' : 'Buff pasivo'}: ${card.passiveBuffTitle}`,
    card.passiveBuffText
  );
  drawEffectBox(
    'rgba(249, 115, 22, 0.12)',
    'rgba(251, 146, 60, 0.35)',
    '#fdba74',
    `☠ ${isEn ? 'Kryptonite' : 'Kriptonita'}: ${card.kryptoniteTitle}`,
    card.kryptoniteText
  );

  // Pie de carta
  const footerY = pad + cardH - 58;
  ctx.font = '800 22px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#a1a1aa';
  ctx.fillText(`PETAO WRAPPED ${year}`, innerX, footerY);

  ctx.font = '500 20px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#71717a';
  ctx.textAlign = 'right';
  const sourceText =
    card.source === 'llm'
      ? isEn
        ? 'AI Coach · Character Card'
        : 'Coach IA · Ficha RPG'
      : isEn
        ? 'Local Snapshot'
        : 'Resumen local';
  ctx.fillText(sourceText, innerX + innerW, footerY);
  ctx.textAlign = 'left';

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('No se pudo exportar la Ficha RPG a PNG'));
      },
      'image/png',
      0.95
    );
  });
}
