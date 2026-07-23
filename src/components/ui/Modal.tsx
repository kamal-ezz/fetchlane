import { useEffect, type MouseEvent, type ReactNode, type RefObject } from "react";
import { useDialogFocus } from "../../lib/use-dialog-focus";
import "./modal.css";

export interface ModalProps {
  dialogRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  /** While true, Escape and backdrop clicks don't close the dialog. Default false. */
  busy?: boolean;
  labelledBy: string;
  describedBy?: string;
  ariaBusy?: boolean;
  /** The dialog element's own visual class (e.g. "batch-import-dialog"). */
  className: string;
  /** Extra class(es) on the backdrop, kept alongside the shared one for scoped CSS. */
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
      className={["ui-modal-backdrop", backdropClassName].filter(Boolean).join(" ")}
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
