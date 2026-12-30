import { Wand2 } from 'lucide-react';
import {
  deriveSecondaryMuscleGroupsFromSubgroups,
  MUSCLE_GROUP_VISUALS,
  STRENGTH_MUSCLE_GROUPS,
  SUBGROUPS_BY_MUSCLE_GROUP,
} from '../../../../shared/muscle-taxonomy.js';
import type {
  ExerciseEquipment,
  ExerciseLoadMode,
  FitnessExerciseDTO,
  MuscleGroup,
  MuscleSubgroup,
} from '../../../../shared/types.js';
import {
  EQUIPMENT_LABELS,
  getEquipmentLabel,
  getLoadModeLabel,
  LOAD_MODE_LABELS,
  MUSCLE_LABELS,
} from '../../../lib/fitness-constants.js';
import { Tooltip } from '../../Tooltip.js';
import { useI18n } from '../../../i18n/index.js';
import {
  getMuscleGroupLabel,
  getMuscleSubgroupFunctionHint,
  getMuscleSubgroupLabel,
  getMuscleSubgroupShortLabel,
} from '../../../i18n/domain-labels.js';

export interface ExerciseEditorFormCardProps {
  editingExercise: FitnessExerciseDTO | null;
  exName: string;
  onExNameChange: (v: string) => void;
  exMuscle: MuscleGroup;
  onExMuscleChange: (v: MuscleGroup) => void;
  exSecondaryMuscles: MuscleGroup[];
  onExSecondaryMusclesChange: (updater: (prev: MuscleGroup[]) => MuscleGroup[]) => void;
  exPrimarySubgroups: MuscleSubgroup[];
  onExPrimarySubgroupsChange: (updater: (prev: MuscleSubgroup[]) => MuscleSubgroup[]) => void;
  exSecondarySubgroups: MuscleSubgroup[];
  onExSecondarySubgroupsChange: (updater: (prev: MuscleSubgroup[]) => MuscleSubgroup[]) => void;
  subgroupsTouched: boolean;
  onSubgroupsTouchedChange: (v: boolean) => void;
  onApplyInferredSubgroups: (
    name: string,
    muscle: MuscleGroup,
    equipment: ExerciseEquipment | ''
  ) => void;
  exEquipment: ExerciseEquipment | '';
  onExEquipmentChange: (v: ExerciseEquipment | '') => void;
  exLoadMode: ExerciseLoadMode;
  onExLoadModeChange: (v: ExerciseLoadMode) => void;
  exLoadUnit: string;
  onExLoadUnitChange: (v: string) => void;
  exLoadOptionsInput: string;
  onExLoadOptionsInputChange: (v: string) => void;
  exNotes: string;
  onExNotesChange: (v: string) => void;
  isSaving: boolean;
  onCancel: () => void;
  onSubmit: () => void;
}

