import { useRef, useState } from "react";
import {
  useStore,
  ffmpegHealth,
  refreshDependencyHealth,
  settings,
  saveSettings,
  presets,
  savePresets,
  ytdlpStatus,
  checkYtdlp,
  updateYtdlp,
} from "../lib/stores";
import { api } from "../lib/api";
import { isIntegerInRange } from "../lib/format";
import Modal from "./ui/Modal";
import Button from "./ui/Button";
import type { Preset, SponsorBlockCategory } from "../lib/types";
import { SPONSORBLOCK_CATEGORIES } from "../lib/types";
import { cn } from "../lib/cn";
import { BTN_GHOST, BTN_PRIMARY, EYEBROW } from "./ui/styles";

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--accent)_60%,white_40%)]";
const BUTTON = cn(
  "rounded-lg border border-border bg-transparent px-[0.95rem] py-[0.72rem] text-inherit",
  "transition-[background-color,border-color,transform] duration-120 ease-out motion-reduce:transition-none",
  "enabled:hover:bg-hover disabled:cursor-not-allowed disabled:opacity-55",
  FOCUS_RING,
);
const CONTROL = cn(
  "w-full min-w-0 rounded-lg border border-border bg-input px-[0.85rem] py-[0.72rem] text-inherit",
  "aria-invalid:border-danger",
  "focus:outline-2 focus:outline-offset-1 focus:outline-[color-mix(in_srgb,var(--accent)_60%,white_40%)]",
);
const CHECKBOX = cn("size-4", FOCUS_RING);
/** Two-column grids collapse to one below 720px; rows separate with hairlines
    rather than card borders, matching the flat look of the original CSS. */
