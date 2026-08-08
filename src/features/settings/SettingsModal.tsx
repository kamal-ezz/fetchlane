import { useRef, useState } from "react";
import { presets } from "@/stores/presets";
import { savePreferences, settings } from "@/stores/settings";
import { useStore } from "@/stores/store";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { settingsSchema } from "@/lib/validation";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Preset } from "@/lib/types";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Trash2, X } from "lucide-react";
import PresetsSection from "@/features/settings/PresetsSection";
import SettingsField from "@/features/settings/SettingsField";
import SponsorBlockSettings from "@/features/settings/SponsorBlockSettings";
interface Props {
  onClose: () => void;
}

type SettingsSection = "general" | "network" | "advanced" | "presets";

type NumericSetting = "maxConcurrent" | "retries" | "concurrentFragments";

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

function FooterStatus({
  error,
  valid,
  dirty,
}: {
  error: string | null;
  valid: boolean;
  dirty: boolean;
}) {
  if (!valid) {
    return (
      <span className="mr-auto border-t border-edge-danger py-3 text-danger">
        {error ?? "Check the highlighted fields."}
      </span>
    );
  }
  if (dirty) {
    return (
      <span className="mr-auto font-bold text-accent">Unsaved changes</span>
    );
  }
  return null;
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
  const [outputDirError, setOutputDirError] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [browserDataStatus, setBrowserDataStatus] = useState<string | null>(
    null,
  );
  const [clearingBrowserData, setClearingBrowserData] = useState(false);
  const [numericDrafts, setNumericDrafts] = useState<
    Partial<Record<NumericSetting, string>>
  >({});
  const dialogRef = useRef<HTMLDivElement>(null);

  function numericValue(key: NumericSetting): string {
    return numericDrafts[key] ?? String(local[key]);
  }

  function updateNumericSetting(key: NumericSetting, value: string) {
    setNumericDrafts((prev) => ({ ...prev, [key]: value }));
    const parsed = Number(value);
    if (value.trim() === "" || !Number.isFinite(parsed)) return;
    setLocal((prev) => ({ ...prev, [key]: parsed }));
  }

  function commitNumericSetting(key: NumericSetting) {
    setNumericDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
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

  async function clearBrowserData() {
    setClearingBrowserData(true);
    setBrowserDataStatus(null);
    try {
      await api.clearBuiltinBrowserData();
      setBrowserDataStatus("Browser data cleared.");
    } catch (error) {
      setBrowserDataStatus(errorMessage(error));
    } finally {
      setClearingBrowserData(false);
    }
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

    try {
      await savePreferences({ ...local, outputDir }, localPresets);
      onClose();
    } catch (error) {
      setSettingsError(errorMessage(error));
    }
  }

  function cancel() {
    if (!hasChanges) {
      onClose();
      return;
    }
    setLocal({ ...$settings });
    setLocalPresets(JSON.parse(JSON.stringify($presets)));
    setNumericDrafts({});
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
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        ref={dialogRef}
        showCloseButton={false}
        aria-labelledby="settings-title"
        className="grid h-[min(92vh,980px)] w-[min(1120px,100%)] max-w-none grid-cols-[270px_minmax(0,1fr)] overflow-hidden rounded-2xl border border-border bg-panel shadow-[0_20px_70px_rgb(0_0_0/0.3),0_4px_18px_rgb(0_0_0/0.14)] max-wide:h-[94vh] max-wide:grid-cols-1 max-wide:grid-rows-[auto_minmax(0,1fr)] max-panel:rounded-[18px]"
      >
        <Tabs
          className="contents"
          orientation="vertical"
          value={activeSection}
          onValueChange={(value) => setActiveSection(value as SettingsSection)}
        >
          <aside className="flex flex-col gap-[1.15rem] border-r border-border bg-[color-mix(in_srgb,var(--panel)_94%,var(--bg))] p-5 max-wide:border-r-0 max-wide:border-b max-wide:pb-4 max-panel:px-4">
            <div className="grid gap-[0.45rem]">
              <h2 id="settings-title" className="text-display font-bold">
                Settings
              </h2>
            </div>

            <TabsList
              className="grid gap-[0.2rem] max-wide:grid-cols-4 max-panel:grid-cols-1"
              aria-label="Settings sections"
            >
              {SECTION_META.map((section) => (
                <TabsTrigger
                  key={section.id}
                  value={section.id}
                  className="w-full cursor-pointer rounded-lg px-3 py-[0.72rem] text-left font-bold text-inherit transition-colors duration-120 motion-reduce:transition-none hover:bg-accent/12 data-[selected]:bg-accent/12 data-[selected]:text-accent"
                >
                  {section.title}
                </TabsTrigger>
              ))}
            </TabsList>
          </aside>

          <div className="flex min-h-0 flex-col bg-panel">
            <header className="flex items-center justify-between gap-4 py-[1.05rem] pr-1 pl-[1.3rem] max-panel:pl-4">
              <div>
                <h3 className="text-title font-bold">
                  {
                    SECTION_META.find((section) => section.id === activeSection)
                      ?.title
                  }
                </h3>
              </div>
              <DialogClose
                className="inline-grid size-10 place-items-center rounded-md text-text hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus-ring"
                type="button"
                aria-label="Close settings"
              >
                <X size={16} strokeWidth={1.8} aria-hidden="true" />
              </DialogClose>
            </header>

            <div className="flex min-h-0 flex-1 flex-col gap-[1.2rem] overflow-auto px-[1.3rem] py-[1.1rem] max-panel:px-4">
              <TabsContent value="general">
                <section className="grid gap-4">
                  <div className="grid grid-cols-2 gap-[0.9rem] max-panel:grid-cols-1">
                    <SettingsField className="col-span-full">
                      <span className="font-semibold">
                        Default output directory
                      </span>
                      <div className="flex items-center gap-3 max-panel:flex-col max-panel:items-stretch">
                        <Input
                          type="text"
                          value={local.outputDir}
                          aria-invalid={Boolean(
                            outputDirError || settingsErrors.outputDir,
                          )}
                          aria-describedby={
                            outputDirError || settingsErrors.outputDir
                              ? "output-dir-error"
                              : undefined
                          }
                          onChange={(e) => {
                            setOutputDirError(null);
                            setLocal((prev) => ({
                              ...prev,
                              outputDir: e.currentTarget.value,
                            }));
                          }}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          className="h-[42px] shrink-0"
                          onClick={pickOutputDir}
                        >
                          Browse…
                        </Button>
                      </div>
                      {(outputDirError || settingsErrors.outputDir) && (
                        <small
                          id="output-dir-error"
                          className="m-0 leading-[1.45] text-danger"
                        >
                          {outputDirError || settingsErrors.outputDir}
                        </small>
                      )}
                    </SettingsField>

                    <SettingsField>
                      <span className="font-semibold">
                        Max concurrent downloads
                      </span>
                      <Input
                        type="number"
                        min={1}
                        max={16}
                        value={numericValue("maxConcurrent")}
                        aria-invalid={Boolean(settingsErrors.maxConcurrent)}
                        onChange={(e) =>
                          updateNumericSetting(
                            "maxConcurrent",
                            e.currentTarget.value,
                          )
                        }
                        onBlur={() => commitNumericSetting("maxConcurrent")}
                      />
                    </SettingsField>

                    <SettingsField>
                      <span className="font-semibold">
                        Download history retention
                      </span>
                      <Select
                        value={String(local.historyRetentionDays)}
                        onValueChange={(value) =>
                          setLocal((prev) => ({
                            ...prev,
                            historyRetentionDays: Number(value) as
                              | 0
                              | 7
                              | 30
                              | 90
                              | 180
                              | 365,
                          }))
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="0">
                            Keep until manually cleared
                          </SelectItem>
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
                    <Label className="grid min-h-[4.5rem] cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-4 py-3 transition-colors duration-120 hover:bg-hover/35 focus-visible:ring-2 focus-visible:ring-focus-ring">
                      <div className="grid gap-1">
                        <span className="font-semibold">
                          Download notifications
                        </span>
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
                    </Label>
                  </div>
                  <SponsorBlockSettings
                    value={local.sponsorblock}
                    onChange={(sponsorblock) =>
                      setLocal((current) => ({ ...current, sponsorblock }))
                    }
                  />
                </section>
              </TabsContent>

              <TabsContent value="network">
                <section className="grid gap-4">
                  <div className="grid grid-cols-2 gap-[0.9rem] max-panel:grid-cols-1">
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
                        value={numericValue("retries")}
                        aria-invalid={Boolean(settingsErrors.retries)}
                        onChange={(e) =>
                          updateNumericSetting("retries", e.currentTarget.value)
                        }
                        onBlur={() => commitNumericSetting("retries")}
                      />
                    </SettingsField>

                    <SettingsField>
                      <span className="font-semibold">
                        Concurrent fragments
                      </span>
                      <Input
                        type="number"
                        min={1}
                        max={16}
                        value={numericValue("concurrentFragments")}
                        aria-invalid={Boolean(
                          settingsErrors.concurrentFragments,
                        )}
                        onChange={(e) =>
                          updateNumericSetting(
                            "concurrentFragments",
                            e.currentTarget.value,
                          )
                        }
                        onBlur={() =>
                          commitNumericSetting("concurrentFragments")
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
                          settingsErrors.proxy
                            ? "settings-proxy-error"
                            : undefined
                        }
                        onChange={(e) =>
                          setLocal((prev) => ({
                            ...prev,
                            proxy: e.currentTarget.value,
                          }))
                        }
                      />
                      {settingsErrors.proxy && (
                        <small
                          id="settings-proxy-error"
                          className="m-0 leading-[1.45] text-danger"
                        >
                          {settingsErrors.proxy}
                        </small>
                      )}
                    </SettingsField>
                  </div>
                </section>
              </TabsContent>

              <TabsContent value="advanced">
                <section className="grid gap-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h4 className="text-lead font-bold">Built-in browser</h4>
                      <p className="m-0 leading-[1.45] text-muted">
                        Sign in or complete site checks in Fetchlane’s browser.
                        Its session is reused automatically for probes and
                        downloads.
                      </p>
                    </div>
                  </div>

                  <SettingsField>
                    <span className="font-semibold">Browser data</span>
                    <p className="m-0 max-w-2xl leading-[1.45] text-muted">
                      Clear saved logins, cookies, cache, and site storage from
                      the built-in browser.
                    </p>
                    <div className="flex items-center gap-3">
                      <AlertDialog>
                        <AlertDialogTrigger
                          render={
                            <Button
                              type="button"
                              variant="outline"
                              disabled={clearingBrowserData}
                            />
                          }
                        >
                          <Trash2 aria-hidden="true" className="size-4" />
                          {clearingBrowserData ? "Clearing…" : "Clear data"}
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>
                              Clear built-in browser data?
                            </AlertDialogTitle>
                            <AlertDialogDescription className="text-muted">
                              Fetchlane will close its browser and remove saved
                              logins, cookies, cache, and site storage. You’ll
                              need to sign in again on protected sites.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogClose
                              render={
                                <Button type="button" variant="outline" />
                              }
                            >
                              Cancel
                            </AlertDialogClose>
                            <AlertDialogClose
                              render={
                                <Button type="button" variant="destructive" />
                              }
                              onClick={() => void clearBrowserData()}
                            >
                              Clear browser data
                            </AlertDialogClose>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                      {browserDataStatus && (
                        <span className="text-compact text-muted" role="status">
                          {browserDataStatus}
                        </span>
                      )}
                    </div>
                  </SettingsField>
                </section>
              </TabsContent>

              <TabsContent value="presets">
                <PresetsSection
                  presets={localPresets}
                  onChange={setLocalPresets}
                />
              </TabsContent>
            </div>

            <footer className="flex items-center justify-end gap-4 bg-[color-mix(in_srgb,var(--panel)_96%,var(--bg))] px-[1.3rem] py-[1.05rem] max-panel:flex-col max-panel:items-stretch max-panel:px-4">
              <FooterStatus
                error={settingsError}
                valid={settingsValid}
                dirty={hasChanges}
              />
              <div className="flex items-center gap-3 max-panel:flex-col max-panel:items-stretch">
                <Button
                  type="button"
                  variant="outline"
                  size="cta"
                  onClick={cancel}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="cta"
                  onClick={save}
                  disabled={!hasChanges || !settingsValid}
                >
                  Save changes
                </Button>
              </div>
            </footer>
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