export function ExerciseEditorFormCard({
  editingExercise,
  exName,
  onExNameChange,
  exMuscle,
  onExMuscleChange,
  exSecondaryMuscles,
  onExSecondaryMusclesChange,
  exPrimarySubgroups,
  onExPrimarySubgroupsChange,
  exSecondarySubgroups,
  onExSecondarySubgroupsChange,
  subgroupsTouched,
  onSubgroupsTouchedChange,
  onApplyInferredSubgroups,
  exEquipment,
  onExEquipmentChange,
  exLoadMode,
  onExLoadModeChange,
  exLoadUnit,
  onExLoadUnitChange,
  exLoadOptionsInput,
  onExLoadOptionsInputChange,
  exNotes,
  onExNotesChange,
  isSaving,
  onCancel,
  onSubmit,
}: ExerciseEditorFormCardProps) {
  const { t, locale } = useI18n();

  return (
    <div className="rounded-xl bg-zinc-950 border border-orange-500/30 p-3.5 space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <input
          type="text"
          value={exName}
          onChange={(e) => {
            const nextName = e.target.value;
            onExNameChange(nextName);
            if (!editingExercise && !subgroupsTouched) {
              onApplyInferredSubgroups(nextName, exMuscle, exEquipment);
            }
          }}
          placeholder={t('catalog.namePlaceholder')}
          className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs text-zinc-100"
        />
        <select
          value={exMuscle}
          onChange={(e) => {
            const nextPrimary = e.target.value as MuscleGroup;
            onExMuscleChange(nextPrimary);
            onExSecondaryMusclesChange((prev) => prev.filter((m) => m !== nextPrimary));
            if (!subgroupsTouched || !editingExercise) {
              onApplyInferredSubgroups(exName, nextPrimary, exEquipment);
            }
          }}
          className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs text-zinc-200"
        >
          {(Object.keys(MUSCLE_LABELS) as MuscleGroup[]).map((mg) => (
            <option key={mg} value={mg}>
              {getMuscleGroupLabel(mg, locale)}
            </option>
          ))}
        </select>
        <select
          value={exEquipment}
          onChange={(e) =>
            onExEquipmentChange((e.target.value || '') as ExerciseEquipment | '')
          }
          className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs text-zinc-200"
        >
          <option value="">{t('catalog.noEquipOption')}</option>
          {(Object.keys(EQUIPMENT_LABELS) as ExerciseEquipment[]).map((eqKey) => (
            <option key={eqKey} value={eqKey}>
              {getEquipmentLabel(eqKey, locale)}
            </option>
          ))}
        </select>
        <select
          value={exLoadMode}
          onChange={(e) => onExLoadModeChange(e.target.value as ExerciseLoadMode)}
          aria-label={t('catalog.loadModeAria')}
          className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs text-zinc-200"
        >
          {(Object.keys(LOAD_MODE_LABELS) as ExerciseLoadMode[]).map((mode) => (
            <option key={mode} value={mode}>
              {getLoadModeLabel(mode, locale)}
            </option>
          ))}
        </select>
      </div>

      {exLoadMode === 'options' && (
        <div className="rounded-xl bg-zinc-900/70 border border-zinc-800/80 p-3 space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_180px] gap-2">
            <label className="flex flex-col text-[11px] text-zinc-400">
              {t('catalog.optionsLabel')}
              <input
                type="text"
                value={exLoadOptionsInput}
                onChange={(e) => onExLoadOptionsInputChange(e.target.value)}
                placeholder={t('catalog.optionsPlaceholder')}
                className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs text-zinc-100"
              />
            </label>
            <label className="flex flex-col text-[11px] text-zinc-400">
              {t('catalog.unitOptLabel')}
              <input
                type="text"
                value={exLoadUnit}
                onChange={(e) => onExLoadUnitChange(e.target.value)}
                placeholder={t('catalog.unitOptPlaceholder')}
                className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs text-zinc-100"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-zinc-500">{t('catalog.quickPresets')}</span>
            <button
              type="button"
              onClick={() => {
                onExLoadOptionsInputChange(t('catalog.presetLegsValues'));
                if (!exLoadUnit.trim()) onExLoadUnitChange(t('catalog.presetLegsUnit'));
              }}
              className="px-2 py-1 rounded-lg bg-zinc-950 border border-zinc-800 hover:border-orange-500/40 text-zinc-300 cursor-pointer"
            >
              {t('catalog.presetLegsValues')}
            </button>
            <button
              type="button"
              onClick={() => {
                onExLoadOptionsInputChange(t('catalog.presetBandsValues'));
                if (!exLoadUnit.trim()) onExLoadUnitChange(t('catalog.presetBandsUnit'));
              }}
              className="px-2 py-1 rounded-lg bg-zinc-950 border border-zinc-800 hover:border-orange-500/40 text-zinc-300 cursor-pointer"
            >
              {t('catalog.presetBandsValues')}
            </button>
          </div>
        </div>
      )}

      {exLoadMode === 'custom_number' && (
        <div className="rounded-xl bg-zinc-900/70 border border-zinc-800/80 p-3">
          <label className="flex flex-col text-[11px] text-zinc-400 max-w-xs">
            {t('catalog.customUnitLabel')}
            <input
              type="text"
              value={exLoadUnit}
              onChange={(e) => onExLoadUnitChange(e.target.value)}
              placeholder={t('catalog.customUnitPlaceholder')}
              className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs text-zinc-100"
            />
          </label>
        </div>
      )}

      <div className="space-y-2.5 rounded-xl bg-zinc-900/50 border border-zinc-800/80 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-zinc-300">
            {t('catalog.subgroupsTitle')}
          </span>
          <Tooltip
            title={t('catalog.autoDetectTooltipTitle')}
            content={t('catalog.autoDetectTooltipBody')}
          >
            <button
              type="button"
              onClick={() => {
                onSubgroupsTouchedChange(false);
                onApplyInferredSubgroups(exName, exMuscle, exEquipment);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-950 border border-zinc-800 hover:border-orange-500/40 text-[11px] text-zinc-300 cursor-pointer"
            >
              <Wand2 className="w-3 h-3 text-orange-300" />
              <span>{t('catalog.autoDetectBtn')}</span>
            </button>
          </Tooltip>
        </div>

        {SUBGROUPS_BY_MUSCLE_GROUP[exMuscle].length > 0 && (
          <div className="space-y-1">
            <span className="block text-[10px] text-zinc-500">
              {t('catalog.primaryOf', { group: getMuscleGroupLabel(exMuscle, locale) })}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {SUBGROUPS_BY_MUSCLE_GROUP[exMuscle].map((sg) => {
                const selected = exPrimarySubgroups.includes(sg.id);
                const visual = MUSCLE_GROUP_VISUALS[exMuscle];
                return (
                  <button
                    key={sg.id}
                    type="button"
                    title={getMuscleSubgroupFunctionHint(sg.id, locale)}
                    onClick={() => {
                      onSubgroupsTouchedChange(true);
                      onExPrimarySubgroupsChange((prev) =>
                        prev.includes(sg.id)
                          ? prev.filter((x) => x !== sg.id)
                          : [...prev, sg.id]
                      );
                      onExSecondarySubgroupsChange((prev) => prev.filter((x) => x !== sg.id));
                    }}
                    className={`px-2 py-1 rounded-lg text-[11px] border transition-colors cursor-pointer ${
                      selected
                        ? `${visual.activeChipCls} font-medium`
                        : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                    }`}
                  >
                    {getMuscleSubgroupShortLabel(sg.id, locale)}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <span className="block text-[10px] text-zinc-500">
            {t('catalog.secondarySubgroupsHint')}
          </span>
          <div className="flex flex-wrap gap-1">
            {STRENGTH_MUSCLE_GROUPS.flatMap((mg) =>
              SUBGROUPS_BY_MUSCLE_GROUP[mg]
                .filter((sg) => !exPrimarySubgroups.includes(sg.id))
                .map((sg) => {
                  const selected = exSecondarySubgroups.includes(sg.id);
                  const visual = MUSCLE_GROUP_VISUALS[mg];
                  return (
                    <button
                      key={sg.id}
                      type="button"
                      title={`${getMuscleGroupLabel(mg, locale)} · ${getMuscleSubgroupLabel(sg.id, locale)}`}
                      onClick={() => {
                        onSubgroupsTouchedChange(true);
                        const nextSec = selected
                          ? exSecondarySubgroups.filter((x) => x !== sg.id)
                          : [...exSecondarySubgroups, sg.id];
                        onExSecondarySubgroupsChange(() => nextSec);
                        onExSecondaryMusclesChange(() =>
                          deriveSecondaryMuscleGroupsFromSubgroups(
                            exMuscle,
                            exPrimarySubgroups,
                            nextSec
                          )
                        );
                      }}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] border transition-colors cursor-pointer ${
                        selected
                          ? `${visual.activeChipCls} font-medium`
                          : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${visual.dotCls}`} />
                      <span>{getMuscleSubgroupShortLabel(sg.id, locale)}</span>
                    </button>
                  );
                })
            )}
          </div>
        </div>

        <div className="space-y-1 pt-1 border-t border-zinc-800/60">
          <span className="block text-[10px] text-zinc-500">
            {t('catalog.secondaryMacrosHint')}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {STRENGTH_MUSCLE_GROUPS.filter((mg) => mg !== exMuscle).map((mg) => {
              const selected = exSecondaryMuscles.includes(mg);
              const visual = MUSCLE_GROUP_VISUALS[mg];
              return (
                <button
                  key={mg}
                  type="button"
                  onClick={() =>
                    onExSecondaryMusclesChange((prev) =>
                      prev.includes(mg) ? prev.filter((m) => m !== mg) : [...prev, mg]
                    )
                  }
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] border transition-colors cursor-pointer ${
                    selected
                      ? `${visual.activeChipCls} font-medium`
                      : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${visual.dotCls}`} />
                  <span>{getMuscleGroupLabel(mg, locale)}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <input
          type="text"
          value={exNotes}
          onChange={(e) => onExNotesChange(e.target.value)}
          placeholder={t('catalog.notesPlaceholder')}
          className="flex-1 min-w-[200px] rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-1.5 text-xs text-zinc-200"
        />
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 rounded-lg text-xs text-zinc-400 cursor-pointer"
          >
            {t('workout.cancel')}
          </button>
          <button
            type="button"
            disabled={!exName.trim() || isSaving}
            onClick={onSubmit}
            className="px-3.5 py-1.5 rounded-lg bg-orange-500 text-zinc-950 font-semibold text-xs disabled:opacity-40 cursor-pointer"
          >
            {editingExercise ? t('catalog.updateBtn') : t('catalog.createBtn')}
          </button>
        </div>
      </div>
    </div>
  );
}
