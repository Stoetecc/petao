import { Activity, Dumbbell, GitCompareArrows, Moon, Scale } from 'lucide-react';
import type { CoachPresetId, CoachSignalDTO, CoachTrendWindow } from '../../../shared/types.js';
import { useI18n } from '../../i18n/index.js';

export const COACH_PRESET_META: Array<{
  id: CoachPresetId;
  label: string;
  shortLabel: string;
  subtitle: string;
  icon: typeof Activity;
}> = [
  {
    id: 'assimilation',
    label: 'Carga × Recuperación',
    shortLabel: 'Asimilación',
    subtitle: 'ACWR dual, carga diaria y respuesta HRV / FC reposo sobre base 30d ± 1σ',
    icon: Activity,
  },
  {
    id: 'sleep_autonomic',
    label: 'Sueño × Autonómico',
    shortLabel: 'Sueño y HRV',
    subtitle: 'Duración, deuda 7d, fases, regularidad, pre-entreno y rendimiento',
    icon: Moon,
  },
  {
    id: 'strength_volume',
    label: 'Fuerza, Escalada y Cardio',
    shortLabel: 'Fuerza y Cardio',
    subtitle: 'Series por músculo, e1RM, escalada indoor, rutas GPS y zonas de FC',
    icon: Dumbbell,
  },
  {
    id: 'body_energy',
    label: 'Composición y Energía',
    shortLabel: 'Cuerpo y Pasos',
    subtitle: 'Peso bruto vs curva EMA, ritmo semanal, FFMI, BMR y balance de actividad',
    icon: Scale,
  },
  {
    id: 'synergies',
    label: 'Sinergias 60–90d',
    shortLabel: 'Sinergias',
    subtitle: 'Correlaciones de Spearman con desfase (0–3d) y comparativas condicionadas',
    icon: GitCompareArrows,
  },
];

interface CoachPresetTabsProps {
  activePreset: CoachPresetId;
  onSelectPreset: (preset: CoachPresetId) => void;
  signals: CoachSignalDTO[];
  window: CoachTrendWindow;
  onChangeWindow: (w: CoachTrendWindow) => void;
  healthModuleEnabled?: boolean;
}

export function CoachPresetTabs({
  activePreset,
  onSelectPreset,
  signals,
  window,
  onChangeWindow,
  healthModuleEnabled = true,
}: CoachPresetTabsProps) {
  const { t } = useI18n();
  const signalCountByPreset = new Map<CoachPresetId, number>();
  for (const s of signals) {
    signalCountByPreset.set(s.preset, (signalCountByPreset.get(s.preset) ?? 0) + 1);
  }
  const visiblePresets = healthModuleEnabled
    ? COACH_PRESET_META
    : COACH_PRESET_META.filter((p) => p.id !== 'sleep_autonomic');

  const presetLabelKey = (id: CoachPresetId) => `coach.preset.${id}.label` as const;
  const presetShortKey = (id: CoachPresetId) => `coach.preset.${id}.short` as const;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 max-w-full">
        {visiblePresets.map((preset) => {
          const Icon = preset.icon;
          const isActive = activePreset === preset.id;
          const count = signalCountByPreset.get(preset.id) ?? 0;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelectPreset(preset.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium whitespace-nowrap border transition-colors cursor-pointer ${
                isActive
                  ? 'bg-violet-500/20 text-violet-200 border-violet-500/40'
                  : 'bg-zinc-900/70 text-zinc-400 hover:text-zinc-200 border-zinc-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">{t(presetLabelKey(preset.id))}</span>
              <span className="sm:hidden">{t(presetShortKey(preset.id))}</span>
              {count > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] tabular-nums ${
                    isActive
                      ? 'bg-violet-400/25 text-violet-100'
                      : 'bg-zinc-800 text-zinc-300'
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-1 rounded-xl bg-zinc-900/70 border border-zinc-800 p-1">
        {(['30d', '90d'] as const).map((w) => (
          <button
            key={w}
            type="button"
            onClick={() => onChangeWindow(w)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-mono cursor-pointer transition-colors ${
              window === w
                ? 'bg-zinc-800 text-zinc-100 font-semibold'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {w}
          </button>
        ))}
      </div>
    </div>
  );
}
