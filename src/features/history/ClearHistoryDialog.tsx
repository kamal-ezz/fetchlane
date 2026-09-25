import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
    <AlertDialog open onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Clear download history?</AlertDialogTitle>
          <AlertDialogDescription>
            This removes {count} finished download{count === 1 ? "" : "s"} from
            history. Downloaded files are not deleted.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="outline" size="cta" onClick={onCancel}>
            Keep history
          </Button>
          <Button size="cta" onClick={onConfirm}>
            Clear history
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
