import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw, X } from 'lucide-react';
import type {
  BannerWidgetId,
  FitnessBannerDTO,
  SettingsDTO,
} from '../../../../shared/types.js';
import { apiFetch } from '../../../lib/api.js';
import { useI18n } from '../../../i18n/index.js';
import { getBannerWidgetMeta } from '../../../i18n/domain-labels.js';
import { parseClampedIntInput } from '../../../lib/format.js';
import { useToast } from '../../Toast.js';
import { ModalDialog } from '../../ModalDialog.js';

const DEFAULT_SLOTS: BannerWidgetId[] = [
  'week_goal',
  'volume_trend',
  'streak',
  'weight_trend',
];

interface BannerConfigSheetProps {
  open: boolean;
  banner: FitnessBannerDTO;
  onClose: () => void;
}

export function BannerConfigSheet({
  open,
  banner,
  onClose,
}: BannerConfigSheetProps) {
  const { locale, t } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();

  const settingsQ = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiFetch<SettingsDTO>('/api/settings'),
    enabled: open,
  });

  const [slots, setSlots] = useState<BannerWidgetId[]>(banner.slots);
  const [weeklyGoalDraft, setWeeklyGoalDraft] = useState<string>(
    String(settingsQ.data?.fitnessWeeklyWorkoutGoal ?? 3)
  );
  const [isDirty, setIsDirty] = useState(false);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    const opening = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!open) return;
    if (opening) {
      setIsDirty(false);
      setSlots(banner.slots);
      if (settingsQ.data) {
        setWeeklyGoalDraft(String(settingsQ.data.fitnessWeeklyWorkoutGoal));
      }
      return;
    }
    if (!isDirty && settingsQ.data) {
      setSlots(banner.slots);
      setWeeklyGoalDraft(String(settingsQ.data.fitnessWeeklyWorkoutGoal));
    }
  }, [open, banner.slots, settingsQ.data, isDirty]);

  const saveMut = useMutation({
    mutationFn: () => {
      const clampedGoal = parseClampedIntInput(weeklyGoalDraft, 1, 14, 3);
      return apiFetch<SettingsDTO>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          fitnessBannerSlots: slots,
          fitnessWeeklyWorkoutGoal: clampedGoal,
        }),
      });
    },
    onSuccess: () => {
      setIsDirty(false);
      toast.success(t('banner.saved'));
      void qc.invalidateQueries({ queryKey: ['fitness-banner'] });
      void qc.invalidateQueries({ queryKey: ['settings'] });
      onClose();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('banner.saveError'));
    },
  });

  if (!open) return null;

  const handleSlotChange = (index: number, nextId: BannerWidgetId) => {
    setIsDirty(true);
    setSlots((prev) => {
      const copy = [...prev];
      copy[index] = nextId;
      return copy;
    });
  };

  const handleReset = () => {
    setIsDirty(true);
    setSlots([...DEFAULT_SLOTS]);
    setWeeklyGoalDraft('3');
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      ariaLabelledBy="banner-config-title"
      mobilePlacement="bottom"
      closeOnBackdropClick
      dialogClassName="sm:max-w-lg"
      panelClassName="w-full rounded-t-2xl sm:rounded-2xl bg-zinc-900 border border-zinc-800 p-5 max-h-[90dvh] overflow-y-auto shadow-2xl"
    >
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-zinc-800">
          <div>
            <h2 id="banner-config-title" className="text-base font-semibold text-zinc-100">
              {t('banner.configTitle')}
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">{t('banner.configSubtitle')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer"
            aria-label={t('banner.closeConfigAria')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3">
          {slots.map((slotId, idx) => {
            const selectedElsewhere = new Set(slots.filter((_, i) => i !== idx));
            const currentDef = banner.catalog.find((c) => c.id === slotId);
            return (
              <div
                key={idx}
                className="rounded-xl bg-zinc-950/60 border border-zinc-800/80 p-3"
              >
                <label
                  htmlFor={`banner-slot-${idx}`}
                  className="block text-[11px] font-medium text-zinc-400 mb-1.5"
                >
                  {t('banner.slotLabel', { index: idx + 1 })}
                </label>
                <select
                  id={`banner-slot-${idx}`}
                  value={slotId}
                  onChange={(e) =>
                    handleSlotChange(idx, e.target.value as BannerWidgetId)
                  }
                  className="w-full rounded-lg bg-zinc-900 border border-zinc-700/80 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-emerald-500"
                >
                  {banner.catalog.map((item) => {
                    const taken = selectedElsewhere.has(item.id);
                    const meta = getBannerWidgetMeta(item.id, locale);
                    return (
                      <option key={item.id} value={item.id} disabled={taken}>
                        {locale === 'en' ? meta.title : item.title}
                        {!item.available ? t('banner.noDataSuffix') : ''}
                        {taken ? t('banner.alreadySelectedSuffix') : ''}
                      </option>
                    );
                  })}
                </select>
                {currentDef && (
                  <p className="text-[11px] text-zinc-500 mt-1.5">
                    {locale === 'en'
                      ? getBannerWidgetMeta(currentDef.id, locale).description
                      : currentDef.description}
                  </p>
                )}
              </div>
            );
          })}

          <div className="rounded-xl bg-zinc-950/60 border border-zinc-800/80 p-3 flex items-center justify-between gap-3">
            <div>
              <label
                htmlFor="banner-weekly-goal"
                className="block text-xs font-medium text-zinc-200"
              >
                {t('banner.weeklyGoalLabel')}
              </label>
              <p className="text-[11px] text-zinc-500">{t('banner.weeklyGoalHint')}</p>
            </div>
            <input
              id="banner-weekly-goal"
              type="number"
              min={1}
              max={14}
              value={weeklyGoalDraft}
              onChange={(e) => {
                setWeeklyGoalDraft(e.target.value);
                setIsDirty(true);
              }}
              onBlur={() =>
                setWeeklyGoalDraft(String(parseClampedIntInput(weeklyGoalDraft, 1, 14, 3)))
              }
              className="w-20 rounded-lg bg-zinc-900 border border-zinc-700/80 px-2.5 py-1.5 text-sm text-center tabular-nums text-zinc-100 focus:outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        <div className="mt-5 pt-3 border-t border-zinc-800 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-zinc-700/80 text-xs font-medium text-zinc-300 hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{t('banner.reset')}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 rounded-xl text-xs font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              {t('banner.cancel')}
            </button>
            <button
              type="button"
              disabled={saveMut.isPending}
              onClick={() => saveMut.mutate()}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 text-xs font-semibold transition-colors cursor-pointer"
            >
              {saveMut.isPending ? t('banner.saving') : t('banner.save')}
            </button>
          </div>
        </div>
      </ModalDialog>
  );
}
