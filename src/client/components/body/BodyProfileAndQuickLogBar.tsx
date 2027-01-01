import { formatNumber } from '../../lib/format.js';
import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, Plus, Ruler, Sparkles, User, X } from 'lucide-react';
import { isValidIsoCalendarDate } from '../../../shared/body-metrics.js';
import type { BiologicalSex, BodyTelemetryDTO, SettingsDTO } from '../../../shared/types.js';
import { apiFetch } from '../../lib/api.js';
import { DateInput } from '../DateInput.js';
import { AnnotatedText, TermTooltip } from '../TermTooltip.js';
import { useToast } from '../Toast.js';
import { useI18n } from '../../i18n/index.js';

function parseOptionalNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function BodyProfileAndQuickLogBar({
  telemetry,
  profileOpen,
  onToggleProfile,
  logFormOpen,
  onToggleLogForm,
}: {
  telemetry: BodyTelemetryDTO;
  profileOpen: boolean;
  onToggleProfile: () => void;
  logFormOpen: boolean;
  onToggleLogForm: () => void;
}) {
  const toast = useToast();
  const { t } = useI18n();
  const qc = useQueryClient();

  const settingsQ = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiFetch<SettingsDTO>('/api/settings'),
  });

  const [birthDate, setBirthDate] = useState('');
  const [sex, setSex] = useState<BiologicalSex | ''>('');
  const [heightCm, setHeightCm] = useState('');
  const [goalWeightKg, setGoalWeightKg] = useState('');
  const [isDirty, setIsDirty] = useState(false);

  useEffect(() => {
    const s = settingsQ.data;
    if (!s || isDirty) return;
    setBirthDate(s.profileBirthDate ?? '');
    setSex(s.profileSex ?? '');
    setHeightCm(s.profileHeightCm != null ? String(s.profileHeightCm) : '');
    setGoalWeightKg(s.coachGoalWeightKg != null ? String(s.coachGoalWeightKg) : '');
  }, [settingsQ.data, isDirty]);

  const saveMut = useMutation({
    mutationFn: () => {
      const cleanBirth = birthDate.trim();
      if (cleanBirth && !isValidIsoCalendarDate(cleanBirth)) {
        throw new Error(t('body.profile.errBirth'));
      }
      const parsedHeight = parseOptionalNumber(heightCm);
      if (heightCm.trim() !== '' && (parsedHeight === null || parsedHeight < 80 || parsedHeight > 250)) {
        throw new Error(t('body.profile.errHeight'));
      }
      const parsedGoalWeight = parseOptionalNumber(goalWeightKg);
      if (
        goalWeightKg.trim() !== '' &&
        (parsedGoalWeight === null || parsedGoalWeight < 20 || parsedGoalWeight > 300)
      ) {
        throw new Error(t('body.profile.errGoal'));
      }

      return apiFetch<SettingsDTO>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          profileBirthDate: cleanBirth ? cleanBirth : null,
          profileSex: sex ? sex : null,
          profileHeightCm: parsedHeight !== null ? Math.round(parsedHeight * 10) / 10 : null,
          coachGoalWeightKg:
            parsedGoalWeight !== null ? Math.round(parsedGoalWeight * 10) / 10 : null,
        }),
      });
    },
    onSuccess: () => {
      setIsDirty(false);
      toast.success(t('body.profile.toastSaved'));
      void qc.invalidateQueries({ queryKey: ['settings'] });
      void qc.invalidateQueries({ queryKey: ['body-telemetry'] });
      void qc.invalidateQueries({ queryKey: ['health-telemetry'] });
      void qc.invalidateQueries({ queryKey: ['fitness-banner'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('body.profile.toastError'));
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    saveMut.mutate();
  };

  const p = telemetry.profile;
  const c = telemetry.composition;
  const profileIncomplete = p.heightCm === null || p.birthDate === null;

  return (
    <div className="space-y-3">
      {/* Compact Biometric Identity & Action Bar */}
      <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs tabular-nums min-w-0">
          <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shrink-0">
            <Ruler className="w-4 h-4" />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-zinc-200 font-semibold">
              {p.heightCm !== null ? `${p.heightCm} cm` : t('body.profile.heightPending')}
            </span>
            <span className="text-zinc-500">·</span>
            <span className="text-zinc-300">
              {p.ageYears !== null ? t('body.profile.ageYears', { n: p.ageYears }) : t('body.profile.ageMissing')}
            </span>
            <span className="text-zinc-500">·</span>
            <span className="text-zinc-300">
              <TermTooltip termId="bmr">{t('body.profile.bmr')}</TermTooltip>:{' '}
              <strong className="text-zinc-100">
                {p.bmrKcal !== null ? `${formatNumber(p.bmrKcal)} kcal` : '—'}
              </strong>
            </span>
            <span className="text-zinc-500">·</span>
            <span className="text-zinc-300">
              <TermTooltip termId="imc">{t('body.profile.bmi')}</TermTooltip>:{' '}
              <strong className="text-zinc-100">{c.bmi !== null ? c.bmi.toFixed(1) : '—'}</strong>
            </span>
            <span className="text-zinc-500 hidden sm:inline">·</span>
            <span className="text-zinc-400 hidden sm:inline">
              <TermTooltip termId="max_hr_tanaka">{t('body.profile.maxHr')}</TermTooltip>:{' '}
              {p.estimatedMaxHrBpm !== null ? `${p.estimatedMaxHrBpm} bpm` : '—'}
            </span>
            {p.goalWeightKg !== null && (
              <>
                <span className="text-zinc-500">·</span>
                <span className="text-cyan-300 font-medium">{t('body.profile.goalWeight', { kg: p.goalWeightKg })}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleProfile}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs cursor-pointer transition-colors ${
              profileOpen || profileIncomplete
                ? 'bg-zinc-800 border-zinc-600 text-zinc-100'
                : 'bg-zinc-950 border-zinc-800 hover:border-zinc-700 text-zinc-300'
            }`}
          >
            <User className="w-3.5 h-3.5 text-cyan-400" />
            <span>{profileIncomplete ? t('body.profile.completeBtn') : t('body.profile.btn')}</span>
            {profileOpen ? (
              <ChevronUp className="w-3.5 h-3.5 text-zinc-400" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
            )}
          </button>

          <button
            type="button"
            onClick={onToggleLogForm}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
              logFormOpen
                ? 'bg-cyan-500/20 border border-cyan-500/40 text-cyan-200'
                : 'bg-cyan-500 hover:bg-cyan-400 text-zinc-950'
            }`}
          >
            {logFormOpen ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{logFormOpen ? t('body.profile.closeLog') : t('body.profile.openLog')}</span>
          </button>
        </div>
      </section>

      {/* Collapsible Biometric Profile Form (Absorbed from /profile) */}
      {profileOpen && (
        <section className="rounded-2xl bg-zinc-900/70 border border-cyan-500/30 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
                <User className="w-4 h-4 text-cyan-400" />
                <span>{t('body.profile.formTitle')}</span>
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                <AnnotatedText
                  onlyFirstPerTerm
                  text={t('body.profile.formHint')}
                />
              </p>
            </div>
            <button
              type="button"
              onClick={onToggleProfile}
              className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
              aria-label={t('body.profile.closeAria')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">{t('body.profile.birthDate')}</label>
                <DateInput
                  value={birthDate}
                  onChange={(v) => {
                    setBirthDate(v);
                    setIsDirty(true);
                  }}
                  ariaLabel={t('body.profile.birthDate')}
                />
              </div>

              <div>
                <label className="block text-xs text-zinc-400 mb-1">{t('body.profile.sex')}</label>
                <select
                  value={sex}
                  onChange={(e) => {
                    setSex(e.target.value as BiologicalSex | '');
                    setIsDirty(true);
                  }}
                  className="w-full h-9 px-3 rounded-xl bg-zinc-950 border border-zinc-800 text-base sm:text-xs text-zinc-200 focus:outline-none focus:border-cyan-500/60"
                >
                  <option value="">{t('body.profile.sexUnspecified')}</option>
                  <option value="male">{t('body.profile.sexMale')}</option>
                  <option value="female">{t('body.profile.sexFemale')}</option>
                  <option value="other">{t('body.profile.sexOther')}</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-zinc-400 mb-1">{t('body.profile.heightCm')}</label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.5"
                  min={80}
                  max={250}
                  value={heightCm}
                  onChange={(e) => {
                    setHeightCm(e.target.value);
                    setIsDirty(true);
                  }}
                  placeholder="178"
                  className="w-full h-9 px-3 rounded-xl bg-zinc-950 border border-zinc-800 text-base sm:text-xs text-zinc-200 tabular-nums focus:outline-none focus:border-cyan-500/60"
                />
              </div>

              <div>
                <label className="block text-xs text-zinc-400 mb-1">{t('body.profile.goalWeightLabel')}</label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  min={20}
                  max={300}
                  value={goalWeightKg}
                  onChange={(e) => {
                    setGoalWeightKg(e.target.value);
                    setIsDirty(true);
                  }}
                  placeholder="75.0"
                  className="w-full h-9 px-3 rounded-xl bg-zinc-950 border border-zinc-800 text-base sm:text-xs text-zinc-200 tabular-nums focus:outline-none focus:border-cyan-500/60"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-[11px] text-zinc-400 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span>
                  {t('body.profile.autoHint')}
                </span>
              </p>
              <button
                type="submit"
                disabled={saveMut.isPending || settingsQ.isLoading}
                className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs cursor-pointer"
              >
                {saveMut.isPending ? t('body.profile.saving') : t('body.profile.saveBtn')}
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
