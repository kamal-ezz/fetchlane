import { useRef, useState, type ComponentProps } from "react";
import {
  useStore,
  settings,
  saveSettings,
  presets,
  savePresets,
} from "@/lib/stores";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { settingsSchema } from "@/lib/validation";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import Button from "@/components/ui/Button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { Preset, SponsorBlockCategory } from "@/lib/types";
import { SPONSORBLOCK_CATEGORIES } from "@/lib/types";
import { cn } from "@/lib/cn";
interface Props {
  onClose: () => void;
}

type SettingsSection = "general" | "network" | "advanced" | "presets";

function SettingsField({ className, ...props }: ComponentProps<"label">) {
  return <label className={cn("grid gap-[0.35rem]", className)} {...props} />;
}

const SECTION_META: {
  id: SettingsSection;
  title: string;
}[] = [
  {
    id: "general",
    title: "General",
  },
  {
    id: "network",
    title: "Network",
  },
  {
    id: "advanced",
    title: "Advanced",
  },
  {
    id: "presets",
    title: "Presets",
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

  const [activeSection, setActiveSection] =
    useState<SettingsSection>("general");
  const [local, setLocal] = useState(() => ({ ...$settings }));
  const [localPresets, setLocalPresets] = useState<Preset[]>(() =>
    JSON.parse(JSON.stringify($presets)),
  );
  const [expandedPresets, setExpandedPresets] = useState<Set<string>>(
    () => new Set(),
  );
  const [renamingPresetId, setRenamingPresetId] = useState<string | null>(
    null,
  );
  const [outputDirError, setOutputDirError] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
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
      setOutputDirError(null);
      setLocal((prev) => ({ ...prev, outputDir: result.filePaths[0] }));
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
    setOutputDirError(null);
    setSettingsError(null);
    const outputDir = local.outputDir.trim();
    const validation = settingsSchema.safeParse({ ...local, outputDir });
    if (!validation.success) {
      setSettingsError(
        validation.error.issues[0]?.message ?? "Fix the highlighted settings.",
      );
      return;
    }
    try {
      const storage = await api.storageCheck(outputDir);
      if (storage.status === "error") {
        setOutputDirError(storage.message);
        return;
      }
    } catch (error) {
      setOutputDirError(errorMessage(error));
      return;
    }

    await saveSettings({ ...local, outputDir });
    await savePresets(localPresets);
    onClose();
  }

  function cancel() {
    if (!hasChanges) {
      onClose();
      return;
    }
    setLocal({ ...$settings });
    setLocalPresets(JSON.parse(JSON.stringify($presets)));
    setExpandedPresets(new Set());
  }

  const settingsDirty = JSON.stringify(local) !== JSON.stringify($settings);
  const presetsDirty =
    JSON.stringify(localPresets) !== JSON.stringify($presets);
  const hasChanges = settingsDirty || presetsDirty;
  const settingsValidation = settingsSchema.safeParse(local);
  const settingsValid = settingsValidation.success;
  const settingsErrors: Partial<Record<keyof typeof local, string>> = {};
  if (!settingsValidation.success) {
    for (const issue of settingsValidation.error.issues) {
      const field = issue.path[0] as keyof typeof local;
      if (!settingsErrors[field]) settingsErrors[field] = issue.message;
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
      ref={dialogRef}
      showCloseButton={false}
      aria-labelledby="settings-title"
      className="grid h-[min(92vh,980px)] w-[min(1120px,100%)] max-w-none grid-cols-[270px_minmax(0,1fr)] overflow-hidden rounded-2xl border border-border bg-panel shadow-[0_20px_70px_rgb(0_0_0/0.3),0_4px_18px_rgb(0_0_0/0.14)] max-[960px]:h-[94vh] max-[960px]:grid-cols-1 max-[960px]:grid-rows-[auto_minmax(0,1fr)] max-[720px]:rounded-[18px]"
    >
      <aside className="flex flex-col gap-[1.15rem] border-r border-border bg-[color-mix(in_srgb,var(--panel)_94%,var(--bg))] p-5 max-[960px]:border-r-0 max-[960px]:border-b max-[960px]:pb-4 max-[720px]:px-4">
        <div className="grid gap-[0.45rem]">
          <h2 id="settings-title" className="text-[1.5em] font-bold">
            Settings
          </h2>
        </div>

        <nav className="grid gap-[0.2rem] max-[960px]:grid-cols-4 max-[720px]:grid-cols-1" aria-label="Settings sections">
          {SECTION_META.map((section) => (
            <button
              key={section.id}
              type="button"
              className={cn(
                "w-full cursor-pointer rounded-lg px-3 py-[0.72rem] text-left font-bold text-inherit transition-colors duration-120 motion-reduce:transition-none hover:bg-accent/12 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--accent)_60%,white_40%)]",
                activeSection === section.id && "bg-accent/12 text-accent",
              )}
              aria-current={activeSection === section.id ? "page" : undefined}
              onClick={() => setActiveSection(section.id)}
            >
              <span>{section.title}</span>
            </button>
          ))}
        </nav>
      </aside>

      <div className="flex min-h-0 flex-col bg-panel">
        <header className="flex items-center justify-between gap-4 py-[1.05rem] pr-1 pl-[1.3rem] max-[720px]:pl-4">
          <div>
            <h3 className="text-[1.17em] font-bold">
              {
                SECTION_META.find((section) => section.id === activeSection)
                  ?.title
              }
            </h3>
          </div>
          <DialogClose
            className="inline-grid size-10 place-items-center rounded-md !border-0 !bg-transparent !p-0 !text-text hover:!bg-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--accent)_60%,white_40%)]"
            type="button"
            aria-label="Close settings"
          >
            ✕
          </DialogClose>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-[1.2rem] overflow-auto px-[1.3rem] py-[1.1rem] max-[720px]:px-4">
          {activeSection === "general" && (
            <>
              <section className="grid gap-4">
                <div className="grid grid-cols-2 gap-[0.9rem] max-[720px]:grid-cols-1">
                  <SettingsField className="col-span-full">
                    <span className="font-semibold">Default output directory</span>
                    <div className="flex items-center gap-3 max-[720px]:flex-col max-[720px]:items-stretch">
                      <Input
                        type="text"
                        value={local.outputDir}
                        aria-invalid={Boolean(outputDirError || settingsErrors.outputDir)}
                        aria-describedby={
                          outputDirError || settingsErrors.outputDir
                            ? "output-dir-error"
                            : undefined
                        }
                        onChange={(e) =>
                          {
                            setOutputDirError(null);
                            setLocal((prev) => ({
                              ...prev,
                              outputDir: e.currentTarget.value,
                            }));
                          }
                        }
                      />
                      <Button
                        type="button"
                        variant="outline"
                        className="!h-[42px] shrink-0 border-border !bg-transparent !text-text hover:!bg-hover"
                        onClick={pickOutputDir}
                      >
                        Browse…
                      </Button>
                    </div>
                    {(outputDirError || settingsErrors.outputDir) && (
                      <small id="output-dir-error" className="m-0 leading-[1.45] text-danger">
                        {outputDirError || settingsErrors.outputDir}
                      </small>
                    )}
                  </SettingsField>

                  <SettingsField>
                    <span className="font-semibold">Max concurrent downloads</span>
                    <Input
                      type="number"
                      min={1}
                      max={16}
                      value={local.maxConcurrent}
                      aria-invalid={Boolean(settingsErrors.maxConcurrent)}
                      onChange={(e) =>
                        updateNumericSetting(
                          "maxConcurrent",
                          e.currentTarget.valueAsNumber,
                        )
                      }
                    />
                  </SettingsField>

                  <SettingsField>
                    <span className="font-semibold">Download history retention</span>
                    <Select
                      value={String(local.historyRetentionDays)}
                      onValueChange={(value) =>
                        setLocal((prev) => ({
                          ...prev,
                          historyRetentionDays: Number(value) as 0 | 7 | 30 | 90 | 180 | 365,
                        }))
                      }
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="0">Keep until manually cleared</SelectItem>
                        <SelectItem value="7">Keep for 7 days</SelectItem>
                        <SelectItem value="30">Keep for 30 days</SelectItem>
                        <SelectItem value="90">Keep for 90 days</SelectItem>
                        <SelectItem value="180">Keep for 6 months</SelectItem>
                        <SelectItem value="365">Keep for 1 year</SelectItem>
                      </SelectContent>
                    </Select>
                  </SettingsField>
                </div>

                <div className="grid gap-1 pt-2">
                  <label className="grid min-h-[4.5rem] cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-4 py-3 transition-colors duration-120 hover:bg-hover/35 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--accent)_60%,white_40%)]">
                    <div className="grid gap-1">
                      <span className="font-semibold">Download notifications</span>
                    </div>
                    <Checkbox
                      checked={local.desktopNotifications}
                      onCheckedChange={(checked) =>
                        setLocal((prev) => ({
                          ...prev,
                          desktopNotifications: checked,
                        }))
                      }
                    />
                  </label>

                </div>
              </section>
            </>
          )}

          {activeSection === "network" && (
            <section className="grid gap-4">
              <div className="grid grid-cols-2 gap-[0.9rem] max-[720px]:grid-cols-1">
                <SettingsField>
                  <span className="font-semibold">Rate limit</span>
                  <Input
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
                </SettingsField>

                <SettingsField>
                  <span className="font-semibold">Retries</span>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={local.retries}
                    aria-invalid={Boolean(settingsErrors.retries)}
                    onChange={(e) =>
                      updateNumericSetting(
                        "retries",
                        e.currentTarget.valueAsNumber,
                      )
                    }
                  />
                </SettingsField>

                <SettingsField>
                  <span className="font-semibold">Concurrent fragments</span>
                  <Input
                    type="number"
                    min={1}
                    max={16}
                    value={local.concurrentFragments}
                    aria-invalid={Boolean(settingsErrors.concurrentFragments)}
                    onChange={(e) =>
                      updateNumericSetting(
                        "concurrentFragments",
                        e.currentTarget.valueAsNumber,
                      )
                    }
                  />
                </SettingsField>

                <SettingsField>
                  <span className="font-semibold">Proxy</span>
                  <Input
                    type="text"
                    placeholder="socks5://127.0.0.1:1080"
                    value={local.proxy}
                    aria-invalid={Boolean(settingsErrors.proxy)}
                    aria-describedby={
                      settingsErrors.proxy ? "settings-proxy-error" : undefined
                    }
                    onChange={(e) =>
                      setLocal((prev) => ({
                        ...prev,
                        proxy: e.currentTarget.value,
                      }))
                    }
                  />
                  {settingsErrors.proxy && (
                    <small id="settings-proxy-error" className="m-0 leading-[1.45] text-danger">
                      {settingsErrors.proxy}
                    </small>
                  )}
                </SettingsField>
              </div>

            </section>
          )}

          {activeSection === "advanced" && (
            <section className="grid gap-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h4 className="text-[1em] font-bold">Browser cookies</h4>
                  <p className="m-0 leading-[1.45] text-muted">
                    Use an existing signed-in browser session only when a site
                    requires it.
                  </p>
                </div>
              </div>

              <SettingsField className="max-w-[360px]">
                <span className="font-semibold">Cookies from browser</span>
                <Select
                  value={local.cookiesFromBrowser ?? ""}
                  onValueChange={(value) =>
                    setLocal((prev) => ({
                      ...prev,
                      cookiesFromBrowser: value || null,
                    }))
                  }
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">None</SelectItem>
                    {COOKIE_BROWSERS.map((browser) => (
                      <SelectItem key={browser} value={browser}>
                        {browser[0].toUpperCase() + browser.slice(1)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </SettingsField>
            </section>
          )}

          {activeSection === "presets" && (
            <section className="grid gap-4">
              <div className="flex items-start justify-end gap-4 max-[720px]:flex-col max-[720px]:items-stretch">
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-lg border border-edge-accent bg-transparent px-[0.95rem] py-[0.72rem] text-accent transition-[background-color,border-color] duration-120 ease-out enabled:hover:bg-accent/12 disabled:cursor-not-allowed disabled:opacity-55 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--accent)_60%,white_40%)] motion-reduce:transition-none"
                  onClick={addPreset}
                >
                  Add preset
                </Button>
              </div>

              <div className="grid">
                {localPresets.map((p, i) => {
                  const isOpen = expandedPresets.has(p.id);
                  return (
                    <article
                      key={p.id}
                      className={cn(
                        "overflow-hidden border-t border-border",
                        isOpen &&
                          "border-[color-mix(in_srgb,var(--accent)_36%,var(--border))]",
                      )}
                    >
                      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-[0.85rem] py-[0.65rem] max-[720px]:grid-cols-[auto_minmax(0,1fr)]">
                        <Button
                          type="button"
                          variant="ghost"
                          className="inline-grid size-10 flex-none place-items-center !p-0 !text-muted hover:!text-text"
                          onClick={() => togglePreset(p.id)}
                          aria-expanded={isOpen}
                          aria-label={`${isOpen ? "Collapse" : "Expand"} preset: ${p.name}`}
                          aria-controls={`preset-${p.id}-body`}
                        >
                          {isOpen ? "▾" : "▸"}
                        </Button>
                        <div className="grid min-w-0 gap-[0.15rem]">
                          {renamingPresetId === p.id ? (
                            <Input
                              autoFocus
                              className="!border-transparent !bg-transparent !px-0 text-base font-bold"
                              placeholder="Preset name"
                              value={p.name}
                              onBlur={() => setRenamingPresetId(null)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.currentTarget.blur();
                                }
                                if (event.key === "Escape") {
                                  setRenamingPresetId(null);
                                }
                              }}
                              onChange={(e) => {
                                const value = e.currentTarget.value;
                                updatePreset(i, (prev) => ({
                                  ...prev,
                                  name: value,
                                }));
                              }}
                            />
                          ) : (
                            <span className="truncate text-base font-bold">
                              {p.name || "Untitled preset"}
                            </span>
                          )}
                          <span className="truncate text-[0.86rem] text-muted" title={presetSummary(p)}>
                            {presetSummary(p)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            className="h-9 px-2 text-xs !text-muted hover:!text-text"
                            onClick={() => setRenamingPresetId(p.id)}
                          >
                            Rename
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            className="inline-grid size-10 flex-none place-items-center !p-0 !text-muted hover:!text-danger"
                            onClick={() => removePreset(i)}
                            aria-label={`Delete preset: ${p.name}`}
                          >
                            ✕
                          </Button>
                        </div>
                      </div>

                      {isOpen && (
                        <div
                          className="grid gap-4 pb-4"
                          id={`preset-${p.id}-body`}
                        >
                          <div className="grid grid-cols-2 gap-[0.9rem] max-[720px]:grid-cols-1">
                            <SettingsField>
                              <span className="font-semibold">Format selector</span>
                              <Input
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
                            </SettingsField>

                            <SettingsField>
                              <span className="font-semibold">Output template</span>
                              <Input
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
                            </SettingsField>

                            <SettingsField className="col-span-full">
                              <span className="font-semibold">Extra arguments</span>
                              <Input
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
                            </SettingsField>
                          </div>

                          <div className="grid grid-cols-2 gap-[0.9rem] max-[720px]:grid-cols-1">
                            <div className="grid gap-[0.85rem] border-t border-border pt-4">
                              <h5 className="text-[0.83em] font-bold">Subtitles</h5>
                              <SettingsField>
                                <span className="font-semibold">Mode</span>
                                <Select
                                  value={p.subtitles.mode}
                                  onValueChange={(value) => {
                                    updatePreset(i, (prev) => ({
                                      ...prev,
                                      subtitles: {
                                        ...prev.subtitles,
                                        mode: (value ?? "none") as Preset["subtitles"]["mode"],
                                      },
                                    }));
                                  }}
                                >
                                  <SelectTrigger><SelectValue /></SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="none">None</SelectItem>
                                    <SelectItem value="embed">Embed</SelectItem>
                                    <SelectItem value="write">Write file</SelectItem>
                                    <SelectItem value="auto-embed">Auto-generated + embed</SelectItem>
                                    <SelectItem value="auto-write">Auto-generated + write</SelectItem>
                                  </SelectContent>
                                </Select>
                              </SettingsField>
                              <SettingsField>
                                <span className="font-semibold">Languages</span>
                                <Input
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
                              </SettingsField>
                            </div>

                            <div className="grid gap-[0.85rem] border-t border-border pt-4">
                              <h5 className="text-[0.83em] font-bold">SponsorBlock</h5>
                              <SettingsField>
                                <span className="font-semibold">Action</span>
                                <Select
                                  value={p.sponsorblock.action}
                                  onValueChange={(value) => {
                                    updatePreset(i, (prev) => ({
                                      ...prev,
                                      sponsorblock: {
                                        ...prev.sponsorblock,
                                        action: (value ?? "none") as Preset["sponsorblock"]["action"],
                                      },
                                    }));
                                  }}
                                >
                                  <SelectTrigger><SelectValue /></SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="none">Off</SelectItem>
                                    <SelectItem value="mark">Mark chapters</SelectItem>
                                    <SelectItem value="remove">Remove segments</SelectItem>
                                  </SelectContent>
                                </Select>
                              </SettingsField>

                              {p.sponsorblock.action !== "none" && (
                                <div className="flex flex-wrap gap-[0.6rem]">
                                  {SPONSORBLOCK_CATEGORIES.map((c) => (
                                    <Button
                                      key={c}
                                      type="button"
                                      variant="outline"
                                      className={cn(
                                        "rounded-full px-[0.8rem] py-2 capitalize",
                                        p.sponsorblock.categories.includes(c) &&
                                          "!border-edge-accent-strong !bg-accent/14 !text-accent",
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

                          <div className="grid gap-4 border-t border-border pt-4">
                            <div className="flex items-start justify-between gap-4 max-[720px]:flex-col max-[720px]:items-stretch">
                              <div>
                                <h5 className="text-[0.83em] font-bold">Post-processing</h5>
                              </div>
                              <SettingsField className="max-w-[220px]">
                                <span className="font-semibold">Recode video</span>
                                <Select
                                  value={p.postprocessing.recodeVideo ?? ""}
                                  onValueChange={(value) => {
                                    updatePreset(i, (prev) => ({
                                      ...prev,
                                      postprocessing: {
                                        ...prev.postprocessing,
                                        recodeVideo: value || null,
                                      },
                                    }));
                                  }}
                                >
                                  <SelectTrigger><SelectValue /></SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="">Don't recode</SelectItem>
                                    <SelectItem value="mp4">mp4</SelectItem>
                                    <SelectItem value="mkv">mkv</SelectItem>
                                    <SelectItem value="webm">webm</SelectItem>
                                    <SelectItem value="mov">mov</SelectItem>
                                    <SelectItem value="avi">avi</SelectItem>
                                  </SelectContent>
                                </Select>
                              </SettingsField>
                            </div>

                            <div className="grid grid-cols-3 gap-[0.6rem] max-[720px]:grid-cols-1">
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
                                <label key={key} className="flex min-h-[46px] items-center gap-[0.55rem] py-[0.65rem]">
                                  <Checkbox
                                    checked={p.postprocessing[key]}
                                    onCheckedChange={(checked) => {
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

        <footer className="flex items-center justify-end gap-4 bg-[color-mix(in_srgb,var(--panel)_96%,var(--bg))] px-[1.3rem] py-[1.05rem] max-[720px]:flex-col max-[720px]:items-stretch max-[720px]:px-4">
          {settingsError && !settingsValid ? (
            <span className="mr-auto border-t border-edge-danger py-3 text-danger">{settingsError}</span>
          ) : !settingsValid ? (
            <span className="mr-auto border-t border-edge-danger py-3 text-danger">
              Check the highlighted fields.
            </span>
          ) : hasChanges ? (
            <span className="mr-auto font-bold text-accent">Unsaved changes</span>
          ) : null}
          <div className="flex items-center gap-3 max-[720px]:flex-col max-[720px]:items-stretch">
            <Button
              type="button"
              variant="outline"
              className="rounded-lg border border-border bg-transparent px-[0.95rem] py-[0.72rem] text-text transition-[background-color,border-color] duration-120 ease-out enabled:hover:bg-hover disabled:cursor-not-allowed disabled:opacity-55 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--accent)_60%,white_40%)] motion-reduce:transition-none"
              onClick={cancel}
            >
              Cancel
            </Button>
            <Button
              type="button"
              className="rounded-lg border border-edge-accent-strong bg-accent px-[0.95rem] py-[0.72rem] text-accent-contrast transition-[background-color,border-color] duration-120 ease-out enabled:hover:bg-accent-hover disabled:cursor-not-allowed disabled:border-border disabled:bg-hover disabled:text-muted disabled:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--accent)_60%,white_40%)] motion-reduce:transition-none"
              onClick={save}
              disabled={!hasChanges || !settingsValid}
            >
              Save changes
            </Button>
          </div>
        </footer>
      </div>
      </DialogContent>
    </Dialog>
  );
}
