import { useEffect, useState } from "react";
import { whileCurrent } from "@/lib/while-current";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { PAGE_SIZE } from "@/app/job-workspace-model";
import type { HistoryPage } from "@/lib/types";
import { historyRevision } from "@/stores/jobs";
import { useStore } from "zustand";

// Coalesce keystrokes before asking the reader for a page. Short search
// terms still need a scan because the index uses three-character tokens.
const SEARCH_DELAY_MS = 200;

const empty: HistoryPage = { jobs: [], total: 0, matched: 0 };

interface LoadedPage {
  search: string;
  page: number;
  result: HistoryPage;
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export function useHistory(query: string) {
  const revision = useStore(historyRevision);
  const search = useDebouncedValue(query, SEARCH_DELAY_MS);
  const [page, setPage] = useState(0);
  const [previousSearch, setPreviousSearch] = useState(search);
  if (search !== previousSearch) {
    setPreviousSearch(search);
    setPage(0);
  }
  const [loaded, setLoaded] = useState<LoadedPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  // A page past the end (after deletions) moves back to the last one.
  const showPage = (
    loadedSearch: string,
    loadedPage: number,
    next: HistoryPage,
  ) => {
    const lastPage = Math.max(0, Math.ceil(next.matched / PAGE_SIZE) - 1);
    if (loadedPage > lastPage) {
      setPage(lastPage);
      return;
    }
    setLoaded({ search: loadedSearch, page: loadedPage, result: next });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: mutations and explicit retries invalidate the current database page
  useEffect(() => {
    setError(null);
    return whileCurrent(
      api.historyPage(search, page * PAGE_SIZE, PAGE_SIZE),
      (next) => showPage(search, page, next),
      (cause) => setError(errorMessage(cause)),
    );
  }, [search, page, revision, retry]);
  // Reloading after downloads finish keeps the current page on screen; only
  // the first load, a new search or another page starts out empty.
  const current =
    loaded?.search === search && loaded.page === page ? loaded.result : null;
  const loading = current === null && error === null;
  return {
    ...(loaded?.result ?? empty),
    jobs: current?.jobs ?? [],
    page,
    setPage,
    error,
    loading,
    retry: () => setRetry((value) => value + 1),
  };
}
