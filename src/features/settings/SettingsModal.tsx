import { useEffect, useRef, useState, type RefObject } from "react";
import { settings } from "@/stores/settings";
import { useStore } from "zustand";
import { useSettingsAutosave } from "@/features/settings/use-settings-autosave";
import type { SaveStatusValue } from "@/features/settings/settings-save";
import { api } from "@/lib/api";
import { settingsSchema } from "@/lib/validation";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import {
  MAX_CONCURRENT_FRAGMENTS,
  MAX_CONCURRENT_LIMIT,
  MAX_NETWORK_RETRIES,
  type HistoryRetentionDays,
  type Settings,
} from "@/lib/types";
import { COOKIE_BROWSERS } from "@shared/preferences.types";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Check, X } from "lucide-react";
import SettingsField from "@/features/settings/SettingsField";
import SponsorBlockSettings from "@/features/settings/SponsorBlockSettings";
import DependenciesSection from "@/features/settings/DependenciesSection";
interface Props {
  onClose: () => void;
  prepareToQuit?: RefObject<(() => Promise<boolean>) | null>;
}

const sectionTitles = {
  general: "General",
  network: "Network",
  youtube: "YouTube",
  dependencies: "Dependencies",
};

type SettingsSection = keyof typeof sectionTitles;

const RETENTION_OPTIONS = [
  { value: "0", label: "Keep until cleared" },
  { value: "7", label: "Keep for 7 days" },
  { value: "30", label: "Keep for 30 days" },
  { value: "90", label: "Keep for 90 days" },
  { value: "180", label: "Keep for 6 months" },
  { value: "365", label: "Keep for 1 year" },
];

const BROWSER_NAMES: Record<(typeof COOKIE_BROWSERS)[number], string> = {
  firefox: "Firefox",
  chrome: "Chrome",
  chromium: "Chromium",
  brave: "Brave",
  edge: "Edge",
  opera: "Opera",
  vivaldi: "Vivaldi",
  safari: "Safari",
};
const isMac = navigator.userAgent.includes("Mac");
const SIGN_IN_OPTIONS = [
  { value: "none", label: "Off" },
  ...COOKIE_BROWSERS.filter((browser) => browser !== "safari" || isMac).map(
    (browser) => ({ value: browser, label: BROWSER_NAMES[browser] }),
  ),
];

const FIELD_LABELS: Partial<Record<keyof Settings, string>> = {
  outputDir: "The download folder",
  maxConcurrent: "Max concurrent downloads",
  rateLimit: "The rate limit",
  retries: "Retries",
  concurrentFragments: "Concurrent fragments",
  proxy: "The proxy",
};

function sectionFor(field: keyof Settings): SettingsSection {
  if (["rateLimit", "retries", "concurrentFragments", "proxy"].includes(field))
    return "network";
  if (field === "sponsorblock") return "youtube";
  return "general";
}

// The first problem reported for each field.
function firstErrors(
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>,
): Partial<Record<keyof Settings, string>> {
  const errors: Partial<Record<keyof Settings, string>> = {};
  for (const issue of issues)
    errors[issue.path[0] as keyof Settings] ||= issue.message;
  return errors;
}

// The field holding a change that cannot be saved, if any.
function unsavedSettingsField(
  validation: ReturnType<typeof settingsSchema.safeParse>,
  outputDirError: string | null,
): keyof Settings | null {
  if (!validation.success)
    return (
      (validation.error.issues[0]?.path[0] as keyof Settings) ?? "outputDir"
    );
  return outputDirError ? "outputDir" : null;
}

type NumericSetting = "maxConcurrent" | "retries" | "concurrentFragments";

