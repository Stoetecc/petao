import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { twMerge } from 'tailwind-merge';

export interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  closeOnBackdropClick?: boolean;
  mobilePlacement?: 'bottom' | 'center';
  dialogClassName?: string;
  panelClassName?: string;
  children: ReactNode;
}

/**
 * Contenedor modal accesible basado en el elemento nativo `<dialog>` (`showModal()`).
 * Proporciona top layer, gestión de foco, inercia del fondo y cierre nativo con `Escape`.
 */
export function ModalDialog({
  open,
  onClose,
  ariaLabel,
  ariaLabelledBy,
  closeOnBackdropClick = true,
  mobilePlacement = 'center',
  dialogClassName = '',
  panelClassName = '',
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const suppressCloseRef = useRef(false);

  useLayoutEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    suppressCloseRef.current = false;
    if (!dialog.open) {
      dialog.showModal();
    }

    return () => {
      suppressCloseRef.current = true;
      if (dialog.open) {
        dialog.close();
      }
    };
  }, [open]);

  // Fallback obligatorio de light-dismiss para navegadores sin `closedBy` (ej. Safari)
  useEffect(() => {
    if (!open || !closeOnBackdropClick) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    if ('closedBy' in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      if (e.target !== dialog) return false;
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, [open, closeOnBackdropClick]);

  if (!open) return null;

  const placementClass =
    mobilePlacement === 'bottom'
      ? 'm-0 mt-auto sm:m-auto w-full sm:w-[calc(100%-2rem)] pb-[env(safe-area-inset-bottom)] sm:pb-0'
      : 'm-auto w-[calc(100%-1.5rem)] sm:w-[calc(100%-2.5rem)]';

  const handleClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = '';
    }
    if (!suppressCloseRef.current) {
      onCloseRef.current();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      onClose={handleClose}
      {...({ closedby: closeOnBackdropClick ? 'any' : 'closerequest' } as Record<string, string>)}
      className={twMerge(
        'p-0 border-0 bg-transparent text-inherit overflow-visible max-w-none max-h-none',
        placementClass,
        dialogClassName
      )}
    >
      <div className={panelClassName}>{children}</div>
    </dialog>
  );
}
