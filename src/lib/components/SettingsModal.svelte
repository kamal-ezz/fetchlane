<script lang="ts">
  import {
    settings,
    saveSettings,
    presets,
    savePresets,
    ytdlpStatus,
    checkYtdlp,
    updateYtdlp,
  } from "../stores";
  import { api } from "../api";
  import type { Preset, SponsorBlockCategory } from "../types";
  import { SPONSORBLOCK_CATEGORIES } from "../types";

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

  let { onClose }: Props = $props();

  let activeSection = $state<SettingsSection>("general");
  let local = $state({ ...$settings });
  let localPresets = $state<Preset[]>(JSON.parse(JSON.stringify($presets)));
  let busy = $state(false);
  let expandedPresets = $state<Set<string>>(new Set());

  function togglePreset(id: string) {
    const next = new Set(expandedPresets);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    expandedPresets = next;
  }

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

  async function pickOutputDir() {
    const result = (await api.showOpenDialog({
      properties: ["openDirectory"],
      defaultPath: local.outputDir,
    })) as { canceled: boolean; filePaths: string[] };
    if (!result.canceled && result.filePaths.length > 0) {
      local.outputDir = result.filePaths[0];
    }
  }

  async function pickYtdlpPath() {
    const result = (await api.showOpenDialog({
      properties: ["openFile"],
    })) as { canceled: boolean; filePaths: string[] };
    if (!result.canceled && result.filePaths.length > 0) {
      local.customYtdlpPath = result.filePaths[0];
    }
  }

  async function checkUpdate() {
    busy = true;
    try {
      await checkYtdlp();
    } finally {
      busy = false;
    }
  }

  async function installUpdate() {
    busy = true;
    try {
      await updateYtdlp();
    } finally {
      busy = false;
    }
  }

  function addPreset() {
    const id = crypto.randomUUID();
    localPresets = [
      ...localPresets,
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
    ];
    expandedPresets = new Set([...expandedPresets, id]);
    activeSection = "presets";
  }

  function removePreset(i: number) {
    localPresets = localPresets.filter((_, idx) => idx !== i);
  }

  function toggleSbCategory(p: Preset, c: SponsorBlockCategory) {
    const has = p.sponsorblock.categories.includes(c);
    p.sponsorblock.categories = has
      ? p.sponsorblock.categories.filter((x) => x !== c)
      : [...p.sponsorblock.categories, c];
  }

  async function save() {
    await saveSettings({ ...local });
    await savePresets(localPresets);
    onClose();
  }

  function closeFromBackdrop(e: MouseEvent) {
    if (e.target === e.currentTarget) onClose();
  }

  const info = $derived($ytdlpStatus.info);
  const canInstall = $derived(
    !!info &&
      $ytdlpStatus.updateSupported &&
      $ytdlpStatus.updateAvailable &&
      $ytdlpStatus.phase !== "checking" &&
      $ytdlpStatus.phase !== "updating" &&
      !busy,
  );
  const checkLabel = $derived(
    busy || $ytdlpStatus.phase === "checking" ? "Checking..." : "Check now",
  );
  const installLabel = $derived.by(() => {
    if (busy || $ytdlpStatus.phase === "updating") return "Installing...";
    if ($ytdlpStatus.updateAvailable && $ytdlpStatus.latestKnown) {
      return `Install ${$ytdlpStatus.latestKnown}`;
    }
    return "Install update";
  });
  const presetCount = $derived(localPresets.length);
  const customPathLabel = $derived(
    local.customYtdlpPath ? "Custom path active" : "Auto-detected binary",
  );
  const settingsDirty = $derived.by(
    () => JSON.stringify(local) !== JSON.stringify($settings),
  );
  const presetsDirty = $derived.by(
    () => JSON.stringify(localPresets) !== JSON.stringify($presets),
  );
  const hasChanges = $derived(settingsDirty || presetsDirty);
</script>

<div
  class="backdrop"
  onclick={closeFromBackdrop}
  onkeydown={(e) => e.key === "Escape" && onClose()}
  role="presentation"
