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
import { useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";

export default function DuplicateDownloadDialog() {
  const prompt = useDuplicateDownloadPrompt();
  const [apply, setApply] = useState(false);

  return (
    <Dialog
      open={Boolean(prompt)}
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open) resolveDuplicateConfirmation(false);
      }}
    >
      <DialogContent
        aria-labelledby="duplicate-download-title"
        aria-describedby="duplicate-download-description"
        className="max-w-md"
      >
        <DialogHeader>
          <DialogTitle id="duplicate-download-title">
            Download a copy?
          </DialogTitle>
          <DialogDescription id="duplicate-download-description">
            <span className="block truncate font-medium">
              {prompt?.spec.title || prompt?.spec.url}
            </span>
            A download with the same source, format and folder already exists.
            Keeping both adds “copy {prompt?.copyNumber}” to the new file name.
          </DialogDescription>
        </DialogHeader>
        {prompt?.multiple && (
          <Label className="mt-4 flex items-center gap-2">
            <Checkbox checked={apply} onCheckedChange={setApply} />
            Apply to all duplicates in this batch
          </Label>
        )}
        <DialogFooter className="mt-6">
          <Button
            type="button"
            variant="outline"
            onClick={() => resolveDuplicateConfirmation(false, apply)}
          >
            Skip
          </Button>
          <Button
            type="button"
            onClick={() => resolveDuplicateConfirmation(true, apply)}
          >
            Keep both
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
