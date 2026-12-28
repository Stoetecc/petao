import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Pencil, Sparkles } from 'lucide-react';
import type { FitnessBannerDTO } from '../../../../shared/types.js';
import { apiFetch } from '../../../lib/api.js';
import { useI18n } from '../../../i18n/index.js';
import { BannerCard } from './BannerCard.js';
import { BannerConfigSheet } from './BannerConfigSheet.js';

interface FitnessBannerProps {
  hidden: boolean;
  onStartRoutineId: (routineId: number) => void;
  onStartClimbing?: () => void;
  onGoto: (subTab: 'sessions' | 'routines' | 'body') => void;
}

export function FitnessBanner({
  hidden,
  onStartRoutineId,
  onStartClimbing,
  onGoto,
}: FitnessBannerProps) {
  const { t } = useI18n();
  const [configOpen, setConfigOpen] = useState(false);

  const { data: banner, isLoading } = useQuery({
    queryKey: ['fitness-banner'],
    queryFn: () => apiFetch<FitnessBannerDTO>('/api/fitness/banner'),
  });

  const wrapperVisibility = hidden ? 'hidden' : 'block';

  if (isLoading || !banner) {
    return (
      <div className={`${wrapperVisibility} space-y-3`}>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="h-28 rounded-2xl bg-zinc-900/50 border border-zinc-800/60 animate-pulse"
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className={`${wrapperVisibility} space-y-3`}>
      {/* Fila 1: Mis métricas (4 huecos personalizables) */}
      <section aria-label={t('banner.myMetrics')}>
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            {t('banner.myMetrics')}
          </h2>
          <button
            type="button"
            onClick={() => setConfigOpen(true)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/70 transition-colors cursor-pointer"
          >
            <Pencil className="w-3 h-3" />
            <span>{t('banner.customize')}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {banner.custom.map((card) => (
            <BannerCard
              key={card.id}
              card={card}
              onStartRoutineId={onStartRoutineId}
              onStartClimbing={onStartClimbing}
              onGoto={onGoto}
            />
          ))}
        </div>
      </section>

      {/* Fila 2: Hoy destaca (4 tarjetas dinámicas) */}
      <section aria-label={t('banner.todayHighlights')}>
        <div className="flex items-center gap-1.5 mb-2">
          <Sparkles className="w-3.5 h-3.5 text-amber-400" />
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            {t('banner.todayHighlights')}
          </h2>
        </div>

        <div className="flex overflow-x-auto snap-x snap-mandatory gap-3 pb-1 lg:grid lg:grid-cols-4 lg:overflow-visible lg:pb-0">
          {banner.dynamic.map((card) => (
            <BannerCard
              key={card.id}
              card={card}
              className="min-w-[72%] sm:min-w-[46%] lg:min-w-0 snap-start"
              onStartRoutineId={onStartRoutineId}
              onStartClimbing={onStartClimbing}
              onGoto={onGoto}
            />
          ))}
        </div>
      </section>

      <BannerConfigSheet
        open={configOpen}
        banner={banner}
        onClose={() => setConfigOpen(false)}
      />
    </div>
  );
}
