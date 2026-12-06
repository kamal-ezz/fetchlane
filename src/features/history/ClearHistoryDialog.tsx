import { AlertDialog } from "@base-ui/react/alert-dialog";
import {
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

interface ClearHistoryDialogProps {
  count: number;
  onCancel: () => void;
  onConfirm: () => void;
}

export default function ClearHistoryDialog({
  count,
  onCancel,
  onConfirm,
}: ClearHistoryDialogProps) {
  return (
    <AlertDialog.Root open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Clear download history?</DialogTitle>
          <DialogDescription>
            This removes {count} finished download{count === 1 ? "" : "s"} from
            history. Downloaded files are not deleted.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-6">
          <Button variant="outline" size="cta" onClick={onCancel}>
            Keep history
          </Button>
          <Button size="cta" onClick={onConfirm}>
            Clear history
          </Button>
        </DialogFooter>
      </DialogContent>
    </AlertDialog.Root>
  );
}
