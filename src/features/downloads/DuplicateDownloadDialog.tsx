import {
  resolveDuplicateConfirmation,
  useDuplicateDownloadPrompt,
} from "@/lib/duplicate-download";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

export default function DuplicateDownloadDialog() {
  const prompt = useDuplicateDownloadPrompt();

  return (
    <Dialog
      open={Boolean(prompt)}
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open) resolveDuplicateConfirmation(false);
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-labelledby="duplicate-download-title"
        aria-describedby="duplicate-download-description"
        className="max-w-md"
      >
        <DialogHeader>
          <DialogTitle id="duplicate-download-title">
            Download a copy?
          </DialogTitle>
          <DialogDescription id="duplicate-download-description">
            This source, format, and destination folder already match an
            existing download. A new file will be named with
            {` “copy ${prompt?.copyNumber ?? ""}”`} to keep both files.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-6">
          <Button
            type="button"
            variant="outline"
            onClick={() => resolveDuplicateConfirmation(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => resolveDuplicateConfirmation(true)}
          >
            Download copy
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
