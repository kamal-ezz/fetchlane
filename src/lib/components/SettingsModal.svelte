<script lang="ts">
  import { settings, saveSettings, presets, savePresets } from "../stores";
  import { api } from "../api";
  import type {
    Preset,
    YtdlpInfo,
    SponsorBlockCategory,
  } from "../types";
  import { SPONSORBLOCK_CATEGORIES } from "../types";

  interface Props {
    onClose: () => void;
  }
  let { onClose }: Props = $props();

  let local = $state({ ...$settings });
  let localPresets = $state<Preset[]>(JSON.parse(JSON.stringify($presets)));
  let info = $state<YtdlpInfo | null>(null);
  let infoErr = $state<string | null>(null);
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

  async function refreshInfo() {
    infoErr = null;
    try {
      info = await api.ytdlpStatus();
    } catch (e) {
      infoErr = String(e);
    }
  }
  refreshInfo();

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
      info = await api.ytdlpCheckUpdate();
    } catch (e) {
      infoErr = String(e);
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
</script>

<div class="backdrop" onclick={closeFromBackdrop} onkeydown={(e) => e.key === 'Escape' && onClose()} role="presentation">
  <div class="modal" role="dialog" aria-modal="true" tabindex="-1">
    <header>
      <h2>Settings</h2>
      <button class="close" onclick={onClose}>✕</button>
    </header>

    <section>
      <h3>yt-dlp</h3>
      {#if info}
        <p class="info">
          <strong>{info.version}</strong> · source: {info.source}
          <br /><code>{info.path}</code>
          {#if info.latestKnown && info.latestKnown !== info.version}
            <br /><span class="warn">Latest available: {info.latestKnown}</span>
          {/if}
        </p>
      {/if}
      {#if infoErr}<p class="err">{infoErr}</p>{/if}
      <button onclick={checkUpdate} disabled={busy}>
        {busy ? "Checking…" : "Check & install update"}
      </button>

      <label>
        Custom binary path (override)
        <div class="path-row">
          <input
            type="text"
            placeholder="(use auto-detected)"
            value={local.customYtdlpPath ?? ""}
            oninput={(e) => (local.customYtdlpPath = (e.currentTarget.value || null))}
          />
          <button onclick={pickYtdlpPath}>Browse…</button>
        </div>
      </label>
      <label class="checkbox">
        <input type="checkbox" bind:checked={local.autoUpdateYtdlp} />
        Auto-update yt-dlp on launch
      </label>
    </section>

    <section>
      <h3>Downloads</h3>
      <label>
        Default output directory
        <div class="path-row">
          <input type="text" bind:value={local.outputDir} />
          <button onclick={pickOutputDir}>Browse…</button>
        </div>
      </label>
      <label>
        Max concurrent downloads
        <input
          type="number"
          min="1"
          max="8"
          bind:value={local.maxConcurrent}
        />
      </label>
      <label>
        Cookies from browser
        <select
          value={local.cookiesFromBrowser ?? ""}
          onchange={(e) => (local.cookiesFromBrowser = e.currentTarget.value || null)}
        >
          <option value="">None</option>
          <option value="firefox">Firefox</option>
          <option value="chrome">Chrome</option>
          <option value="chromium">Chromium</option>
          <option value="brave">Brave</option>
          <option value="edge">Edge</option>
          <option value="opera">Opera</option>
          <option value="vivaldi">Vivaldi</option>
        </select>
      </label>
      <p class="hint">Passes --cookies-from-browser to yt-dlp for age-restricted or bot-protected content.</p>
      <label class="checkbox">
        <input type="checkbox" bind:checked={local.useDownloadArchive} />
        Skip already-downloaded items (download archive)
      </label>
      <p class="hint">Tracks fetched videos in a file and passes --download-archive to yt-dlp on every run.</p>
    </section>

    <section>
      <h3>Network</h3>
      <div class="net-grid">
        <label>
          Rate limit
          <input
            type="text"
            placeholder="e.g. 5M (empty = unlimited)"
            bind:value={local.rateLimit}
          />
        </label>
        <label>
          Retries
          <input type="number" min="0" max="100" bind:value={local.retries} />
        </label>
        <label>
          Concurrent fragments
          <input
            type="number"
            min="1"
            max="16"
            bind:value={local.concurrentFragments}
          />
        </label>
        <label>
          Proxy
          <input
            type="text"
            placeholder="socks5://127.0.0.1:1080 or http://…"
            bind:value={local.proxy}
          />
        </label>
      </div>
      <p class="hint">
        Maps to --limit-rate, --retries/--fragment-retries, -N, --proxy.
      </p>
    </section>

    <section>
      <h3>Presets</h3>
      <div class="presets">
        {#each localPresets as p, i}
          {@const isOpen = expandedPresets.has(p.id)}
          <div class="preset-card" class:open={isOpen}>
            <div class="preset-head">
              <button
                type="button"
                class="caret"
                onclick={() => togglePreset(p.id)}
                aria-expanded={isOpen}
                aria-label={isOpen ? "Collapse" : "Expand"}
              >{isOpen ? "▾" : "▸"}</button>
              <input class="name" placeholder="Name" bind:value={p.name} />
              {#if !isOpen}
                <span class="summary" title={presetSummary(p)}>{presetSummary(p)}</span>
              {/if}
              <button class="del" onclick={() => removePreset(i)} aria-label="Delete preset">✕</button>
            </div>
          {#if isOpen}
            <div class="preset-fields">
              <label>
                Format
                <input
                  placeholder="-f selector"
                  bind:value={p.format}
                />
              </label>
              <label>
                Output template
                <input
                  placeholder="-o template"
                  value={p.outputTemplate ?? ""}
                  oninput={(e) => (p.outputTemplate = e.currentTarget.value || null)}
                />
              </label>
              <label class="full">
                Extra args
                <input
                  placeholder="space-separated yt-dlp flags"
                  value={p.extraArgs.join(" ")}
                  oninput={(e) =>
                    (p.extraArgs = e.currentTarget.value
                      .split(/\s+/)
                      .filter(Boolean))}
                />
              </label>
            </div>
            <div class="preset-sub">
              <label>
                Subtitles
                <select bind:value={p.subtitles.mode}>
                  <option value="none">None</option>
                  <option value="embed">Embed</option>
                  <option value="write">Write file</option>
                  <option value="auto-embed">Auto-generated · Embed</option>
                  <option value="auto-write">Auto-generated · Write file</option>
                </select>
              </label>
              <label>
                Languages
                <input
                  type="text"
                  placeholder="en,en.*"
                  bind:value={p.subtitles.langs}
                  disabled={p.subtitles.mode === "none"}
                />
              </label>
              <label>
                SponsorBlock
                <select bind:value={p.sponsorblock.action}>
                  <option value="none">Off</option>
                  <option value="mark">Mark chapters</option>
                  <option value="remove">Remove segments</option>
                </select>
              </label>
            </div>
            {#if p.sponsorblock.action !== "none"}
              <div class="sb-cats">
                {#each SPONSORBLOCK_CATEGORIES as c}
                  <button
                    type="button"
                    class="sb-chip"
                    class:on={p.sponsorblock.categories.includes(c)}
                    onclick={() => toggleSbCategory(p, c)}
                  >{c}</button>
                {/each}
              </div>
            {/if}
            <div class="pp-row">
              <label class="pp-check">
                <input type="checkbox" bind:checked={p.postprocessing.embedMetadata} />
                Embed metadata
              </label>
              <label class="pp-check">
                <input type="checkbox" bind:checked={p.postprocessing.embedThumbnail} />
                Embed thumbnail
              </label>
              <label class="pp-check">
                <input type="checkbox" bind:checked={p.postprocessing.embedChapters} />
                Embed chapters
              </label>
              <label class="pp-check">
                <input type="checkbox" bind:checked={p.postprocessing.writeThumbnail} />
                Write thumbnail
              </label>
              <label class="pp-check">
                <input type="checkbox" bind:checked={p.postprocessing.writeInfoJson} />
                Write info JSON
              </label>
              <label class="pp-check">
                <input type="checkbox" bind:checked={p.postprocessing.splitChapters} />
                Split by chapters
              </label>
              <label class="pp-recode">
                Recode to
                <select
                  value={p.postprocessing.recodeVideo ?? ""}
                  onchange={(e) =>
                    (p.postprocessing.recodeVideo =
                      e.currentTarget.value || null)}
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
          {/if}
          </div>
        {/each}
      </div>
      <button onclick={addPreset}>+ Add preset</button>
    </section>

    <footer>
      <button class="ghost" onclick={onClose}>Cancel</button>
      <button class="primary" onclick={save}>Save</button>
    </footer>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.5);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 100;
  }
  .modal {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 12px;
    width: min(720px, 95vw);
    max-height: 90vh;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 1.25rem;
  }
  .modal *,
  .modal *::before,
  .modal *::after {
    box-sizing: border-box;
  }
  .modal input,
  .modal select {
    min-width: 0;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 0.75rem;
  }
  h2 {
    margin: 0;
  }
  h3 {
    margin: 1.25rem 0 0.5rem;
    font-size: 0.85rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--muted);
  }
  section + section {
    border-top: 1px solid var(--border);
    padding-top: 0.5rem;
  }
  label {
    display: block;
    margin: 0.5rem 0;
    font-size: 0.9rem;
    color: var(--muted);
  }
  label.checkbox {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  select,
  input[type="text"],
  input[type="number"] {
    width: 100%;
    padding: 0.4rem 0.6rem;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--input-bg);
    color: inherit;
    font: inherit;
    margin-top: 0.25rem;
  }
  .path-row {
    display: flex;
    gap: 0.5rem;
    margin-top: 0.25rem;
  }
  .path-row input {
    margin: 0;
    flex: 1;
  }
  .presets {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin-bottom: 0.5rem;
  }
  .preset-card {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    padding: 0.5rem 0.6rem;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
  }
  .preset-card.open {
    padding-bottom: 0.7rem;
  }
  .preset-head {
    display: grid;
    grid-template-columns: 24px minmax(120px, 200px) 1fr 32px;
    gap: 0.5rem;
    align-items: center;
  }
  .preset-head .name {
    margin: 0;
    padding: 0.3rem 0.5rem;
    font-size: 0.85rem;
    font-weight: 500;
  }
  .caret {
    width: 24px;
    height: 24px;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--muted);
    cursor: pointer;
    border-radius: 4px;
    font-size: 0.85rem;
  }
  .caret:hover { background: var(--hover); color: inherit; }
  .summary {
    color: var(--muted);
    font-size: 0.78rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .preset-fields {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
    padding-top: 0.4rem;
    border-top: 1px dashed var(--border);
  }
  .preset-fields label { margin: 0; font-size: 0.75rem; }
  .preset-fields .full { grid-column: 1 / -1; }
  .preset-fields input {
    margin-top: 0.15rem;
    padding: 0.3rem 0.5rem;
    font-size: 0.85rem;
  }
  .preset-sub {
    display: grid;
    grid-template-columns: 1.2fr 1fr 1.2fr;
    gap: 0.4rem;
  }
  .preset-sub label {
    margin: 0;
    font-size: 0.75rem;
  }
  .preset-sub select,
  .preset-sub input {
    margin-top: 0.15rem;
    padding: 0.3rem 0.5rem;
    font-size: 0.85rem;
  }
  .sb-cats {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }
  .sb-chip {
    padding: 0.25rem 0.55rem;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--input-bg);
    color: var(--muted);
    font-size: 0.75rem;
    cursor: pointer;
  }
  .sb-chip.on {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  .net-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
  }
  .net-grid label {
    margin: 0;
  }
  .pp-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.9rem;
    padding-top: 0.4rem;
    border-top: 1px dashed var(--border);
  }
  .pp-check {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    margin: 0;
    font-size: 0.8rem;
    color: inherit;
  }
  .pp-check input {
    margin: 0;
    width: auto;
  }
  .pp-recode {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    margin: 0;
    font-size: 0.8rem;
  }
  .pp-recode select {
    margin: 0;
    width: auto;
    padding: 0.25rem 0.5rem;
    font-size: 0.8rem;
  }
  .del {
    width: 32px;
    height: 32px;
    background: transparent;
    border: 1px solid var(--border);
    border-radius: 6px;
    cursor: pointer;
    color: var(--muted);
  }
  .del:hover {
    color: var(--danger);
    border-color: var(--danger);
  }
  button {
    padding: 0.45rem 0.9rem;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--input-bg);
    color: inherit;
    cursor: pointer;
  }
  button.close {
    background: transparent;
    border: none;
    font-size: 1.2rem;
    color: var(--muted);
  }
  button.primary {
    background: var(--accent);
    color: white;
    border-color: var(--accent);
  }
  button.ghost {
    background: transparent;
  }
  footer {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-top: 1rem;
    padding-top: 1rem;
    border-top: 1px solid var(--border);
  }
  .info code {
    background: var(--input-bg);
    padding: 0.1rem 0.3rem;
    border-radius: 4px;
    font-size: 0.75rem;
  }
  .warn {
    color: var(--warn);
  }
  .err {
    color: var(--danger);
  }
  .hint {
    font-size: 0.8rem;
    color: var(--muted);
    margin: 0.25rem 0 0;
  }
</style>
