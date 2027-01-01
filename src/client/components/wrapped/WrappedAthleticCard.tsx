import { useCallback, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Compass,
  Download,
  FileText,
  RefreshCw,
  Share2,
  ShieldCheck,
  Target,
  TrendingUp,
} from 'lucide-react';
import type {
  AnnualWrappedAthleticProfileDTO,
  AnnualWrappedAthleticRadarDTO,
} from '../../../shared/types.js';
import { useI18n } from '../../i18n/index.js';
import type { GlossaryTermId } from '../../lib/glossary.js';
import { TermTooltip } from '../TermTooltip.js';
import { useToast } from '../Toast.js';
import {
  renderWrappedAthleticCardBlob,
  type AthleticCardCanvasMode,
} from './WrappedAthleticCardCanvas.js';

const TIER_STYLES: Record<
  AnnualWrappedAthleticProfileDTO['tier'],
  { badge: string; border: string; glow: string }
> = {
  elite: {
    badge: 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200',
    border: 'border-emerald-400/45',
    glow: 'from-emerald-500/18 via-teal-500/10 to-zinc-950',
  },
  avanzado: {
    badge: 'bg-sky-500/20 border-sky-400/50 text-sky-200',
    border: 'border-sky-400/45',
    glow: 'from-sky-500/18 via-teal-500/10 to-zinc-950',
  },
  consolidado: {
    badge: 'bg-teal-500/20 border-teal-400/50 text-teal-200',
    border: 'border-teal-400/40',
    glow: 'from-teal-500/15 via-emerald-500/10 to-zinc-950',
  },
  base: {
    badge: 'bg-zinc-800 border-zinc-700 text-zinc-200',
    border: 'border-zinc-700',
    glow: 'from-zinc-800/30 via-zinc-950 to-zinc-950',
  },
};

const RADAR_META: Array<{
  key: keyof AnnualWrappedAthleticRadarDTO;
  termId: GlossaryTermId;
  color: string;
  textClass: string;
}> = [
  { key: 'consistency', termId: 'wrapped_consistency', color: '#34d399', textClass: 'text-emerald-300' },
  { key: 'strength', termId: 'wrapped_strength', color: '#fb923c', textClass: 'text-orange-300' },
  { key: 'endurance', termId: 'wrapped_endurance', color: '#2dd4bf', textClass: 'text-teal-300' },
  { key: 'progression', termId: 'wrapped_progression', color: '#fbbf24', textClass: 'text-amber-300' },
  { key: 'recovery', termId: 'wrapped_recovery', color: '#38bdf8', textClass: 'text-sky-300' },
  { key: 'versatility', termId: 'wrapped_versatility', color: '#22d3ee', textClass: 'text-cyan-300' },
];

export function AthleticRadarSvg({
  radar,
  size = 210,
}: {
  radar: AnnualWrappedAthleticRadarDTO;
  size?: number;
}) {
  const { t } = useI18n();
  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.31;
  const n = RADAR_META.length;

  const pointAt = (idx: number, ratio: number) => {
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / n;
    return {
      x: cx + Math.cos(angle) * maxR * ratio,
      y: cy + Math.sin(angle) * maxR * ratio,
    };
  };

  const polygonPoints = (ratio: number) =>
    Array.from({ length: n }, (_, i) => {
      const p = pointAt(i, ratio);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    }).join(' ');

  const athletePoints = RADAR_META.map((m, i) => {
    const val = Math.max(15, Math.min(99, radar[m.key]));
    const p = pointAt(i, val / 100);
    return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  }).join(' ');

  return (
    <div className="relative mx-auto" style={{ width: size, height: size }}>
      <svg
        viewBox={`0 0 ${size} ${size}`}
        width={size}
        height={size}
        className="mx-auto block overflow-visible"
        role="img"
        aria-label={t('wrapped.radar.ariaLabel')}
      >
        {[0.25, 0.5, 0.75, 1].map((lvl) => (
          <polygon
            key={lvl}
            points={polygonPoints(lvl)}
            fill="none"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth={lvl === 1 ? 1.2 : 0.8}
          />
        ))}
        {RADAR_META.map((m, i) => {
          const edge = pointAt(i, 1);
          return (
            <line
              key={m.key}
              x1={cx}
              y1={cy}
              x2={edge.x}
              y2={edge.y}
              stroke="rgba(255,255,255,0.09)"
              strokeWidth={0.8}
            />
          );
        })}
        <polygon
          points={athletePoints}
          fill="rgba(52,211,153,0.22)"
          stroke="#34d399"
          strokeWidth={2}
        />
        {RADAR_META.map((m, i) => {
          const val = Math.max(15, Math.min(99, radar[m.key]));
          const dot = pointAt(i, val / 100);
          return <circle key={m.key} cx={dot.x} cy={dot.y} r={3.5} fill={m.color} />;
        })}
      </svg>

      {RADAR_META.map((m, i) => {
        const val = Math.max(15, Math.min(99, radar[m.key]));
        const lbl = pointAt(i, 1.32);
        return (
          <div
            key={m.key}
            className="absolute -translate-x-1/2 -translate-y-1/2 text-center whitespace-nowrap"
            style={{
              left: `${((lbl.x / size) * 100).toFixed(2)}%`,
              top: `${((lbl.y / size) * 100).toFixed(2)}%`,
            }}
          >
            <TermTooltip
              termId={m.termId}
              className="no-underline! inline-flex! flex-col items-center px-1.5 py-0.5 leading-tight"
            >
              <span className="text-[9.5px] font-semibold text-zinc-300 underline decoration-dotted decoration-zinc-400/80 hover:decoration-emerald-300 underline-offset-2 decoration-[1.5px]">
                {t(`wrapped.radar.${m.key}` as Parameters<typeof t>[0])}
              </span>
              <span className={`text-[10.5px] font-extrabold tabular-nums ${m.textClass}`}>
                {val}
              </span>
            </TermTooltip>
          </div>
        );
      })}
    </div>
  );
}