const S = {
  shell: cn(
    "grid max-h-[min(92vh,980px)] w-[min(1120px,100%)] grid-cols-[270px_minmax(0,1fr)] overflow-hidden rounded-2xl border border-border bg-panel",
    "shadow-[0_20px_70px_rgb(0_0_0/0.3),0_4px_18px_rgb(0_0_0/0.14)]",
    "max-[960px]:max-h-[94vh] max-[960px]:grid-cols-1 max-[720px]:rounded-[18px]",
  ),
  sidebar:
    "flex flex-col gap-[1.15rem] border-r border-border p-5 bg-[color-mix(in_srgb,var(--panel)_94%,var(--bg))] " +
    "max-[960px]:border-r-0 max-[960px]:border-b max-[960px]:pb-4 max-[720px]:px-4",
  sidebarHead: "grid gap-[0.45rem]",
  eyebrow: cn(EYEBROW, "text-[0.72rem] tracking-[0.12em]"),
  sectionNav:
    "grid gap-[0.2rem] max-[960px]:grid-cols-3 max-[720px]:grid-cols-1",
  sectionLink:
    "grid w-full cursor-pointer gap-[0.15rem] rounded-lg px-3 py-[0.72rem] text-left text-inherit " +
    "transition-colors duration-120 motion-reduce:transition-none hover:bg-accent/12 " +
    "[&>span]:font-bold [&>small]:text-muted " +
    FOCUS_RING,
  sectionLinkActive: "bg-accent/12 [&>span]:text-accent",
  modal: "flex min-h-0 flex-col bg-panel",
  modalHeader:
    "flex items-center justify-between gap-4 border-b border-border px-[1.3rem] py-[1.05rem] max-[720px]:px-4",
  content:
    "grid min-h-0 flex-1 gap-[1.2rem] overflow-auto px-[1.3rem] py-[1.1rem] max-[720px]:px-4",
  sectionCard:
    "grid gap-4 border-b border-border pb-[1.2rem] last:border-b-0 last:pb-0",
  cardHead: "flex items-start justify-between gap-4",
  presetsHead: "max-[720px]:flex-col max-[720px]:items-stretch",
  hint: "m-0 leading-[1.45] text-muted",
  badge:
    "inline-flex items-center justify-center rounded-full bg-hover/60 px-[0.65rem] py-[0.3rem] text-[0.75rem] font-bold whitespace-nowrap text-muted",
  dependencyRow:
    "grid gap-[0.9rem] [&+&]:border-t [&+&]:border-border [&+&]:pt-[1.1rem]",
  dependencyRowHead: "flex items-center justify-between gap-4",
  dependencyRowName: "font-bold",
  dependencyGuidance:
    "grid gap-[0.35rem] border-t border-border py-[0.85rem] [&>p]:m-0 [&>p]:leading-[1.45] [&>p]:text-muted [&>code]:text-danger",
  infoPanel: "grid grid-cols-2 gap-3 max-[720px]:grid-cols-1",
  stat: "grid gap-[0.35rem] border-t border-border py-[0.7rem] [&>span]:text-[0.82rem] [&>span]:text-muted",
  statFull: "col-span-full",
  row: "flex items-center gap-3 max-[720px]:flex-col max-[720px]:items-stretch",
  fieldGrid: "grid grid-cols-2 gap-[0.9rem] max-[720px]:grid-cols-1",
  field:
    "grid gap-[0.35rem] [&>span]:font-semibold [&>small]:m-0 [&>small]:leading-[1.45] [&>small]:text-muted",
  span2: "col-span-full",
  toggle:
    "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-t border-border py-[0.9rem] [&>span]:font-semibold",
  err: "m-0 border-t border-edge-danger py-3 text-danger",
  callout: "border-t border-border py-[0.85rem] leading-[1.45] text-muted",
  code: "text-[0.84rem] [overflow-wrap:anywhere]",
  presets: "grid gap-[0.9rem]",
  presetCard: "overflow-hidden border-t border-border",
  presetHead:
    "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-[0.85rem] py-[0.95rem] max-[720px]:grid-cols-[auto_minmax(0,1fr)]",
  presetHeading: "grid min-w-0 gap-[0.35rem]",
  presetName: "!border-transparent !bg-transparent !px-0 text-base font-bold",
  summary: "truncate text-[0.86rem] text-muted",
  presetBody: "grid gap-4 pb-4",
  subCard: "grid gap-[0.85rem] border-t border-border pt-4",
  subsectionGrid: "grid grid-cols-2 gap-[0.9rem] max-[720px]:grid-cols-1",
  chips: "flex flex-wrap gap-[0.6rem]",
  chip: "rounded-full px-[0.8rem] py-2 capitalize",
  chipOn: "!border-edge-accent-strong !bg-accent/14 !text-accent",
  checkGrid: "grid grid-cols-3 gap-[0.6rem] max-[720px]:grid-cols-1",
  check: "flex min-h-[46px] items-center gap-[0.55rem] py-[0.65rem]",
  iconButton: "inline-grid size-10 flex-none place-items-center !p-0",
  del: "max-[720px]:col-start-2 max-[720px]:-mt-[2.7rem] max-[720px]:justify-self-end",
  footer:
    "flex items-center justify-between gap-4 border-t border-border px-[1.3rem] py-[1.05rem] " +
    "bg-[color-mix(in_srgb,var(--panel)_96%,var(--bg))] max-[720px]:flex-col max-[720px]:items-stretch max-[720px]:px-4",
  // Preflight strips heading size/weight; these restore the UA hierarchy.
  h2: "text-[1.5em] font-bold",
  h3: "text-[1.17em] font-bold",
  h4: "text-[1em] font-bold",
  h5: "text-[0.83em] font-bold",
  dirty: "font-bold text-accent",
} as const;
const DEPENDENCY_BADGE: Record<string, string> = {
  ready: "!bg-ok/12 !text-ok",
  missing: "!bg-warn/12 !text-warn",
  checking: "!bg-warn/12 !text-warn",
  error: "!bg-danger/12 !text-danger",
};

interface Props {
  onClose: () => void;
}

type SettingsSection = "general" | "network" | "presets";

const SECTION_META: {
  id: SettingsSection;
  title: string;
  blurb: string;
}[] = [
  {
    id: "general",
    title: "General",
    blurb: "Binary, downloads, and defaults",
  },
  {
    id: "network",
    title: "Network",
    blurb: "Retries, rate limits, and proxy",
  },
  {
    id: "presets",
    title: "Presets",
    blurb: "Save reusable yt-dlp recipes",
  },
];

const COOKIE_BROWSERS = [
  "firefox",
  "chrome",
  "chromium",
  "brave",
  "edge",
  "opera",
  "vivaldi",
] as const;

function presetSummary(p: Preset): string {
  const bits: string[] = [p.format || "—"];
  if (p.subtitles.mode !== "none") {
    bits.push(`subs: ${p.subtitles.mode} (${p.subtitles.langs || "en"})`);
  }
  if (p.sponsorblock.action !== "none" && p.sponsorblock.categories.length) {
    bits.push(`SB ${p.sponsorblock.action}`);
  }
  const pp = p.postprocessing;
  const ppBits: string[] = [];
  if (pp.embedMetadata) ppBits.push("meta");
  if (pp.embedThumbnail) ppBits.push("thumb");
  if (pp.embedChapters) ppBits.push("chapters");
  if (pp.writeThumbnail) ppBits.push("+thumb");
  if (pp.writeInfoJson) ppBits.push("+json");
  if (pp.splitChapters) ppBits.push("split");
  if (pp.recodeVideo) ppBits.push(`→ ${pp.recodeVideo}`);
  if (ppBits.length) bits.push(ppBits.join(", "));
  return bits.join(" · ");
}

