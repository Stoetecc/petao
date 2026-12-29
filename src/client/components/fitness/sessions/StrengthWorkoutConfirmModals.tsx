import { useI18n } from '../../../i18n/index.js';
import { ModalDialog } from '../../ModalDialog.js';

interface StrengthWorkoutConfirmModalsProps {
  pendingDeleteBlockIdx: number | null;
  pendingUncheckedSave: number;
  onCancelDeleteBlock: () => void;
  onConfirmDeleteBlock: () => void;
  onCancelUncheckedSave: () => void;
  onConfirmSaveWithDirty: (includeDirty: boolean) => void;
}

export function StrengthWorkoutConfirmModals({
  pendingDeleteBlockIdx,
  pendingUncheckedSave,
  onCancelDeleteBlock,
  onConfirmDeleteBlock,
  onCancelUncheckedSave,
  onConfirmSaveWithDirty,
}: StrengthWorkoutConfirmModalsProps) {
  const { t } = useI18n();

  return (
    <>
      <ModalDialog
        open={pendingDeleteBlockIdx !== null}
        onClose={onCancelDeleteBlock}
        ariaLabel={t('workout.strength.confirmRemoveBlockAria')}
        dialogClassName="max-w-md"
        panelClassName="w-full rounded-2xl bg-zinc-950 border border-zinc-800 shadow-2xl overflow-hidden max-h-[90dvh] overflow-y-auto"
      >
        <div className="p-5 space-y-4">
          <h3 className="text-sm font-semibold text-zinc-100">
            {t('workout.strength.confirmRemoveBlockTitle')}
          </h3>
          <p className="text-xs text-zinc-400 leading-relaxed">
            {t('workout.strength.confirmRemoveBlockBody')}
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onCancelDeleteBlock}
              className="px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
            >
              {t('workout.cancel')}
            </button>
            <button
              type="button"
              onClick={onConfirmDeleteBlock}
              className="px-3.5 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-xs font-semibold text-white cursor-pointer"
            >
              {t('workout.strength.confirmRemoveBlockBtn')}
            </button>
          </div>
        </div>
      </ModalDialog>

      <ModalDialog
        open={pendingUncheckedSave > 0}
        onClose={onCancelUncheckedSave}
        ariaLabel={t('workout.strength.uncheckedModalAria')}
        dialogClassName="max-w-md"
        panelClassName="w-full rounded-2xl bg-zinc-950 border border-zinc-800 shadow-2xl overflow-hidden max-h-[90dvh] overflow-y-auto"
      >
        <div className="p-5 space-y-4">
          <h3 className="text-sm font-semibold text-zinc-100">
            {pendingUncheckedSave === 1
              ? t('workout.strength.uncheckedTitleOne')
              : t('workout.strength.uncheckedTitleMany', { n: pendingUncheckedSave })}
          </h3>
          <p className="text-xs text-zinc-400 leading-relaxed">
            {pendingUncheckedSave === 1
              ? t('workout.strength.uncheckedBodyOne')
              : t('workout.strength.uncheckedBodyMany', { n: pendingUncheckedSave })}
          </p>
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
            <button
              type="button"
              onClick={onCancelUncheckedSave}
              className="px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700/80 text-xs font-medium text-zinc-300 cursor-pointer"
            >
              {t('workout.cancel')}
            </button>
            <button
              type="button"
              onClick={() => onConfirmSaveWithDirty(false)}
              className="px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
            >
              {t('workout.strength.saveOnlyChecked')}
            </button>
            <button
              type="button"
              onClick={() => onConfirmSaveWithDirty(true)}
              className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-xs font-semibold text-zinc-950 cursor-pointer"
            >
              {t('workout.strength.includeDirtyAndSave', { n: pendingUncheckedSave })}
            </button>
          </div>
        </div>
      </ModalDialog>
    </>
  );
}