export default function SettingsModal({ onClose, prepareToQuit }: Props) {
  const $settings = useStore(settings);
  // The main process quits on close while developing (see main.ts).
  const trayOffInDev = import.meta.env.DEV;

  const [activeSection, setActiveSection] =
    useState<SettingsSection>("general");
  const [local, setLocal] = useState(() => ({ ...$settings }));
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [outputDirError, setOutputDirError] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [numericDrafts, setNumericDrafts] = useState<
    Partial<Record<NumericSetting, string>>
  >({});

  const settingsValidation = settingsSchema.safeParse(local);
  const settingsValid = settingsValidation.success;
  const autosave = useSettingsAutosave(local, settingsValid, {
    setOutputDirError,
    setSettingsError,
  });
  const status = autosave.status;
  const closing = useRef(false);

  function update<K extends keyof Settings>(key: K, value: Settings[K]) {
    autosave.markEdited();
    setLocal((current) => ({ ...current, [key]: value }));
    setSettingsError(null);
    setConfirmDiscard(false);
  }

  function updateNumericSetting(key: NumericSetting, value: string) {
    setNumericDrafts((prev) => ({ ...prev, [key]: value }));
    const parsed = Number(value);
    if (value.trim() === "" || !Number.isFinite(parsed)) return;
    update(key, parsed);
  }

  function commitNumericSetting(key: NumericSetting) {
    setNumericDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  async function pickOutputDir() {
    const result = await api.showOpenDialog({
      properties: ["openDirectory"],
      defaultPath: local.outputDir,
    });
    if (!result.canceled && result.filePaths.length > 0) {
      setOutputDirError(null);
      update("outputDir", result.filePaths[0]);
    }
  }

  // Closing saves an edit still waiting on its delay.
  // A change that cannot be saved is not dropped silently: closing asks
  // first, and offers to show the field.
  const unsavedField = unsavedSettingsField(settingsValidation, outputDirError);
  const hasSaveError = unsavedField !== null || settingsError !== null;

  async function prepareClose(): Promise<boolean> {
    if (hasSaveError) {
      setConfirmDiscard(true);
      return false;
    }
    const result = await autosave.flush();
    if (result === "failed") setConfirmDiscard(true);
    return result === "saved";
  }

  useEffect(() => {
    if (!prepareToQuit) return;
    prepareToQuit.current = prepareClose;
    return () => {
      prepareToQuit.current = null;
    };
  });

  async function close() {
    if (closing.current) return;
    if (hasSaveError) {
      setConfirmDiscard(true);
      return;
    }
    closing.current = true;
    let closed: boolean;
    try {
      closed = await prepareClose();
    } finally {
      closing.current = false;
    }
    if (closed) onClose();
  }
  const settingsErrors = settingsValidation.success
    ? {}
    : firstErrors(settingsValidation.error.issues);

  function numberField(
    key: NumericSetting,
    label: string,
    min: number,
    max: number,
  ) {
    return (
      <SettingsField>
        <span className="font-semibold">{label}</span>
        <Input
          type="number"
          min={min}
          max={max}
          value={numericDrafts[key] ?? local[key]}
          aria-invalid={Boolean(settingsErrors[key])}
          onChange={(event) =>
            updateNumericSetting(key, event.currentTarget.value)
          }
          onBlur={() => commitNumericSetting(key)}
        />
      </SettingsField>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) void close();
      }}
    >
      <DialogContent
        aria-labelledby="settings-title"
        className="grid h-[min(90vh,680px)] w-[min(960px,100%)] max-w-none grid-cols-[190px_minmax(0,1fr)] overflow-hidden rounded-xl border border-border bg-panel p-0 shadow-xl max-wide:h-[94vh] max-wide:grid-cols-1 max-wide:grid-rows-[auto_minmax(0,1fr)]"
      >
        <Tabs
          className="contents"
          orientation="vertical"
          value={activeSection}
          onValueChange={(value) => setActiveSection(value as SettingsSection)}
        >
          <aside className="flex flex-col gap-5 border-r border-border bg-bg p-5 max-wide:border-r-0 max-wide:border-b max-wide:pb-4 max-panel:px-4">
            <div className="grid gap-[0.45rem]">
              <h2 id="settings-title" className="text-title font-semibold">
                Settings
              </h2>
              <p className="text-mini text-muted max-wide:hidden">
                Changes save automatically.
              </p>
            </div>

            <TabsList
              className="grid gap-[0.2rem] max-wide:grid-cols-4 max-panel:grid-cols-2"
              aria-label="Settings sections"
            >
              {Object.entries(sectionTitles).map(([id, title]) => (
                <TabsTrigger
                  key={id}
                  value={id}
                  className="w-full cursor-pointer rounded-md px-3 py-2.5 text-left text-body font-medium text-muted transition-colors duration-150 motion-reduce:transition-none hover:bg-hover data-[active]:bg-hover data-[active]:text-text"
                >
                  {title}
                </TabsTrigger>
              ))}
            </TabsList>
          </aside>

          <div className="flex min-h-0 flex-col">
            <header className="flex items-center gap-4 border-b border-border/50 py-3 pr-1 pl-4 max-panel:pl-4">
              <h3 className="text-body font-semibold">
                {sectionTitles[activeSection]}
              </h3>
              <SaveStatus
                problem={
                  settingsError ??
                  (!settingsValid
                    ? "Not saved: fix the highlighted field."
                    : outputDirError
                      ? "Not saved: choose another folder."
                      : null)
                }
                status={status}
              />
              <DialogClose
                className="inline-grid size-10 place-items-center rounded-md text-text hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus-ring"
                type="button"
                aria-label="Close settings"
              >
                <X size={16} strokeWidth={1.8} aria-hidden="true" />
              </DialogClose>
            </header>

            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-6 py-5 max-panel:px-4">
              {confirmDiscard && hasSaveError && (
                <Alert variant="warn" layout="split" role="alertdialog">
                  <div className="grid min-w-0 gap-[0.2rem]">
                    <AlertTitle>Your last change was not saved</AlertTitle>
                    <AlertDescription>
                      {unsavedField
                        ? `${FIELD_LABELS[unsavedField] ?? "A setting"} still needs fixing.`
                        : "Fetchlane could not save your changes."}{" "}
                      Close anyway and keep the saved value?
                    </AlertDescription>
                  </div>
                  <div className="flex flex-none gap-2">
                    <Button
                      variant="outline"
                      onClick={() => {
                        setConfirmDiscard(false);
                        if (unsavedField)
                          setActiveSection(sectionFor(unsavedField));
                      }}
                    >
                      Keep editing
                    </Button>
                    <Button variant="outline" onClick={onClose}>
                      Discard and close
                    </Button>
                  </div>
                </Alert>
              )}
              <TabsContent value="general">
                <section className="grid gap-5">
                  <div className="grid grid-cols-2 gap-5 max-panel:grid-cols-1">
                    <SettingsField className="col-span-full">
                      <span className="font-semibold">
                        Default output directory
                      </span>
                      <div className="flex items-center gap-2">
                        <Input
                          className="min-w-0"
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
                            update("outputDir", e.currentTarget.value);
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

                    {numberField(
                      "maxConcurrent",
                      "Max concurrent downloads",
                      1,
                      MAX_CONCURRENT_LIMIT,
                    )}

                    <SettingsField>
                      <span className="font-semibold">
                        Download history retention
                      </span>
                      <Select
                        items={RETENTION_OPTIONS}
                        value={String(local.historyRetentionDays)}
                        onValueChange={(value) =>
                          update(
                            "historyRetentionDays",
                            Number(value) as HistoryRetentionDays,
                          )
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {RETENTION_OPTIONS.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </SettingsField>

                    <SettingsField className="col-span-full">
                      <span className="font-semibold">Browser sign-in</span>
                      <span className="text-mini text-muted">
                        For private, members-only and age-restricted videos,
                        yt-dlp uses your sign-in from this browser. Sign in to
                        the site there first.
                      </span>
                      <Select
                        items={SIGN_IN_OPTIONS}
                        value={local.cookiesBrowser || "none"}
                        onValueChange={(value) =>
                          update(
                            "cookiesBrowser",
                            !value || value === "none"
                              ? ""
                              : (value as Settings["cookiesBrowser"]),
                          )
                        }
                      >
                        <SelectTrigger aria-label="Browser sign-in">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {SIGN_IN_OPTIONS.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </SettingsField>
                  </div>

                  <div className="grid gap-1 pt-2">
                    <Label className="grid min-h-12 cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-2 transition-colors duration-120 hover:bg-hover/35 focus-visible:ring-2 focus-visible:ring-focus-ring">
                      <div className="grid gap-1">
                        <span className="font-semibold">
                          Download notifications
                        </span>
                      </div>
                      <Checkbox
                        checked={local.desktopNotifications}
                        onCheckedChange={(checked) =>
                          update("desktopNotifications", checked)
                        }
                      />
                    </Label>
                  </div>
                  {(
                    [
                      [
                        "backgroundMode",
                        "Keep running in the tray when the window closes",
                        trayOffInDev
                          ? "Off while developing: closing the window quits."
                          : "Downloads carry on in the background. Open Fetchlane from its tray icon; quit from the icon's menu or with Ctrl+Q.",
                        trayOffInDev,
                      ],
                      [
                        "preventSleep",
                        "Prevent sleep during downloads",
                        "Keep the computer awake while downloading or processing. The screen can still turn off.",
                        false,
                      ],
                    ] as const
                  ).map(([key, title, description, lockedOff]) => (
                    <Label
                      key={key}
                      className="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-2"
                    >
                      <div className="grid gap-1">
                        <span className="font-semibold">{title}</span>
                        <span className="text-mini text-muted">
                          {description}
                        </span>
                      </div>
                      <Checkbox
                        checked={!lockedOff && (local[key] ?? true)}
                        disabled={lockedOff}
                        onCheckedChange={(checked) => update(key, checked)}
                      />
                    </Label>
                  ))}
                </section>
              </TabsContent>

              <TabsContent value="network">
                <section className="grid gap-3">
                  <div className="grid grid-cols-2 gap-3 max-panel:grid-cols-1">
                    <SettingsField>
                      <span className="font-semibold">Rate limit</span>
                      <Input
                        type="text"
                        placeholder="e.g. 5M"
                        value={local.rateLimit}
                        onChange={(e) =>
                          update("rateLimit", e.currentTarget.value)
                        }
                      />
                    </SettingsField>

                    {numberField("retries", "Retries", 0, MAX_NETWORK_RETRIES)}

                    {numberField(
                      "concurrentFragments",
                      "Concurrent fragments",
                      1,
                      MAX_CONCURRENT_FRAGMENTS,
                    )}

                    <SettingsField>
                      <span className="font-semibold">Proxy</span>
                      <Input
                        type="text"
                        placeholder="https://proxy.example.com:8443"
                        value={local.proxy}
                        aria-invalid={Boolean(settingsErrors.proxy)}
                        aria-describedby={
                          settingsErrors.proxy
                            ? "settings-proxy-error"
                            : undefined
                        }
                        onChange={(e) => update("proxy", e.currentTarget.value)}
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

              <TabsContent value="youtube">
                <SponsorBlockSettings
                  value={local.sponsorblock}
                  onChange={(sponsorblock) =>
                    update("sponsorblock", sponsorblock)
                  }
                />
              </TabsContent>

              <TabsContent value="dependencies">
                <DependenciesSection />
              </TabsContent>
            </div>
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

// Shows where the automatic save stands, next to the close button.
function SaveStatus({
  problem,
  status,
}: {
  problem: string | null;
  status: SaveStatusValue;
}) {
  if (problem)
    return (
      <p
        className="ml-auto min-w-0 truncate text-mini text-danger"
        role="alert"
        title={problem}
      >
        {problem}
      </p>
    );
  return (
    <p
      className="ml-auto flex items-center gap-1 text-mini text-muted"
      role="status"
    >
      {status === "saving" && "Saving…"}
      {status === "saved" && (
        <>
          <Check size={13} strokeWidth={2} aria-hidden="true" />
          Saved
        </>
      )}
    </p>
  );
}