export function WrappedAthleticCard({
  profile,
  radar,
  year,
  onRegenerate,
  isRegenerating,
}: {
  profile: AnnualWrappedAthleticProfileDTO;
  radar: AnnualWrappedAthleticRadarDTO;
  year: number;
  onRegenerate: () => void;
  isRegenerating: boolean;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [face, setFace] = useState<'profile' | 'reading'>('profile');
  const [readingMode, setReadingMode] = useState<'chronicle' | 'audit'>('chronicle');
  const [isExporting, setIsExporting] = useState(false);

  const exportMode: AthleticCardCanvasMode = face === 'profile' ? 'radar' : readingMode;

  const exportBlob = useCallback(async () => {
    return renderWrappedAthleticCardBlob(profile, radar, year, locale, exportMode);
  }, [profile, radar, year, locale, exportMode]);

  const handleDownload = useCallback(async () => {
    setIsExporting(true);
    try {
      const blob = await exportBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `petao-${exportMode}-${year}.png`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error(t('wrapped.identity.exportError'));
    } finally {
      setIsExporting(false);
    }
  }, [exportBlob, exportMode, year, toast, t]);

  const handleShare = useCallback(async () => {
    setIsExporting(true);
    try {
      const blob = await exportBlob();
      const file = new File([blob], `petao-${exportMode}-${year}.png`, { type: 'image/png' });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({
            title: `Petao Wrapped ${year} · ${profile.title}`,
            files: [file],
          });
          return;
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') return;
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `petao-${exportMode}-${year}.png`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error(t('wrapped.identity.exportError'));
    } finally {
      setIsExporting(false);
    }
  }, [exportBlob, exportMode, year, profile.title, toast, t]);

  const tierStyle = TIER_STYLES[profile.tier] ?? TIER_STYLES.consolidado;
  const tierLabel = t(`wrapped.identity.tier.${profile.tier}` as Parameters<typeof t>[0]);

  return (
    <div
      className={`rounded-2xl bg-gradient-to-b ${tierStyle.glow} border ${tierStyle.border} p-4 space-y-3.5 shadow-xl`}
    >
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold tracking-wider ${tierStyle.badge}`}
            >
              <ShieldCheck className="w-3 h-3" />
              {tierLabel} · {year}
            </span>
            {profile.disciplineTag && (
              <span className="px-2 py-0.5 rounded-full bg-zinc-900/90 border border-zinc-800 text-[10px] text-zinc-300">
                {profile.disciplineTag}
              </span>
            )}
          </div>
          <span className="text-[10px] text-zinc-400">
            {profile.source === 'llm' ? t('wrapped.identity.coachSource') : t('wrapped.identity.localSource')}
          </span>
        </div>

        <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white leading-tight">
          {profile.title}
        </h2>
        <p className="text-xs text-emerald-100/85 leading-snug">{profile.motto}</p>
      </div>

      {/* Conmutador Perfil & Radar / Crónica & Auditoría */}
      <div
        className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-zinc-900/90 border border-zinc-800"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setFace('profile');
          }}
          className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            face === 'profile'
              ? 'bg-emerald-500/20 text-white border border-emerald-400/40'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Compass className="w-3.5 h-3.5" />
          <span>{t('wrapped.identity.tabProfile')}</span>
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setFace('reading');
          }}
          className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            face === 'reading'
              ? 'bg-teal-500/20 text-white border border-teal-400/40'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          <span>{t('wrapped.identity.tabReading')}</span>
        </button>
      </div>

      {face === 'profile' ? (
        <div className="space-y-3">
          <div className="rounded-xl bg-zinc-950/65 border border-zinc-800/80 pt-2 pb-1.5 px-2 space-y-1">
            <AthleticRadarSvg radar={radar} size={208} />
            <p className="text-[10px] text-zinc-500 text-center">
              {t('wrapped.radar.tapHint')}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-2.5 space-y-0.5">
              <p className="text-[10px] uppercase tracking-wider text-emerald-300 font-semibold flex items-center gap-1">
                <Target className="w-3 h-3" />
                {t('wrapped.identity.pillarSignature')}
              </p>
              <p className="text-xs font-bold text-white leading-snug">
                {profile.signatureStrength.title}
              </p>
              <p className="text-[11px] text-zinc-400 leading-snug">
                {profile.signatureStrength.detail}
              </p>
            </div>
            <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-2.5 space-y-0.5">
              <p className="text-[10px] uppercase tracking-wider text-sky-300 font-semibold flex items-center gap-1">
                <Activity className="w-3 h-3" />
                {t('wrapped.identity.pillarHabit')}
              </p>
              <p className="text-xs font-bold text-white leading-snug">{profile.keyHabit.title}</p>
              <p className="text-[11px] text-zinc-400 leading-snug">{profile.keyHabit.detail}</p>
            </div>
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-2.5 space-y-0.5">
              <p className="text-[10px] uppercase tracking-wider text-emerald-300 font-semibold flex items-center gap-1">
                <TrendingUp className="w-3 h-3" />
                {t('wrapped.identity.pillarEdge')}
              </p>
              <p className="text-xs font-bold text-white leading-snug">
                {profile.competitiveEdge.title}
              </p>
              <p className="text-[11px] text-zinc-300 leading-snug">
                {profile.competitiveEdge.detail}
              </p>
            </div>
            <div className="rounded-xl bg-orange-500/10 border border-orange-500/25 p-2.5 space-y-0.5">
              <p className="text-[10px] uppercase tracking-wider text-orange-300 font-semibold flex items-center gap-1">
                <AlertCircle className="w-3 h-3" />
                {t('wrapped.identity.pillarBlindSpot')}
              </p>
              <p className="text-xs font-bold text-white leading-snug">{profile.blindSpot.title}</p>
              <p className="text-[11px] text-zinc-300 leading-snug">{profile.blindSpot.detail}</p>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center gap-1.5" onPointerDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setReadingMode('chronicle');
              }}
              className={`flex-1 py-2 px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                readingMode === 'chronicle'
                  ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-100'
                  : 'bg-zinc-900/70 border-zinc-800 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {t('wrapped.identity.chronicleBtn')}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setReadingMode('audit');
              }}
              className={`flex-1 py-2 px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                readingMode === 'audit'
                  ? 'bg-orange-500/20 border-orange-400/45 text-orange-100'
                  : 'bg-zinc-900/70 border-zinc-800 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {t('wrapped.identity.auditBtn')}
            </button>
          </div>

          <div
            onPointerDown={(e) => e.stopPropagation()}
            className={`rounded-2xl border p-4 space-y-2.5 max-h-[340px] overflow-y-auto pr-2 touch-pan-y select-text ${
              readingMode === 'chronicle'
                ? 'bg-emerald-500/10 border-emerald-500/30'
                : 'bg-orange-500/10 border-orange-500/30'
            }`}
          >
            <p
              className={`text-[10px] uppercase tracking-wider font-semibold ${
                readingMode === 'chronicle' ? 'text-emerald-300' : 'text-orange-300'
              }`}
            >
              {readingMode === 'chronicle'
                ? t('wrapped.identity.chronicleHeader')
                : t('wrapped.identity.auditHeader')}
            </p>
            <div className="space-y-2.5 text-[13px] text-zinc-100 leading-relaxed">
              {(readingMode === 'chronicle' ? profile.seasonChronicle : profile.honestAudit)
                .split(/\n{2,}|\n/)
                .map((p) => p.trim())
                .filter(Boolean)
                .map((paragraph, idx) => (
                  <p key={idx}>{paragraph}</p>
                ))}
            </div>
          </div>
        </div>
      )}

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
              void handleDownload();
            }}
            aria-label={t('wrapped.identity.downloadPng')}
            title={t('wrapped.identity.downloadPng')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">PNG</span>
          </button>
          <button
            type="button"
            disabled={isExporting}
            onClick={(e) => {
              e.stopPropagation();
              void handleShare();
            }}
            aria-label={t('wrapped.identity.sharePng')}
            title={t('wrapped.identity.sharePng')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Share2 className="w-3.5 h-3.5" />
          </button>
        </div>
        <button
          type="button"
          disabled={isRegenerating}
          onClick={(e) => {
            e.stopPropagation();
            onRegenerate();
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-100 text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRegenerating ? 'animate-spin' : ''}`} />
          <span>
            {isRegenerating ? t('wrapped.identity.regenerating') : t('wrapped.identity.regenerate')}
          </span>
        </button>
      </div>
    </div>
  );
}
