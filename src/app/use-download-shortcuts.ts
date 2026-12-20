import { useEffect, useEffectEvent, useRef } from "react";
import type { AppView } from "@/components/AppHeader";

export function useDownloadShortcuts(
  setView: (view: AppView) => void,
  pause: () => void,
) {
  const frame = useRef<number | undefined>(undefined);
  const handle = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.repeat ||
      !(event.ctrlKey || event.metaKey) ||
      document.querySelector(
        '[role="dialog"], [role="alertdialog"], [role="menu"]',
      )
    )
      return;
    const key = event.key.toLowerCase();
    if (event.shiftKey && key === "p") {
      event.preventDefault();
      pause();
      return;
    }
    if (event.shiftKey || (key !== "n" && key !== "f")) return;
    event.preventDefault();
    setView(key === "n" ? "download" : "downloads");
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const field = document.querySelector<HTMLInputElement>(
        key === "n" ? "#url-probe-input" : "#download-search",
      );
      field?.focus();
      field?.select();
    });
  });
  useEffect(() => {
    window.addEventListener("keydown", handle);
    return () => {
      window.removeEventListener("keydown", handle);
      cancelAnimationFrame(frame.current ?? 0);
    };
  }, []);
}
