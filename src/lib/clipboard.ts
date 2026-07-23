function fallbackCopy(text: string): boolean {
  if (typeof document === "undefined" || !document.body) return false;

  const activeElement = document.activeElement as HTMLElement | null;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.setAttribute("aria-hidden", "true");
  textarea.style.cssText =
    "position:fixed; top:0; left:-9999px; width:1px; height:1px; opacity:0;";

  document.body.appendChild(textarea);
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
    try {
      activeElement?.focus({ preventScroll: true });
    } catch {
      // Restoring focus is best-effort and should not affect the copy result.
    }
  }
}

/** Copies text to the clipboard, falling back through Web Clipboard, Electron IPC, then a DOM textarea. */
export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Clipboard permissions can be unavailable in desktop and non-secure contexts.
    }
  }
  if (typeof window !== "undefined" && window.electronAPI?.clipboardWriteText) {
    try {
      await window.electronAPI.clipboardWriteText(text);
      return true;
    } catch {
      // Fall back to a DOM copy for recovery even if IPC is unavailable.
    }
  }

  return fallbackCopy(text);
}