>
  <div class="modal-shell" role="dialog" aria-modal="true" aria-labelledby="settings-title" tabindex="-1">
    <aside class="sidebar">
      <div class="sidebar-head">
        <p class="eyebrow">Workspace</p>
        <h2 id="settings-title">Settings</h2>
        <p class="sidebar-copy">
          Keep Fetchlane pointed at the right tools, tuned for your connection, and ready with reusable presets.
        </p>
      </div>

      <div class="status-hero">
        <div class="status-hero-top">
          <span class="hero-kicker">yt-dlp</span>
          <span
            class="hero-pill"
            class:error={$ytdlpStatus.phase === "error"}
            class:available={$ytdlpStatus.updateAvailable}
          >
            {$ytdlpStatus.message ?? "Status unavailable"}
          </span>
        </div>
        <strong>{info?.version ?? "Detecting version..."}</strong>
        <span class="hero-sub">
          {info?.source ? `${info.source} binary` : "Waiting for binary info"}
        </span>
      </div>

      <nav class="section-nav" aria-label="Settings sections">
        {#each SECTION_META as section}
          <button
            type="button"
            class="section-link"
            class:active={activeSection === section.id}
            onclick={() => (activeSection = section.id)}
          >
            <span>{section.title}</span>
            <small>{section.blurb}</small>
          </button>
        {/each}
      </nav>

      <div class="sidebar-facts">
        <div class="fact-card">
          <span class="fact-label">Output folder</span>
          <strong title={local.outputDir}>{local.outputDir || "Not set"}</strong>
        </div>
        <div class="fact-grid">
          <div class="fact-card compact">
            <span class="fact-label">Presets</span>
            <strong>{presetCount}</strong>
          </div>
          <div class="fact-card compact">
            <span class="fact-label">Queue slots</span>
            <strong>{local.maxConcurrent}</strong>
          </div>
        </div>
      </div>
    </aside>

    <div class="modal">
      <header class="modal-header">
        <div>
          <p class="eyebrow">Preferences</p>
          <h3>{SECTION_META.find((section) => section.id === activeSection)?.title}</h3>
        </div>
        <button class="close" type="button" onclick={onClose} aria-label="Close settings">✕</button>
      </header>

      <div class="content">
        {#if activeSection === "general"}
          <section class="section-card">
            <div class="card-head">
              <div>
                <h4>yt-dlp</h4>
                <p>Check the active binary, switch to a custom path, and control update behavior.</p>
              </div>
              {#if info}
                <span class="badge">{info.source}</span>
              {/if}
            </div>

            {#if info}
              <div class="info-panel">
                <div class="stat">
                  <span>Current</span>
                  <strong>{info.version}</strong>
                </div>
                <div class="stat">
                  <span>Latest</span>
                  <strong>{$ytdlpStatus.latestKnown ?? "Unknown"}</strong>
                </div>
                <div class="stat full">
                  <span>Binary path</span>
                  <code>{info.path}</code>
                </div>
              </div>
            {/if}

            {#if $ytdlpStatus.error}
              <p class="err">{$ytdlpStatus.error}</p>
            {/if}

            <div class="button-row">
              <button type="button" onclick={checkUpdate} disabled={busy || $ytdlpStatus.phase === "updating"}>
                {checkLabel}
              </button>
              <button type="button" class="primary" onclick={installUpdate} disabled={!canInstall}>
                {installLabel}
              </button>
            </div>

            {#if !$ytdlpStatus.updateSupported}
              <p class="hint">
                Custom yt-dlp binaries are visible here, but Fetchlane will not fetch updates for them.
              </p>
            {:else if $ytdlpStatus.updateAvailable}
              <p class="hint">
                An update is ready. Install it now, or let Fetchlane apply it automatically on launch.
              </p>
            {:else}
              <p class="hint">
                Fetchlane checks for yt-dlp updates on launch and keeps the current version visible here.
              </p>
            {/if}

            <div class="field-grid">
              <label class="field span-2">
                <span>Custom binary path</span>
                <small>{customPathLabel}</small>
                <div class="path-row">
                  <input
                    type="text"
                    placeholder="Leave empty to use the managed or system binary"
                    value={local.customYtdlpPath ?? ""}
                    oninput={(e) => (local.customYtdlpPath = e.currentTarget.value || null)}
                  />
                  <button type="button" onclick={pickYtdlpPath}>Browse...</button>
                </div>
              </label>

              <label class="toggle">
                <div>
                  <span>Auto-update on launch</span>
                  <small>Recommended for the managed binary.</small>
                </div>
                <input type="checkbox" bind:checked={local.autoUpdateYtdlp} />
              </label>
            </div>
          </section>

          <section class="section-card">
            <div class="card-head">
              <div>
                <h4>Downloads</h4>
                <p>Choose where files go and how aggressively Fetchlane downloads in parallel.</p>
              </div>
            </div>

            <div class="field-grid">
              <label class="field span-2">
                <span>Default output directory</span>
                <small>Used unless a preset or job overrides it.</small>
                <div class="path-row">
                  <input type="text" bind:value={local.outputDir} />
                  <button type="button" onclick={pickOutputDir}>Browse...</button>
                </div>
              </label>

              <label class="field">
                <span>Max concurrent downloads</span>
                <small>How many jobs can run at the same time.</small>
                <input type="number" min="1" max="8" bind:value={local.maxConcurrent} />
              </label>

              <label class="field">
                <span>Cookies from browser</span>
                <small>Useful for age-restricted or bot-protected videos.</small>
                <select
                  value={local.cookiesFromBrowser ?? ""}
                  onchange={(e) => (local.cookiesFromBrowser = e.currentTarget.value || null)}
                >
                  <option value="">None</option>
                  {#each COOKIE_BROWSERS as browser}
                    <option value={browser}>{browser[0].toUpperCase() + browser.slice(1)}</option>
                  {/each}
                </select>
              </label>
            </div>

            <label class="toggle archive-toggle">
              <div>
                <span>Download archive</span>
                <small>Skip videos that were already fetched before.</small>
              </div>
              <input type="checkbox" bind:checked={local.useDownloadArchive} />
            </label>
          </section>
        {/if}

        {#if activeSection === "network"}
          <section class="section-card">
            <div class="card-head">
              <div>
                <h4>Network behavior</h4>
                <p>Tune yt-dlp for slower links, flaky sites, or proxy routing.</p>
              </div>
            </div>

            <div class="field-grid">
              <label class="field">
                <span>Rate limit</span>
                <small>Example: `5M`. Leave empty for unlimited speed.</small>
                <input
                  type="text"
                  placeholder="e.g. 5M"
                  bind:value={local.rateLimit}
                />
              </label>

              <label class="field">
                <span>Retries</span>
                <small>Applies to both item retries and fragment retries.</small>
                <input type="number" min="0" max="100" bind:value={local.retries} />
              </label>

              <label class="field">
                <span>Concurrent fragments</span>
                <small>Parallel chunk downloads inside a single job.</small>
                <input
                  type="number"
                  min="1"
                  max="16"
                  bind:value={local.concurrentFragments}
                />
              </label>

              <label class="field">
                <span>Proxy</span>
                <small>Supports `http://`, `https://`, and `socks5://` endpoints.</small>
                <input
                  type="text"
                  placeholder="socks5://127.0.0.1:1080"
                  bind:value={local.proxy}
                />
              </label>
            </div>

            <div class="callout">
              These map to yt-dlp flags such as `--limit-rate`, `--retries`, `--fragment-retries`, `-N`, and `--proxy`.
            </div>
          </section>
        {/if}

        {#if activeSection === "presets"}
          <section class="section-card">
            <div class="card-head presets-head">
              <div>
                <h4>Download presets</h4>
                <p>Build reusable format, subtitle, SponsorBlock, and post-processing combinations.</p>
              </div>
              <button type="button" class="primary" onclick={addPreset}>Add preset</button>
            </div>

            <div class="presets-meta">
              <span class="badge">{presetCount} preset{presetCount === 1 ? "" : "s"}</span>
              <span class="hint">Collapsed presets show a compact summary so you can scan faster.</span>
            </div>

            <div class="presets">
              {#each localPresets as p, i}
                {@const isOpen = expandedPresets.has(p.id)}
                <article class="preset-card" class:open={isOpen}>
                  <div class="preset-head">
                    <button
                      type="button"
                      class="caret"
                      onclick={() => togglePreset(p.id)}
                      aria-expanded={isOpen}
                      aria-label={isOpen ? "Collapse preset" : "Expand preset"}
                    >
                      {isOpen ? "▾" : "▸"}
                    </button>
                    <div class="preset-heading">
                      <input class="name" placeholder="Preset name" bind:value={p.name} />
                      <span class="summary" title={presetSummary(p)}>{presetSummary(p)}</span>
                    </div>
                    <button class="del" type="button" onclick={() => removePreset(i)} aria-label="Delete preset">✕</button>
                  </div>

                  {#if isOpen}
                    <div class="preset-body">
                      <div class="field-grid">
                        <label class="field">
                          <span>Format selector</span>
                          <small>The value passed to `-f`.</small>
                          <input placeholder="bv*+ba/b" bind:value={p.format} />
                        </label>

                        <label class="field">
                          <span>Output template</span>
                          <small>The value passed to `-o`.</small>
                          <input
                            placeholder="%(title)s [%(id)s].%(ext)s"
                            value={p.outputTemplate ?? ""}
                            oninput={(e) => (p.outputTemplate = e.currentTarget.value || null)}
                          />
                        </label>

                        <label class="field span-2">
                          <span>Extra arguments</span>
                          <small>Whitespace-separated yt-dlp flags for advanced cases.</small>
                          <input
                            placeholder="--merge-output-format mp4"
                            value={p.extraArgs.join(" ")}
                            oninput={(e) =>
                              (p.extraArgs = e.currentTarget.value.split(/\s+/).filter(Boolean))}
                          />
                        </label>
                      </div>

                      <div class="subsection-grid">
                        <div class="sub-card">
                          <h5>Subtitles</h5>
                          <label class="field">
                            <span>Mode</span>
                            <select bind:value={p.subtitles.mode}>
                              <option value="none">None</option>
                              <option value="embed">Embed</option>
                              <option value="write">Write file</option>
                              <option value="auto-embed">Auto-generated + embed</option>
                              <option value="auto-write">Auto-generated + write</option>
                            </select>
                          </label>
                          <label class="field">
                            <span>Languages</span>
                            <input
                              type="text"
                              placeholder="en,en.*"
                              bind:value={p.subtitles.langs}
                              disabled={p.subtitles.mode === "none"}
                            />
                          </label>
                        </div>

                        <div class="sub-card">
                          <h5>SponsorBlock</h5>
                          <label class="field">
                            <span>Action</span>
                            <select bind:value={p.sponsorblock.action}>
                              <option value="none">Off</option>
                              <option value="mark">Mark chapters</option>
                              <option value="remove">Remove segments</option>
                            </select>
                          </label>

                          {#if p.sponsorblock.action !== "none"}
                            <div class="sb-cats">
                              {#each SPONSORBLOCK_CATEGORIES as c}
                                <button
                                  type="button"
                                  class="sb-chip"
                                  class:on={p.sponsorblock.categories.includes(c)}
                                  onclick={() => toggleSbCategory(p, c)}
                                >
                                  {c}
                                </button>
                              {/each}
                            </div>
                          {/if}
                        </div>
                      </div>

                      <div class="sub-card pp-card">
                        <div class="pp-head">
                          <div>
                            <h5>Post-processing</h5>
                            <p>Choose what metadata and sidecar files the preset should produce.</p>
                          </div>
                          <label class="field recode-field">
                            <span>Recode video</span>
                            <select
                              value={p.postprocessing.recodeVideo ?? ""}
                              onchange={(e) =>
                                (p.postprocessing.recodeVideo = e.currentTarget.value || null)}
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

                        <div class="check-grid">
                          <label class="pp-check">
                            <input type="checkbox" bind:checked={p.postprocessing.embedMetadata} />
                            <span>Embed metadata</span>
                          </label>
                          <label class="pp-check">
                            <input type="checkbox" bind:checked={p.postprocessing.embedThumbnail} />
                            <span>Embed thumbnail</span>
                          </label>
                          <label class="pp-check">
                            <input type="checkbox" bind:checked={p.postprocessing.embedChapters} />
                            <span>Embed chapters</span>
                          </label>
                          <label class="pp-check">
                            <input type="checkbox" bind:checked={p.postprocessing.writeThumbnail} />
                            <span>Write thumbnail</span>
                          </label>
                          <label class="pp-check">
                            <input type="checkbox" bind:checked={p.postprocessing.writeInfoJson} />
                            <span>Write info JSON</span>
                          </label>
                          <label class="pp-check">
                            <input type="checkbox" bind:checked={p.postprocessing.splitChapters} />
                            <span>Split by chapters</span>
                          </label>
                        </div>
                      </div>
                    </div>
                  {/if}
                </article>
              {/each}
            </div>
          </section>
        {/if}
      </div>

      <footer class="footer">
        <div class="footer-copy">
          {#if hasChanges}
            <span class="dirty">Unsaved changes</span>
          {:else}
            <span class="hint">Everything is saved.</span>
          {/if}
        </div>
        <div class="footer-actions">
          <button type="button" class="ghost" onclick={onClose}>Cancel</button>
          <button type="button" class="primary" onclick={save} disabled={!hasChanges}>Save changes</button>
        </div>
      </footer>
    </div>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: grid;
    place-items: center;
    padding: 1.25rem;
    background: rgba(9, 12, 20, 0.58);
    backdrop-filter: blur(10px);
  }

  .modal-shell {
    width: min(1120px, 100%);
    max-height: min(92vh, 980px);
    display: grid;
    grid-template-columns: 270px minmax(0, 1fr);
    border-radius: 16px;
    overflow: hidden;
    border: 1px solid var(--border);
    background: var(--panel);
    box-shadow:
      0 20px 70px rgba(0, 0, 0, 0.3),
      0 4px 18px rgba(0, 0, 0, 0.14);
  }

  .modal-shell *,
  .modal-shell *::before,
  .modal-shell *::after {
    box-sizing: border-box;
  }

  .sidebar {
    display: flex;
    flex-direction: column;
    gap: 1.15rem;
    padding: 1.25rem;
    background: color-mix(in srgb, var(--panel) 94%, var(--bg));
    border-right: 1px solid var(--border);
  }

  .sidebar-head {
    display: grid;
    gap: 0.45rem;
  }

  .eyebrow {
    margin: 0;
    text-transform: uppercase;
    letter-spacing: 0.12em;
    font-size: 0.72rem;
    color: var(--muted);
  }

  h2,
  h3,
  h4,
  h5 {
    margin: 0;
  }

  .sidebar-copy,
  .card-head p,
  .hero-sub,
  .field small,
  .hint,
  .pp-head p {
    margin: 0;
    color: var(--muted);
    line-height: 1.45;
  }

  .status-hero,
  .fact-card,
  .section-link,
  .section-card,
  .sub-card,
  .preset-card,
  .callout {
    border: 0;
    background: transparent;
  }

  .status-hero {
    display: grid;
    gap: 0.35rem;
    padding: 0.8rem 0;
    border-top: 1px solid var(--border);
    border-bottom: 1px solid var(--border);
  }

  .status-hero-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .hero-kicker {
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--muted);
  }

  .hero-pill,
  .badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 999px;
    padding: 0.3rem 0.65rem;
    font-size: 0.75rem;
    font-weight: 700;
    background: color-mix(in srgb, var(--hover) 60%, transparent);
    color: var(--muted);
    white-space: nowrap;
  }

  .hero-pill.available {
    color: var(--warn);
    background: color-mix(in srgb, var(--warn) 12%, transparent);
  }

  .hero-pill.error {
    color: var(--danger);
    background: color-mix(in srgb, var(--danger) 12%, transparent);
  }

  .section-nav,
  .sidebar-facts {
    display: grid;
    gap: 0.2rem;
  }

  .section-link {
    width: 100%;
    display: grid;
    gap: 0.15rem;
    padding: 0.72rem 0.75rem;
    border-radius: 8px;
    cursor: pointer;
    text-align: left;
    color: inherit;
    font: inherit;
    transition:
      background 120ms ease;
  }

  .section-link span {
    font-weight: 700;
  }

  .section-link small {
    color: var(--muted);
  }

  .section-link:hover,
  .section-link.active {
    background: color-mix(in srgb, var(--accent) 12%, transparent);
  }

  .section-link.active span {
    color: var(--accent);
  }

  .fact-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.85rem;
  }

  .fact-card {
    display: grid;
    gap: 0.3rem;
    padding: 0.7rem 0;
    border-bottom: 1px solid var(--border);
  }

  .fact-card strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .fact-card.compact {
    padding: 0.7rem 0;
  }

  .fact-label {
    color: var(--muted);
    font-size: 0.76rem;
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }

  .modal {
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--panel);
  }

  .modal-header,
  .footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 1.05rem 1.3rem;
  }

  .modal-header {
    border-bottom: 1px solid var(--border);
  }

  .content {
    flex: 1;
    min-height: 0;
    overflow: auto;
    display: grid;
    gap: 1.2rem;
    padding: 1.1rem 1.3rem;
  }

  .section-card {
    display: grid;
    gap: 1rem;
    padding: 0 0 1.2rem;
    border-bottom: 1px solid var(--border);
    border-radius: 0;
  }

  .section-card:last-child {
    border-bottom: 0;
    padding-bottom: 0;
  }

  .card-head,
  .presets-head,
  .pp-head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 1rem;
  }

  .card-head {
    border-bottom: 0;
    padding-bottom: 0;
  }

  .info-panel {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.75rem;
  }

  .stat {
    display: grid;
    gap: 0.35rem;
    padding: 0.7rem 0;
    border-top: 1px solid var(--border);
  }

  .stat span {
    color: var(--muted);
    font-size: 0.82rem;
  }

  .stat.full {
    grid-column: 1 / -1;
  }

  code {
    overflow-wrap: anywhere;
    font-size: 0.84rem;
  }

  .button-row,
  .footer-actions,
  .path-row {
    display: flex;
    gap: 0.75rem;
    align-items: center;
  }

  .field-grid,
  .subsection-grid {
    display: grid;
    gap: 0.9rem;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .field,
  .toggle {
    display: grid;
    gap: 0.35rem;
  }

  .field span,
  .toggle span {
    font-weight: 600;
  }

  .recode-field {
    max-width: 220px;
  }

  .span-2 {
    grid-column: 1 / -1;
  }

  .toggle {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 1rem;
    padding: 0.9rem 0;
    border-top: 1px solid var(--border);
    border-radius: 0;
    background: transparent;
  }

  .archive-toggle {
    margin-top: 0.1rem;
  }

  input,
  select,
  button {
    font: inherit;
  }

  input[type="text"],
  input[type="number"],
  select {
    width: 100%;
    min-width: 0;
    padding: 0.72rem 0.85rem;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--input-bg);
    color: inherit;
  }

  input:focus,
  select:focus,
  button:focus-visible {
    outline: 2px solid color-mix(in srgb, var(--accent) 60%, white 40%);
    outline-offset: 1px;
  }

  button {
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 0.72rem 0.95rem;
    background: transparent;
    color: inherit;
    cursor: pointer;
    transition:
      background 120ms ease,
      border-color 120ms ease,
      transform 120ms ease;
  }

  button:hover:not(:disabled) {
    background: var(--hover);
  }

  button:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .primary {
    border-color: color-mix(in srgb, var(--accent) 56%, var(--border));
    background: var(--accent);
    color: white;
  }

  .primary:hover:not(:disabled) {
    background: color-mix(in srgb, var(--accent) 88%, white 12%);
  }

  .ghost {
    background: transparent;
  }

  .close,
  .caret,
  .del {
    flex: none;
    width: 40px;
    height: 40px;
    padding: 0;
    display: inline-grid;
    place-items: center;
  }

  .close {
    border-radius: 999px;
  }

  .err {
    margin: 0;
    padding: 0.75rem 0;
    border-top: 1px solid color-mix(in srgb, var(--danger) 45%, var(--border));
    border-radius: 0;
    background: transparent;
    color: var(--danger);
  }

  .callout {
    padding: 0.85rem 0;
    border-top: 1px solid var(--border);
    border-radius: 0;
    color: var(--muted);
    line-height: 1.45;
  }

  .presets-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
  }

  .presets {
    display: grid;
    gap: 0.9rem;
  }

  .preset-card {
    border-top: 1px solid var(--border);
    border-radius: 0;
    overflow: hidden;
  }

  .preset-card.open {
    border-color: color-mix(in srgb, var(--accent) 36%, var(--border));
  }

  .preset-head {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 0.85rem;
    align-items: center;
    padding: 0.95rem 0;
  }

  .preset-heading {
    min-width: 0;
    display: grid;
    gap: 0.35rem;
  }

  .name {
    font-size: 1rem;
    font-weight: 700;
    background: transparent;
    border-color: transparent;
    padding-inline: 0;
  }

  .summary {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted);
    font-size: 0.86rem;
  }

  .preset-body {
    display: grid;
    gap: 1rem;
    padding: 0 0 1rem;
  }

  .sub-card {
    display: grid;
    gap: 0.85rem;
    padding: 1rem 0 0;
    border-top: 1px solid var(--border);
    border-radius: 0;
  }

  .sb-cats,
  .check-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
  }

  .sb-chip {
    border-radius: 999px;
    padding: 0.5rem 0.8rem;
    text-transform: capitalize;
  }

  .sb-chip.on {
    border-color: color-mix(in srgb, var(--accent) 54%, var(--border));
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    color: var(--accent);
  }

  .pp-card {
    gap: 1rem;
  }

  .check-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .pp-check {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    min-height: 46px;
    padding: 0.65rem 0;
    border-radius: 0;
    background: transparent;
  }

  .pp-check input,
  .toggle input {
    width: 16px;
    height: 16px;
  }

  .footer {
    border-top: 1px solid var(--border);
    background: color-mix(in srgb, var(--panel) 96%, var(--bg));
  }

  .footer-copy {
    min-width: 0;
  }

  .dirty {
    color: var(--accent);
    font-weight: 700;
  }

  @media (max-width: 960px) {
    .modal-shell {
      grid-template-columns: 1fr;
      max-height: 94vh;
    }

    .sidebar {
      border-right: none;
      border-bottom: 1px solid var(--border);
      padding-bottom: 1rem;
    }

    .section-nav {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  @media (max-width: 720px) {
    .backdrop {
      padding: 0.5rem;
    }

    .modal-shell {
      border-radius: 18px;
    }

    .modal-header,
    .content,
    .footer,
    .sidebar {
      padding-inline: 1rem;
    }

    .section-nav,
    .field-grid,
    .subsection-grid,
    .info-panel,
    .fact-grid,
    .check-grid {
      grid-template-columns: 1fr;
    }

    .button-row,
    .footer,
    .footer-actions,
    .path-row,
    .presets-head,
    .pp-head {
      flex-direction: column;
      align-items: stretch;
    }

    .preset-head {
      grid-template-columns: auto minmax(0, 1fr);
    }

    .del {
      grid-column: 2;
      justify-self: end;
      margin-top: -2.7rem;
    }
  }
</style>