export default function SettingsModal({ onClose }: Props) {
  const $settings = useStore(settings);
  const $presets = useStore(presets);
  const $ytdlpStatus = useStore(ytdlpStatus);
  const $ffmpegHealth = useStore(ffmpegHealth);

  const [activeSection, setActiveSection] =
    useState<SettingsSection>("general");
  const [local, setLocal] = useState(() => ({ ...$settings }));
  const [localPresets, setLocalPresets] = useState<Preset[]>(() =>
    JSON.parse(JSON.stringify($presets)),
  );
  const [busy, setBusy] = useState(false);
  const [expandedPresets, setExpandedPresets] = useState<Set<string>>(
    () => new Set(),
  );
  const dialogRef = useRef<HTMLDivElement>(null);

  function togglePreset(id: string) {
    setExpandedPresets((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function updatePreset(i: number, patch: (p: Preset) => Preset) {
    setLocalPresets((prev) => prev.map((p, idx) => (idx === i ? patch(p) : p)));
  }

  function updateNumericSetting(
    key: "maxConcurrent" | "retries" | "concurrentFragments",
    value: number,
  ) {
    if (!Number.isFinite(value)) return;
    setLocal((prev) => ({ ...prev, [key]: value }));
  }

  async function pickOutputDir() {
    const result = (await api.showOpenDialog({
      properties: ["openDirectory"],
      defaultPath: local.outputDir,
    })) as { canceled: boolean; filePaths: string[] };
    if (!result.canceled && result.filePaths.length > 0) {
      setLocal((prev) => ({ ...prev, outputDir: result.filePaths[0] }));
    }
  }

  async function pickYtdlpPath() {
    const result = (await api.showOpenDialog({
      properties: ["openFile"],
    })) as { canceled: boolean; filePaths: string[] };
    if (!result.canceled && result.filePaths.length > 0) {
      setLocal((prev) => ({ ...prev, customYtdlpPath: result.filePaths[0] }));
    }
  }

  async function checkUpdate() {
    setBusy(true);
    try {
      await checkYtdlp();
    } finally {
      setBusy(false);
    }
  }

  async function installUpdate() {
    setBusy(true);
    try {
      await updateYtdlp();
    } finally {
      setBusy(false);
    }
  }

  function addPreset() {
    const id = crypto.randomUUID();
    setLocalPresets((prev) => [
      ...prev,
      {
        id,
        name: "New preset",
        format: "bv*+ba/b",
        outputDir: null,
        outputTemplate: "%(title)s.%(ext)s",
        extraArgs: [],
        subtitles: { mode: "none", langs: "en" },
        sponsorblock: { action: "none", categories: [] },
        postprocessing: {
          embedMetadata: false,
          embedThumbnail: false,
          embedChapters: false,
          writeThumbnail: false,
          writeInfoJson: false,
          splitChapters: false,
          recodeVideo: null,
        },
      },
    ]);
    setExpandedPresets((prev) => new Set([...prev, id]));
    setActiveSection("presets");
  }

  function removePreset(i: number) {
    setLocalPresets((prev) => prev.filter((_, idx) => idx !== i));
  }

  function toggleSbCategory(i: number, c: SponsorBlockCategory) {
    updatePreset(i, (p) => {
      const has = p.sponsorblock.categories.includes(c);
      return {
        ...p,
        sponsorblock: {
          ...p.sponsorblock,
          categories: has
            ? p.sponsorblock.categories.filter((x) => x !== c)
            : [...p.sponsorblock.categories, c],
        },
      };
    });
  }

  async function save() {
    await saveSettings({ ...local });
    await savePresets(localPresets);
    onClose();
  }

  const info = $ytdlpStatus.info;
  const canInstall =
    !!info &&
    $ytdlpStatus.updateSupported &&
    $ytdlpStatus.updateAvailable &&
    $ytdlpStatus.phase !== "checking" &&
    $ytdlpStatus.phase !== "updating" &&
    !busy;
  const checkLabel =
    busy || $ytdlpStatus.phase === "checking" ? "Checking..." : "Check now";
  const installLabel = (() => {
    if (busy || $ytdlpStatus.phase === "updating") return "Installing...";
    if ($ytdlpStatus.updateAvailable && $ytdlpStatus.latestKnown) {
      return `Install ${$ytdlpStatus.latestKnown}`;
    }
    return "Install update";
  })();
  const presetCount = localPresets.length;
  const customPathLabel = local.customYtdlpPath
    ? "Custom path active"
    : "Auto-detected binary";
  const settingsDirty = JSON.stringify(local) !== JSON.stringify($settings);
  const presetsDirty =
    JSON.stringify(localPresets) !== JSON.stringify($presets);
  const hasChanges = settingsDirty || presetsDirty;
  const settingsValid =
    isIntegerInRange(local.maxConcurrent, 1, 8) &&
    isIntegerInRange(local.retries, 0, 100) &&
    isIntegerInRange(local.concurrentFragments, 1, 16);

  return (
    <Modal
      dialogRef={dialogRef}
      onClose={onClose}
      labelledBy="settings-title"
      className={S.shell}
      backdropClassName="max-[720px]:p-2"
    >
      <aside className={S.sidebar}>
        <div className={S.sidebarHead}>
          <p className={S.eyebrow}>Workspace</p>
          <h2 id="settings-title" className={S.h2}>
            Settings
          </h2>
        </div>

        <nav className={S.sectionNav} aria-label="Settings sections">
          {SECTION_META.map((section) => (
            <button
              key={section.id}
              type="button"
              className={cn(
                S.sectionLink,
                activeSection === section.id && S.sectionLinkActive,
              )}
              aria-current={activeSection === section.id ? "page" : undefined}
              onClick={() => setActiveSection(section.id)}
            >
              <span>{section.title}</span>
              <small>{section.blurb}</small>
            </button>
          ))}
        </nav>
      </aside>

      <div className={S.modal}>
        <header className={S.modalHeader}>
          <div>
            <p className={S.eyebrow}>Preferences</p>
            <h3 className={S.h3}>
              {
                SECTION_META.find((section) => section.id === activeSection)
                  ?.title
              }
            </h3>
          </div>
          <Button
            className={cn(BUTTON, S.iconButton, "rounded-full")}
            type="button"
            onClick={onClose}
            aria-label="Close settings"
          >
            ✕
          </Button>
        </header>

        <div className={S.content}>
          {activeSection === "general" && (
            <>
              <section className={S.sectionCard}>
                <div className={S.cardHead}>
                  <h4 className={S.h4}>Dependencies</h4>
                </div>

                <div className={S.dependencyRow}>
                  <div className={S.dependencyRowHead}>
                    <span className={S.dependencyRowName}>yt-dlp</span>
                    {info && <span className={S.badge}>{info.source}</span>}
                  </div>

                  {info && (
                    <div className={S.infoPanel}>
                      <div className={S.stat}>
                        <span>Current</span>
                        <strong>{info.version}</strong>
                      </div>
                      <div className={S.stat}>
                        <span>Latest</span>
                        <strong>{$ytdlpStatus.latestKnown ?? "Unknown"}</strong>
                      </div>
                      <div className={cn(S.stat, S.statFull)}>
                        <span>Binary path</span>
                        <code className={S.code}>{info.path}</code>
                      </div>
                    </div>
                  )}

                  {$ytdlpStatus.error && (
                    <p className={S.err}>{$ytdlpStatus.error}</p>
                  )}

                  <div className={S.row}>
                    <Button
                      className={BUTTON}
                      type="button"
                      onClick={checkUpdate}
                      disabled={busy || $ytdlpStatus.phase === "updating"}
                    >
                      {checkLabel}
                    </Button>
                    <Button
                      type="button"
                      className={cn(BUTTON, BTN_PRIMARY)}
                      onClick={installUpdate}
                      disabled={!canInstall}
                    >
                      {installLabel}
                    </Button>
                  </div>

                  <div className={S.fieldGrid}>
                    <label className={cn(S.field, S.span2)}>
                      <span>Custom binary path</span>
                      <small>{customPathLabel}</small>
                      <div className={S.row}>
                        <input
                          className={CONTROL}
                          type="text"
                          placeholder="Leave empty to use the managed or system binary"
                          value={local.customYtdlpPath ?? ""}
                          onChange={(e) =>
                            setLocal((prev) => ({
                              ...prev,
                              customYtdlpPath: e.currentTarget.value || null,
                            }))
                          }
                        />
                        <button type="button" onClick={pickYtdlpPath}>
                          Browse...
                        </button>
                      </div>
                    </label>

                    <label className={S.toggle}>
                      <span>Auto-update on launch</span>
                      <input
                        className={CHECKBOX}
                        type="checkbox"
                        checked={local.autoUpdateYtdlp}
                        onChange={(e) =>
                          setLocal((prev) => ({
                            ...prev,
                            autoUpdateYtdlp: e.currentTarget.checked,
                          }))
                        }
                      />
                    </label>
                  </div>
                </div>

                <div className={S.dependencyRow}>
                  <div className={S.dependencyRowHead}>
                    <span className={S.dependencyRowName}>FFmpeg</span>
                    <span
                      className={cn(
                        S.badge,
                        DEPENDENCY_BADGE[$ffmpegHealth.status],
                      )}
                    >
                      {$ffmpegHealth.status}
                    </span>
                  </div>

                  {$ffmpegHealth.status === "ready" ? (
                    <div className={S.infoPanel}>
                      <div className={cn(S.stat, S.statFull)}>
                        <span>Detected version</span>
                        <strong>{$ffmpegHealth.version ?? "FFmpeg"}</strong>
                      </div>
                      {$ffmpegHealth.path && (
                        <div className={cn(S.stat, S.statFull)}>
                          <span>Binary path</span>
                          <code className={S.code}>{$ffmpegHealth.path}</code>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className={S.dependencyGuidance} role="status">
                      <strong>{$ffmpegHealth.message}</strong>
                      {$ffmpegHealth.installationGuidance && (
                        <p>{$ffmpegHealth.installationGuidance}</p>
                      )}
                      {$ffmpegHealth.error &&
                        $ffmpegHealth.status === "error" && (
                          <code className={S.code}>{$ffmpegHealth.error}</code>
                        )}
                    </div>
                  )}

                  <div className={S.row}>
                    <Button
                      className={BUTTON}
                      type="button"
                      onClick={() => void refreshDependencyHealth()}
                      disabled={$ffmpegHealth.status === "checking"}
                    >
                      {$ffmpegHealth.status === "checking"
                        ? "Checking..."
                        : "Check again"}
                    </Button>
                  </div>
                </div>
              </section>

              <section className={S.sectionCard}>
                <div className={S.cardHead}>
                  <h4 className={S.h4}>Preferences</h4>
                </div>

                <div className={S.fieldGrid}>
                  <label className={cn(S.field, S.span2)}>
                    <span>Default output directory</span>
                    <div className={S.row}>
                      <input
                        className={CONTROL}
                        type="text"
                        value={local.outputDir}
                        onChange={(e) =>
                          setLocal((prev) => ({
                            ...prev,
                            outputDir: e.currentTarget.value,
                          }))
                        }
                      />
                      <button type="button" onClick={pickOutputDir}>
                        Browse...
                      </button>
                    </div>
                  </label>

                  <label className={S.field}>
                    <span>Max concurrent downloads</span>
                    <small id="max-concurrent-help">
                      Enter a whole number from 1 to 8.
                    </small>
                    <input
                      className={CONTROL}
                      type="number"
                      aria-describedby="max-concurrent-help"
                      min={1}
                      max={8}
                      value={local.maxConcurrent}
                      aria-invalid={
                        !isIntegerInRange(local.maxConcurrent, 1, 8)
                      }
                      onChange={(e) =>
                        updateNumericSetting(
                          "maxConcurrent",
                          e.currentTarget.valueAsNumber,
                        )
                      }
                    />
                  </label>

                  <label className={S.field}>
                    <span>Cookies from browser</span>
                    <select
                      className={CONTROL}
                      value={local.cookiesFromBrowser ?? ""}
                      onChange={(e) =>
                        setLocal((prev) => ({
                          ...prev,
                          cookiesFromBrowser: e.currentTarget.value || null,
                        }))
                      }
                    >
                      <option value="">None</option>
                      {COOKIE_BROWSERS.map((browser) => (
                        <option key={browser} value={browser}>
                          {browser[0].toUpperCase() + browser.slice(1)}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className={S.field}>
                    <span>Download history retention</span>
                    <select
                      className={CONTROL}
                      value={local.historyRetentionDays}
                      onChange={(event) =>
                        setLocal((prev) => ({
                          ...prev,
                          historyRetentionDays: Number(
                            event.currentTarget.value,
                          ) as 0 | 30 | 90,
                        }))
                      }
                    >
                      <option value={0}>Keep until manually cleared</option>
                      <option value={30}>Keep for 30 days</option>
                      <option value={90}>Keep for 90 days</option>
                    </select>
                  </label>
                </div>

                <label className={cn(S.toggle, "mt-[0.1rem]")}>
                  <div>
                    <span>Download archive</span>
                    <small>Skip videos that were already fetched before.</small>
                  </div>
                  <input
                    className={CHECKBOX}
                    type="checkbox"
                    checked={local.useDownloadArchive}
                    onChange={(e) =>
                      setLocal((prev) => ({
                        ...prev,
                        useDownloadArchive: e.currentTarget.checked,
                      }))
                    }
                  />
                </label>

                <label className={S.toggle}>
                  <span>Download notifications</span>
                  <input
                    className={CHECKBOX}
                    type="checkbox"
                    checked={local.desktopNotifications}
                    onChange={(e) =>
                      setLocal((prev) => ({
                        ...prev,
                        desktopNotifications: e.currentTarget.checked,
                      }))
                    }
                  />
                </label>

                <label className={S.toggle}>
                  <div>
                    <span>Detect copied URLs</span>
                    <small>
                      Clipboard text is never stored or sent anywhere.
                    </small>
                  </div>
                  <input
                    className={CHECKBOX}
                    type="checkbox"
                    checked={local.detectClipboardUrls}
                    onChange={(e) =>
                      setLocal((prev) => ({
                        ...prev,
                        detectClipboardUrls: e.currentTarget.checked,
                      }))
                    }
                  />
                </label>

                <div className={S.callout}>
                  Active downloads already keep running in the system tray when
                  the main window is closed.
                </div>
              </section>
            </>
          )}

          {activeSection === "network" && (
            <section className={S.sectionCard}>
              <div className={S.cardHead}>
                <div>
                  <h4 className={S.h4}>Network behavior</h4>
                  <p>
                    Tune yt-dlp for slower links, flaky sites, or proxy routing.
                  </p>
                </div>
              </div>

              <div className={S.fieldGrid}>
                <label className={S.field}>
                  <span>Rate limit</span>
                  <small>Example: `5M`. Leave empty for unlimited speed.</small>
                  <input
                    className={CONTROL}
                    type="text"
                    placeholder="e.g. 5M"
                    value={local.rateLimit}
                    onChange={(e) =>
                      setLocal((prev) => ({
                        ...prev,
                        rateLimit: e.currentTarget.value,
                      }))
                    }
                  />
                </label>

                <label className={S.field}>
                  <span>Retries</span>
                  <small id="retries-help">
                    Applies to item and fragment retries. Enter 0 to 100.
                  </small>
                  <input
                    className={CONTROL}
                    type="number"
                    aria-describedby="retries-help"
                    min={0}
                    max={100}
                    value={local.retries}
                    aria-invalid={!isIntegerInRange(local.retries, 0, 100)}
                    onChange={(e) =>
                      updateNumericSetting(
                        "retries",
                        e.currentTarget.valueAsNumber,
                      )
                    }
                  />
                </label>

                <label className={S.field}>
                  <span>Concurrent fragments</span>
                  <small id="fragments-help">
                    Parallel chunks inside one job. Enter a whole number from 1
                    to 16.
                  </small>
                  <input
                    className={CONTROL}
                    type="number"
                    aria-describedby="fragments-help"
                    min={1}
                    max={16}
                    value={local.concurrentFragments}
                    aria-invalid={
                      !isIntegerInRange(local.concurrentFragments, 1, 16)
                    }
                    onChange={(e) =>
                      updateNumericSetting(
                        "concurrentFragments",
                        e.currentTarget.valueAsNumber,
                      )
                    }
                  />
                </label>

                <label className={S.field}>
                  <span>Proxy</span>
                  <small>
                    Supports `http://`, `https://`, and `socks5://` endpoints.
                  </small>
                  <input
                    className={CONTROL}
                    type="text"
                    placeholder="socks5://127.0.0.1:1080"
                    value={local.proxy}
                    onChange={(e) =>
                      setLocal((prev) => ({
                        ...prev,
                        proxy: e.currentTarget.value,
                      }))
                    }
                  />
                </label>
              </div>

              <div className={S.callout}>
                These map to yt-dlp flags such as `--limit-rate`, `--retries`,
                `--fragment-retries`, `-N`, and `--proxy`.
              </div>
            </section>
          )}

          {activeSection === "presets" && (
            <section className={S.sectionCard}>
              <div className={cn(S.cardHead, S.presetsHead)}>
                <div>
                  <h4 className={S.h4}>Download presets</h4>
                  <p>
                    Build reusable format, subtitle, SponsorBlock, and
                    post-processing combinations.
                  </p>
                </div>
                <Button
                  type="button"
                  className={cn(BUTTON, BTN_PRIMARY)}
                  onClick={addPreset}
                >
                  Add preset
                </Button>
              </div>

              <div className={cn(S.row, "flex-wrap")}>
                <span className={S.badge}>
                  {presetCount} preset{presetCount === 1 ? "" : "s"}
                </span>
                <span className={S.hint}>
                  Collapsed presets show a compact summary so you can scan
                  faster.
                </span>
              </div>

              <div className={S.presets}>
                {localPresets.map((p, i) => {
                  const isOpen = expandedPresets.has(p.id);
                  return (
                    <article
                      key={p.id}
                      className={cn(
                        S.presetCard,
                        isOpen &&
                          "border-[color-mix(in_srgb,var(--accent)_36%,var(--border))]",
                      )}
                    >
                      <div className={S.presetHead}>
                        <Button
                          type="button"
                          className={cn(BUTTON, S.iconButton)}
                          onClick={() => togglePreset(p.id)}
                          aria-expanded={isOpen}
                          aria-label={`${isOpen ? "Collapse" : "Expand"} preset: ${p.name}`}
                          aria-controls={`preset-${p.id}-body`}
                        >
                          {isOpen ? "▾" : "▸"}
                        </Button>
                        <div className={S.presetHeading}>
                          <input
                            className={S.presetName}
                            placeholder="Preset name"
                            value={p.name}
                            onChange={(e) => {
                              const value = e.currentTarget.value;
                              updatePreset(i, (prev) => ({
                                ...prev,
                                name: value,
                              }));
                            }}
                          />
                          <span className={S.summary} title={presetSummary(p)}>
                            {presetSummary(p)}
                          </span>
                        </div>
                        <Button
                          className={cn(BUTTON, S.iconButton, S.del)}
                          type="button"
                          onClick={() => removePreset(i)}
                          aria-label={`Delete preset: ${p.name}`}
                        >
                          ✕
                        </Button>
                      </div>

                      {isOpen && (
                        <div
                          className={S.presetBody}
                          id={`preset-${p.id}-body`}
                        >
                          <div className={S.fieldGrid}>
                            <label className={S.field}>
                              <span>Format selector</span>
                              <small>The value passed to `-f`.</small>
                              <input
                                className={CONTROL}
                                placeholder="bv*+ba/b"
                                value={p.format}
                                onChange={(e) => {
                                  const value = e.currentTarget.value;
                                  updatePreset(i, (prev) => ({
                                    ...prev,
                                    format: value,
                                  }));
                                }}
                              />
                            </label>

                            <label className={S.field}>
                              <span>Output template</span>
                              <small>The value passed to `-o`.</small>
                              <input
                                className={CONTROL}
                                placeholder="%(title)s [%(id)s].%(ext)s"
                                value={p.outputTemplate ?? ""}
                                onChange={(e) => {
                                  const value = e.currentTarget.value;
                                  updatePreset(i, (prev) => ({
                                    ...prev,
                                    outputTemplate: value || null,
                                  }));
                                }}
                              />
                            </label>

                            <label className={cn(S.field, S.span2)}>
                              <span>Extra arguments</span>
                              <small>
                                Whitespace-separated yt-dlp flags for advanced
                                cases.
                              </small>
                              <input
                                className={CONTROL}
                                placeholder="--merge-output-format mp4"
                                defaultValue={p.extraArgs.join(" ")}
                                onChange={(e) => {
                                  const value = e.currentTarget.value;
                                  updatePreset(i, (prev) => ({
                                    ...prev,
                                    extraArgs: value
                                      .split(/\s+/)
                                      .filter(Boolean),
                                  }));
                                }}
                              />
                            </label>
                          </div>

                          <div className={S.subsectionGrid}>
                            <div className={S.subCard}>
                              <h5 className={S.h5}>Subtitles</h5>
                              <label className={S.field}>
                                <span>Mode</span>
                                <select
                                  className={CONTROL}
                                  value={p.subtitles.mode}
                                  onChange={(e) => {
                                    const value = e.currentTarget
                                      .value as Preset["subtitles"]["mode"];
                                    updatePreset(i, (prev) => ({
                                      ...prev,
                                      subtitles: {
                                        ...prev.subtitles,
                                        mode: value,
                                      },
                                    }));
                                  }}
                                >
                                  <option value="none">None</option>
                                  <option value="embed">Embed</option>
                                  <option value="write">Write file</option>
                                  <option value="auto-embed">
                                    Auto-generated + embed
                                  </option>
                                  <option value="auto-write">
                                    Auto-generated + write
                                  </option>
                                </select>
                              </label>
                              <label className={S.field}>
                                <span>Languages</span>
                                <input
                                  className={CONTROL}
                                  type="text"
                                  placeholder="en,en.*"
                                  value={p.subtitles.langs}
                                  disabled={p.subtitles.mode === "none"}
                                  onChange={(e) => {
                                    const value = e.currentTarget.value;
                                    updatePreset(i, (prev) => ({
                                      ...prev,
                                      subtitles: {
                                        ...prev.subtitles,
                                        langs: value,
                                      },
                                    }));
                                  }}
                                />
                              </label>
                            </div>

                            <div className={S.subCard}>
                              <h5 className={S.h5}>SponsorBlock</h5>
                              <label className={S.field}>
                                <span>Action</span>
                                <select
                                  className={CONTROL}
                                  value={p.sponsorblock.action}
                                  onChange={(e) => {
                                    const value = e.currentTarget
                                      .value as Preset["sponsorblock"]["action"];
                                    updatePreset(i, (prev) => ({
                                      ...prev,
                                      sponsorblock: {
                                        ...prev.sponsorblock,
                                        action: value,
                                      },
                                    }));
                                  }}
                                >
                                  <option value="none">Off</option>
                                  <option value="mark">Mark chapters</option>
                                  <option value="remove">
                                    Remove segments
                                  </option>
                                </select>
                              </label>

                              {p.sponsorblock.action !== "none" && (
                                <div className={S.chips}>
                                  {SPONSORBLOCK_CATEGORIES.map((c) => (
                                    <Button
                                      key={c}
                                      type="button"
                                      className={cn(
                                        BUTTON,
                                        S.chip,
                                        p.sponsorblock.categories.includes(c) &&
                                          S.chipOn,
                                      )}
                                      aria-pressed={p.sponsorblock.categories.includes(
                                        c,
                                      )}
                                      onClick={() => toggleSbCategory(i, c)}
                                    >
                                      {c}
                                    </Button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className={cn(S.subCard, "gap-4")}>
                            <div className={cn(S.cardHead, S.presetsHead)}>
                              <div>
                                <h5 className={S.h5}>Post-processing</h5>
                                <p>
                                  Choose what metadata and sidecar files the
                                  preset should produce.
                                </p>
                              </div>
                              <label className={cn(S.field, "max-w-[220px]")}>
                                <span>Recode video</span>
                                <select
                                  className={CONTROL}
                                  value={p.postprocessing.recodeVideo ?? ""}
                                  onChange={(e) => {
                                    const value = e.currentTarget.value;
                                    updatePreset(i, (prev) => ({
                                      ...prev,
                                      postprocessing: {
                                        ...prev.postprocessing,
                                        recodeVideo: value || null,
                                      },
                                    }));
                                  }}
                                >
                                  <option value="">Don't recode</option>
                                  <option value="mp4">mp4</option>
                                  <option value="mkv">mkv</option>
                                  <option value="webm">webm</option>
                                  <option value="mov">mov</option>
                                  <option value="avi">avi</option>
                                </select>
                              </label>
                            </div>

                            <div className={S.checkGrid}>
                              {(
                                [
                                  ["embedMetadata", "Embed metadata"],
                                  ["embedThumbnail", "Embed thumbnail"],
                                  ["embedChapters", "Embed chapters"],
                                  ["writeThumbnail", "Write thumbnail"],
                                  ["writeInfoJson", "Write info JSON"],
                                  ["splitChapters", "Split by chapters"],
                                ] as const
                              ).map(([key, label]) => (
                                <label key={key} className={S.check}>
                                  <input
                                    className={CHECKBOX}
                                    type="checkbox"
                                    checked={p.postprocessing[key]}
                                    onChange={(e) => {
                                      const checked = e.currentTarget.checked;
                                      updatePreset(i, (prev) => ({
                                        ...prev,
                                        postprocessing: {
                                          ...prev.postprocessing,
                                          [key]: checked,
                                        },
                                      }));
                                    }}
                                  />
                                  <span>{label}</span>
                                </label>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        <footer className={S.footer}>
          <div className="min-w-0">
            {!settingsValid ? (
              <span className={S.err}>
                Check the highlighted numeric limits.
              </span>
            ) : hasChanges ? (
              <span className={S.dirty}>Unsaved changes</span>
            ) : (
              <span className={S.hint}>Everything is saved.</span>
            )}
          </div>
          <div className={S.row}>
            <Button
              type="button"
              className={cn(BUTTON, BTN_GHOST)}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="button"
              className={cn(BUTTON, BTN_PRIMARY)}
              onClick={save}
              disabled={!hasChanges || !settingsValid}
            >
              Save changes
            </Button>
          </div>
        </footer>
      </div>
    </Modal>
  );
}
