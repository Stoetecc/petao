import { useCallback, useState } from 'react';
import { Dices, Download, Flame, RefreshCw, ScrollText, Share2, Shield, Skull, Sparkles, Sword, Zap } from 'lucide-react';
import type {
  AnnualWrappedCharacterCardDTO,
  AnnualWrappedRpgStatsDTO,
} from '../../../shared/types.js';
import { useI18n } from '../../i18n/index.js';
import { useToast } from '../Toast.js';
import { renderWrappedRpgCardBlob } from './WrappedRpgCardCanvas.js';

const RARITY_STYLES: Record<
  AnnualWrappedCharacterCardDTO['rarity'],
  { label: string; badge: string; border: string; glow: string }
> = {
  legendario: {
    label: 'LEGENDARIO',
    badge: 'bg-amber-500/20 border-amber-400/50 text-amber-200',
    border: 'border-amber-400/45',
    glow: 'from-amber-500/15 via-violet-500/10 to-zinc-950',
  },
  epico: {
    label: 'ÉPICO',
    badge: 'bg-violet-500/20 border-violet-400/50 text-violet-200',
    border: 'border-violet-500/45',
    glow: 'from-violet-500/20 via-fuchsia-500/10 to-zinc-950',
  },
  raro: {
    label: 'RARO',
    badge: 'bg-sky-500/20 border-sky-400/50 text-sky-200',
    border: 'border-sky-500/40',
    glow: 'from-sky-500/15 via-violet-500/10 to-zinc-950',
  },
  comun: {
    label: 'COMÚN',
    badge: 'bg-zinc-800 border-zinc-700 text-zinc-200',
    border: 'border-zinc-700',
    glow: 'from-zinc-800/30 via-zinc-950 to-zinc-950',
  },
};

const STAT_META: Array<{
  key: keyof AnnualWrappedRpgStatsDTO;
  code: string;
  label: string;
  barClass: string;
  textClass: string;
}> = [
  { key: 'str', code: 'STR', label: 'Fuerza', barClass: 'bg-emerald-400', textClass: 'text-emerald-300' },
  { key: 'dex', code: 'DEX', label: 'Pared', barClass: 'bg-amber-400', textClass: 'text-amber-300' },
  { key: 'con', code: 'CON', label: 'Recup.', barClass: 'bg-sky-400', textClass: 'text-sky-300' },
  { key: 'sta', code: 'STA', label: 'Motor', barClass: 'bg-cyan-400', textClass: 'text-cyan-300' },
  { key: 'wis', code: 'WIS', label: 'Mente', barClass: 'bg-violet-400', textClass: 'text-violet-300' },
  { key: 'brd', code: 'BRD', label: 'Ritmo', barClass: 'bg-orange-400', textClass: 'text-orange-300' },
];

function shortModelName(model: string | null | undefined): string | null {
  if (!model) return null;
  const parts = model.split('/');
  const last = parts[parts.length - 1] ?? model;
  return last.length > 22 ? `${last.slice(0, 21)}…` : last;
}

