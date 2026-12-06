import { useEffect, useState } from "react";
import { PAGE_SIZE } from "@/app/job-workspace-model";

// The page of a list to show. When the list shrinks below the chosen page,
// the last page that still exists is shown and becomes the chosen one, so a
// list that grows again does not jump back to the old page.
export function useClampedPage(
  itemCount: number,
): [page: number, setPage: (page: number) => void] {
  const [requested, setRequested] = useState(0);
  const lastPage = Math.max(0, Math.ceil(itemCount / PAGE_SIZE) - 1);
  useEffect(() => {
    if (requested > lastPage) setRequested(lastPage);
  }, [requested, lastPage]);
  return [Math.min(requested, lastPage), setRequested];
}
