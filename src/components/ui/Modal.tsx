import { useEffect, type MouseEvent, type ReactNode, type RefObject } from "react";
import { useDialogFocus } from "../../lib/use-dialog-focus";
import { cn } from "../../lib/cn";

export interface ModalProps {
  dialogRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  /** While true, Escape and backdrop clicks don't close the dialog. Default false. */
  busy?: boolean;
  labelledBy: string;
  describedBy?: string;
  ariaBusy?: boolean;
  /** Utilities for the dialog element itself. */
  className: string;
  /** Extra utilities for the backdrop, merged with the shared ones. */
  backdropClassName?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
}

export default function Modal({
  dialogRef,
  onClose,
  busy = false,
  labelledBy,
  describedBy,
  ariaBusy,
  className,
  backdropClassName,
  initialFocusRef,
  children,
}: ModalProps) {
  useDialogFocus(dialogRef, initialFocusRef);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose]);

  function closeFromBackdrop(event: MouseEvent<HTMLDivElement>) {
    if (!busy && event.target === event.currentTarget) onClose();
  }

  return (
    <div
      className={cn(
        "fixed inset-0 z-100 grid place-items-center p-5 bg-[rgb(9_12_20_/_0.58)] backdrop-blur-[10px]",
        backdropClassName,
      )}
      onClick={closeFromBackdrop}
      role="presentation"
    >
      <div
        ref={dialogRef}
        className={className}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-busy={ariaBusy}
        tabIndex={-1}
      >
        {children}
      </div>
    </div>
  );
}