export function WrappedRpgCard({
  card,
  stats,
  year,
  onReroll,
  isRerolling,
}: {
  card: AnnualWrappedCharacterCardDTO;
  stats: AnnualWrappedRpgStatsDTO;
  year: number;
  onReroll: () => void;
  isRerolling: boolean;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [face, setFace] = useState<'stats' | 'lore'>('stats');
  const [loreMode, setLoreMode] = useState<'epic' | 'roast'>('epic');
  const [isExporting, setIsExporting] = useState(false);

  const exportCardBlob = useCallback(async () => {
    return renderWrappedRpgCardBlob(card, stats, year, locale);
  }, [card, stats, year, locale]);

  const handleDownloadPng = useCallback(async () => {
    setIsExporting(true);
    try {
      const blob = await exportCardBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `petao-rpg-${year}.png`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error(t('rpg.exportError'));
    } finally {
      setIsExporting(false);
    }
  }, [exportCardBlob, year, toast, t]);

  const handleSharePng = useCallback(async () => {
    setIsExporting(true);
    try {
      const blob = await exportCardBlob();
      const file = new File([blob], `petao-rpg-${year}.png`, { type: 'image/png' });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({
            title: `Petao RPG ${year} · ${card.title}`,
            files: [file],
          });
          return;
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') return;
          // Fallback descarga si falla share por otro motivo
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `petao-rpg-${year}.png`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error(t('rpg.exportError'));
    } finally {
      setIsExporting(false);
    }
  }, [exportCardBlob, year, card.title, toast, t]);

  const rarityStyle = RARITY_STYLES[card.rarity] ?? RARITY_STYLES.epico;
  const rarityLabel = t(`rpg.rarity.${card.rarity}` as Parameters<typeof t>[0]);
  const modelLabel = shortModelName(card.model);

  return (
    <div
      className={`rounded-2xl bg-gradient-to-b ${rarityStyle.glow} border ${rarityStyle.border} p-4 space-y-3.5 shadow-xl`}
    >
      {/* Cabecera holográfica */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold tracking-wider ${rarityStyle.badge}`}
            >
              <Sparkles className="w-3 h-3" />
              {rarityLabel} · {year}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-zinc-900/90 border border-zinc-800 text-[10px] text-zinc-300">
              {card.characterClass}
            </span>
          </div>
          <span className="text-[10px] text-zinc-400">
            {card.source === 'llm'
              ? `${t('rpg.coachLabel')}${modelLabel ? ` · ${modelLabel}` : ''}`
              : t('rpg.offline')}
          </span>
        </div>

        <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white leading-tight">
          {card.title}
        </h2>
        <p className="text-xs italic text-violet-200/90 leading-snug">{card.battleCry}</p>
      </div>

      {/* Selector de cara de la carta */}
      <div
        className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-zinc-900/90 border border-zinc-800"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setFace('stats');
          }}
          className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            face === 'stats'
              ? 'bg-violet-500/25 text-white border border-violet-400/40'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Shield className="w-3.5 h-3.5" />
          <span>{t('rpg.tabStats')}</span>
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setFace('lore');
          }}
          className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            face === 'lore'
              ? 'bg-amber-500/25 text-white border border-amber-400/40'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <ScrollText className="w-3.5 h-3.5" />
          <span>{t('rpg.tabLore')}</span>
        </button>
      </div>

      {face === 'stats' ? (
        <div className="space-y-3">
          {/* Atributos RPG 0-99 */}
          <div className="grid grid-cols-2 gap-2 tabular-nums">
            {STAT_META.map((st) => {
              const val = stats[st.key];
              return (
                <div
                  key={st.key}
                  className="rounded-xl bg-zinc-950/75 border border-zinc-800/90 px-2.5 py-2 space-y-1"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-400 font-semibold">
                      <span className={st.textClass}>{st.code}</span> · {t(`rpg.stat.${st.key}` as Parameters<typeof t>[0])}
                    </span>
                    <span className="font-black text-white">{val}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${st.barClass}`}
                      style={{ width: `${val}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Inventario equipado */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-2.5 space-y-0.5">
              <p className="text-[10px] uppercase tracking-wider text-emerald-300 font-semibold flex items-center gap-1">
                <Sword className="w-3 h-3" />
                {t('rpg.weapon')}
              </p>
              <p className="text-xs font-bold text-white leading-snug">{card.weaponName}</p>
              <p className="text-[11px] text-zinc-400 leading-snug">{card.weaponNote}</p>
            </div>
            <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-2.5 space-y-0.5">
              <p className="text-[10px] uppercase tracking-wider text-amber-300 font-semibold flex items-center gap-1">
                <Sparkles className="w-3 h-3" />
                {t('rpg.relic')}
              </p>
              <p className="text-xs font-bold text-white leading-snug">{card.relicName}</p>
              <p className="text-[11px] text-zinc-400 leading-snug">{card.relicNote}</p>
            </div>
          </div>

          {/* Buff y Kriptonita */}
          <div className="space-y-2">
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-2.5 space-y-0.5">
              <p className="text-[10px] uppercase tracking-wider text-emerald-300 font-semibold flex items-center gap-1">
                <Zap className="w-3 h-3" />
                {t('rpg.buff', { title: card.passiveBuffTitle })}
              </p>
              <p className="text-xs text-zinc-100 leading-snug">{card.passiveBuffText}</p>
            </div>

            <div className="rounded-xl bg-orange-500/10 border border-orange-500/30 p-2.5 space-y-0.5">
              <p className="text-[10px] uppercase tracking-wider text-orange-300 font-semibold flex items-center gap-1">
                <Skull className="w-3 h-3" />
                {t('rpg.kryptonite', { title: card.kryptoniteTitle })}
              </p>
              <p className="text-xs text-zinc-100 leading-snug">{card.kryptoniteText}</p>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Switch Crónica Épica / Roast del DM */}
          <div
            className="flex items-center gap-1.5"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLoreMode('epic');
              }}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                loreMode === 'epic'
                  ? 'bg-violet-500/20 border-violet-400/50 text-violet-100'
                  : 'bg-zinc-900/70 border-zinc-800 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Flame className="w-3.5 h-3.5 text-violet-300" />
              <span>{t('rpg.epicBtn')}</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLoreMode('roast');
              }}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                loreMode === 'roast'
                  ? 'bg-orange-500/20 border-orange-400/50 text-orange-100'
                  : 'bg-zinc-900/70 border-zinc-800 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Skull className="w-3.5 h-3.5 text-orange-300" />
              <span>{t('rpg.roastBtn')}</span>
            </button>
          </div>

          <div
            onPointerDown={(e) => e.stopPropagation()}
            className={`rounded-2xl border p-4 space-y-2.5 max-h-[340px] overflow-y-auto pr-2 touch-pan-y select-text transition-colors ${
              loreMode === 'epic'
                ? 'bg-violet-500/10 border-violet-500/35'
                : 'bg-orange-500/10 border-orange-500/35'
            }`}
          >
            <p
              className={`text-[10px] uppercase tracking-wider font-semibold ${
                loreMode === 'epic' ? 'text-violet-300' : 'text-orange-300'
              }`}
            >
              {loreMode === 'epic' ? t('rpg.epicHeader') : t('rpg.roastHeader')}
            </p>
            <div className="space-y-2.5 text-[13px] text-zinc-100 leading-relaxed">
              {(loreMode === 'epic' ? card.epicLore : card.dmRoast)
                .split(/\n{2,}|\n/)
                .map((p) => p.trim())
                .filter(Boolean)
                .map((paragraph, idx) => (
                  <p key={idx}>{paragraph}</p>
                ))}
            </div>
          </div>

          <div className="rounded-xl bg-zinc-950/75 border border-zinc-800 px-3 py-2.5 text-xs text-zinc-300 flex items-center justify-between gap-2">
            <span className="truncate">
              <strong className="text-white">{card.weaponName}</strong> · {card.relicName}
            </span>
            <span className="text-[11px] text-zinc-500 shrink-0">{t('rpg.tapStats')}</span>
          </div>
        </div>
      )}

      {/* Pie interactivo: Exportar PNG + Re-tirar dados */}
      <div
        className="flex items-center justify-between gap-2 pt-1 border-t border-zinc-800/80"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={isExporting}
            onClick={(e) => {
              e.stopPropagation();
              void handleDownloadPng();
            }}
            aria-label={t('rpg.downloadPng')}
            title={t('rpg.downloadPng')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t('rpg.downloadPng')}</span>
          </button>
          <button
            type="button"
            disabled={isExporting}
            onClick={(e) => {
              e.stopPropagation();
              void handleSharePng();
            }}
            aria-label={t('rpg.sharePng')}
            title={t('rpg.sharePng')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Share2 className="w-3.5 h-3.5" />
          </button>
        </div>
        <button
          type="button"
          disabled={isRerolling}
          onClick={(e) => {
            e.stopPropagation();
            onReroll();
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-500/20 hover:bg-violet-500/30 border border-violet-400/40 text-violet-100 text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
        >
          {isRerolling ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Dices className="w-3.5 h-3.5" />
          )}
          <span>{isRerolling ? t('rpg.rolling') : t('rpg.reroll')}</span>
        </button>
      </div>
    </div>
  );
}
