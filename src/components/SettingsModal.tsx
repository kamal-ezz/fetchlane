import { useEffect, useState } from "react";
import {
  useStore,
  settings,
  saveSettings,
  presets,
  savePresets,
  ytdlpStatus,
  checkYtdlp,
  updateYtdlp,
} from "../lib/stores";
import { api } from "../lib/api";
import type { Preset, SponsorBlockCategory } from "../lib/types";
import { SPONSORBLOCK_CATEGORIES } from "../lib/types";
import "./SettingsModal.css";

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

  const [activeSection, setActiveSection] = useState<SettingsSection>("general");
  const [local, setLocal] = useState(() => ({ ...$settings }));
  const [localPresets, setLocalPresets] = useState<Preset[]>(() =>
    JSON.parse(JSON.stringify($presets)),
  );
  const [busy, setBusy] = useState(false);
  const [expandedPresets, setExpandedPresets] = useState<Set<string>>(
    () => new Set(),
  );

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  function togglePreset(id: string) {
    setExpandedPresets((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function updatePreset(i: number, patch: (p: Preset) => Preset) {
    setLocalPresets((prev) =>
      prev.map((p, idx) => (idx === i ? patch(p) : p)),
    );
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

  function closeFromBackdrop(e: React.MouseEvent) {
    if (e.target === e.currentTarget) onClose();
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

  return (
    <div
      className="settings-backdrop"
      onClick={closeFromBackdrop}
      role="presentation"
    >
      <div
        className="modal-shell"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        tabIndex={-1}
      >
        <aside className="sidebar">
          <div className="sidebar-head">
            <p className="eyebrow">Workspace</p>
            <h2 id="settings-title">Settings</h2>
            <p className="sidebar-copy">
              Keep Fetchlane pointed at the right tools, tuned for your
              connection, and ready with reusable presets.
            </p>
          </div>

          <div className="status-hero">
            <div className="status-hero-top">
              <span className="hero-kicker">yt-dlp</span>
              <span
                className={[
                  "hero-pill",
                  $ytdlpStatus.phase === "error" ? "error" : "",
                  $ytdlpStatus.updateAvailable ? "available" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                {$ytdlpStatus.message ?? "Status unavailable"}
              </span>
            </div>
            <strong>{info?.version ?? "Detecting version..."}</strong>
            <span className="hero-sub">
              {info?.source ? `${info.source} binary` : "Waiting for binary info"}
            </span>
          </div>

          <nav className="section-nav" aria-label="Settings sections">
            {SECTION_META.map((section) => (
              <button
                key={section.id}
                type="button"
                className={`section-link${activeSection === section.id ? " active" : ""}`}
                onClick={() => setActiveSection(section.id)}
              >
                <span>{section.title}</span>
                <small>{section.blurb}</small>
              </button>
            ))}
          </nav>

          <div className="sidebar-facts">
            <div className="fact-card">
              <span className="fact-label">Output folder</span>
              <strong title={local.outputDir}>
                {local.outputDir || "Not set"}
              </strong>
            </div>
            <div className="fact-grid">
              <div className="fact-card compact">
                <span className="fact-label">Presets</span>
                <strong>{presetCount}</strong>
              </div>
              <div className="fact-card compact">
                <span className="fact-label">Queue slots</span>
                <strong>{local.maxConcurrent}</strong>
              </div>
            </div>
          </div>
        </aside>

        <div className="modal">
          <header className="modal-header">
            <div>
              <p className="eyebrow">Preferences</p>
              <h3>
                {
                  SECTION_META.find((section) => section.id === activeSection)
                    ?.title
                }
              </h3>
            </div>
            <button
              className="close"
              type="button"
              onClick={onClose}
              aria-label="Close settings"
            >
              ✕
            </button>
          </header>

          <div className="content">
            {activeSection === "general" && (
              <>
                <section className="section-card">
                  <div className="card-head">
                    <div>
                      <h4>yt-dlp</h4>
                      <p>
                        Check the active binary, switch to a custom path, and
                        control update behavior.
                      </p>
                    </div>
                    {info && <span className="badge">{info.source}</span>}
                  </div>

                  {info && (
                    <div className="info-panel">
                      <div className="stat">
                        <span>Current</span>
                        <strong>{info.version}</strong>
                      </div>
                      <div className="stat">
                        <span>Latest</span>
                        <strong>{$ytdlpStatus.latestKnown ?? "Unknown"}</strong>
                      </div>
                      <div className="stat full">
                        <span>Binary path</span>
                        <code>{info.path}</code>
                      </div>
                    </div>
                  )}

                  {$ytdlpStatus.error && (
                    <p className="err">{$ytdlpStatus.error}</p>
                  )}

                  <div className="button-row">
                    <button
                      type="button"
                      onClick={checkUpdate}
                      disabled={busy || $ytdlpStatus.phase === "updating"}
                    >
                      {checkLabel}
                    </button>
                    <button
                      type="button"
                      className="primary"
                      onClick={installUpdate}
                      disabled={!canInstall}
                    >
                      {installLabel}
                    </button>
                  </div>

                  {!$ytdlpStatus.updateSupported ? (
                    <p className="hint">
                      Custom yt-dlp binaries are visible here, but Fetchlane
                      will not fetch updates for them.
                    </p>
                  ) : $ytdlpStatus.updateAvailable ? (
                    <p className="hint">
                      An update is ready. Install it now, or let Fetchlane
                      apply it automatically on launch.
                    </p>
                  ) : (
                    <p className="hint">
                      Fetchlane checks for yt-dlp updates on launch and keeps
                      the current version visible here.
                    </p>
                  )}

                  <div className="field-grid">
                    <label className="field span-2">
                      <span>Custom binary path</span>
                      <small>{customPathLabel}</small>
                      <div className="path-row">
                        <input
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

                    <label className="toggle">
                      <div>
                        <span>Auto-update on launch</span>
                        <small>Recommended for the managed binary.</small>
                      </div>
                      <input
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
                </section>

                <section className="section-card">
                  <div className="card-head">
                    <div>
                      <h4>Downloads</h4>
                      <p>
                        Choose where files go and how aggressively Fetchlane
                        downloads in parallel.
                      </p>
                    </div>
                  </div>

                  <div className="field-grid">
                    <label className="field span-2">
                      <span>Default output directory</span>
                      <small>Used unless a preset or job overrides it.</small>
                      <div className="path-row">
                        <input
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

                    <label className="field">
                      <span>Max concurrent downloads</span>
                      <small>How many jobs can run at the same time.</small>
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={local.maxConcurrent}
                        onChange={(e) =>
                          setLocal((prev) => ({
                            ...prev,
                            maxConcurrent: e.currentTarget.valueAsNumber,
                          }))
                        }
                      />
                    </label>

                    <label className="field">
                      <span>Cookies from browser</span>
                      <small>
                        Useful for age-restricted or bot-protected videos.
                      </small>
                      <select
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
                  </div>

                  <label className="toggle archive-toggle">
                    <div>
                      <span>Download archive</span>
                      <small>
                        Skip videos that were already fetched before.
                      </small>
                    </div>
                    <input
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
                </section>
              </>
            )}

            {activeSection === "network" && (
              <section className="section-card">
                <div className="card-head">
                  <div>
                    <h4>Network behavior</h4>
                    <p>
                      Tune yt-dlp for slower links, flaky sites, or proxy
                      routing.
                    </p>
                  </div>
                </div>

                <div className="field-grid">
                  <label className="field">
                    <span>Rate limit</span>
                    <small>Example: `5M`. Leave empty for unlimited speed.</small>
                    <input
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

                  <label className="field">
                    <span>Retries</span>
                    <small>
                      Applies to both item retries and fragment retries.
                    </small>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={local.retries}
                      onChange={(e) =>
                        setLocal((prev) => ({
                          ...prev,
                          retries: e.currentTarget.valueAsNumber,
                        }))
                      }
                    />
                  </label>

                  <label className="field">
                    <span>Concurrent fragments</span>
                    <small>Parallel chunk downloads inside a single job.</small>
                    <input
                      type="number"
                      min={1}
                      max={16}
                      value={local.concurrentFragments}
                      onChange={(e) =>
                        setLocal((prev) => ({
                          ...prev,
                          concurrentFragments: e.currentTarget.valueAsNumber,
                        }))
                      }
                    />
                  </label>

                  <label className="field">
                    <span>Proxy</span>
                    <small>
                      Supports `http://`, `https://`, and `socks5://` endpoints.
                    </small>
                    <input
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

                <div className="callout">
                  These map to yt-dlp flags such as `--limit-rate`, `--retries`,
                  `--fragment-retries`, `-N`, and `--proxy`.
                </div>
              </section>
            )}

            {activeSection === "presets" && (
              <section className="section-card">
                <div className="card-head presets-head">
                  <div>
                    <h4>Download presets</h4>
                    <p>
                      Build reusable format, subtitle, SponsorBlock, and
                      post-processing combinations.
                    </p>
                  </div>
                  <button type="button" className="primary" onClick={addPreset}>
                    Add preset
                  </button>
                </div>

                <div className="presets-meta">
                  <span className="badge">
                    {presetCount} preset{presetCount === 1 ? "" : "s"}
                  </span>
                  <span className="hint">
                    Collapsed presets show a compact summary so you can scan
                    faster.
                  </span>
                </div>

                <div className="presets">
                  {localPresets.map((p, i) => {
                    const isOpen = expandedPresets.has(p.id);
                    return (
                      <article
                        key={p.id}
                        className={`preset-card${isOpen ? " open" : ""}`}
                      >
                        <div className="preset-head">
                          <button
                            type="button"
                            className="caret"
                            onClick={() => togglePreset(p.id)}
                            aria-expanded={isOpen}
                            aria-label={
                              isOpen ? "Collapse preset" : "Expand preset"
                            }
                          >
                            {isOpen ? "▾" : "▸"}
                          </button>
                          <div className="preset-heading">
                            <input
                              className="name"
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
                            <span className="summary" title={presetSummary(p)}>
                              {presetSummary(p)}
                            </span>
                          </div>
                          <button
                            className="del"
                            type="button"
                            onClick={() => removePreset(i)}
                            aria-label="Delete preset"
                          >
                            ✕
                          </button>
                        </div>

                        {isOpen && (
                          <div className="preset-body">
                            <div className="field-grid">
                              <label className="field">
                                <span>Format selector</span>
                                <small>The value passed to `-f`.</small>
                                <input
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

                              <label className="field">
                                <span>Output template</span>
                                <small>The value passed to `-o`.</small>
                                <input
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

                              <label className="field span-2">
                                <span>Extra arguments</span>
                                <small>
                                  Whitespace-separated yt-dlp flags for
                                  advanced cases.
                                </small>
                                <input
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

                            <div className="subsection-grid">
                              <div className="sub-card">
                                <h5>Subtitles</h5>
                                <label className="field">
                                  <span>Mode</span>
                                  <select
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
                                <label className="field">
                                  <span>Languages</span>
                                  <input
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

                              <div className="sub-card">
                                <h5>SponsorBlock</h5>
                                <label className="field">
                                  <span>Action</span>
                                  <select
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
                                  <div className="sb-cats">
                                    {SPONSORBLOCK_CATEGORIES.map((c) => (
                                      <button
                                        key={c}
                                        type="button"
                                        className={`sb-chip${
                                          p.sponsorblock.categories.includes(c)
                                            ? " on"
                                            : ""
                                        }`}
                                        onClick={() => toggleSbCategory(i, c)}
                                      >
                                        {c}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="sub-card pp-card">
                              <div className="pp-head">
                                <div>
                                  <h5>Post-processing</h5>
                                  <p>
                                    Choose what metadata and sidecar files the
                                    preset should produce.
                                  </p>
                                </div>
                                <label className="field recode-field">
                                  <span>Recode video</span>
                                  <select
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

                              <div className="check-grid">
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
                                  <label key={key} className="pp-check">
                                    <input
                                      type="checkbox"
                                      checked={p.postprocessing[key]}
                                      onChange={(e) => {
                                        const checked =
                                          e.currentTarget.checked;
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

          <footer className="footer">
            <div className="footer-copy">
              {hasChanges ? (
                <span className="dirty">Unsaved changes</span>
              ) : (
                <span className="hint">Everything is saved.</span>
              )}
            </div>
            <div className="footer-actions">
              <button type="button" className="ghost" onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                onClick={save}
                disabled={!hasChanges}
              >
                Save changes
              </button>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}
