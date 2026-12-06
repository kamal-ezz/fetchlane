import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SettingsModal from "@/features/settings/SettingsModal";
import { api } from "@/lib/api";
import type { StorageCheck } from "@/lib/types";
import { settings } from "@/stores/settings";

const original = settings.getState();

beforeEach(() => {
  // Vitest runs in development mode; test the packaged app's settings.
  vi.stubEnv("DEV", false);
  settings.replace({ ...original, outputDir: "/tmp/downloads" });
  vi.mocked(api.preferencesSave).mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  settings.replace(original);
});

describe("SettingsModal", () => {
  it("saves a change on its own, without a Save button or footer", async () => {
    render(<SettingsModal onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: /^(Save|Done)/ })).toBeNull();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Download notifications/ }),
    );
    await waitFor(() =>
      expect(api.preferencesSave).toHaveBeenCalledWith(
        expect.objectContaining({ desktopNotifications: false }),
      ),
    );
    expect(await screen.findByText("Saved")).toBeTruthy();
    expect(settings.getState().desktopNotifications).toBe(false);
  });

  it("saves a pending edit when closed before the delay ends", async () => {
    const onClose = vi.fn();
    render(<SettingsModal onClose={onClose} />);
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Keep running in the tray/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.preferencesSave).toHaveBeenCalledWith(
      expect.objectContaining({ backgroundMode: false }),
    );
  });

  it("shows the tray off and locked while developing", () => {
    vi.stubEnv("DEV", true);
    render(<SettingsModal onClose={() => {}} />);
    const tray = screen.getByRole("checkbox", {
      name: /Keep running in the tray/,
    });
    expect(tray.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(tray);
    expect(tray.getAttribute("aria-checked")).toBe("false");
    expect(api.preferencesSave).not.toHaveBeenCalled();
    expect(screen.getByText(/closing the window quits/)).toBeTruthy();
  });

  it("clears the pending save after reverting to the saved value", async () => {
    const onClose = vi.fn();
    render(<SettingsModal onClose={onClose} />);
    const notifications = screen.getByRole("checkbox", {
      name: /Download notifications/,
    });
    fireEvent.click(notifications);
    fireEvent.click(notifications);
    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(api.preferencesSave).not.toHaveBeenCalled();
    expect(settings.getState().desktopNotifications).toBe(true);
  });

  it("keeps Settings open when closing discovers an invalid output directory", async () => {
    const onClose = vi.fn();
    vi.mocked(api.storageCheck).mockResolvedValueOnce({
      status: "error",
      error: "not-found",
      message: "Output folder was not found.",
      directory: "/tmp/missing",
      requiredBytes: null,
      freeBytes: null,
    });
    render(<SettingsModal onClose={onClose} />);
    fireEvent.change(screen.getByDisplayValue("/tmp/downloads"), {
      target: { value: "/tmp/missing" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));

    expect(
      await screen.findByText("Your last change was not saved"),
    ).toBeTruthy();
    expect(screen.getByText("Output folder was not found.")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(api.preferencesSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Discard and close" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("waits for an autosave in progress before closing and shows its error", async () => {
    const onClose = vi.fn();
    let rejectSave!: (error: Error) => void;
    const saving = new Promise<void>((_, reject) => {
      rejectSave = reject;
    });
    vi.mocked(api.preferencesSave).mockReturnValueOnce(saving);
    render(<SettingsModal onClose={onClose} />);
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Download notifications/ }),
    );
    await waitFor(() => expect(api.preferencesSave).toHaveBeenCalledOnce());

    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    expect(onClose).not.toHaveBeenCalled();
    rejectSave(new Error("Could not write settings."));
    expect(
      await screen.findByText("Your last change was not saved"),
    ).toBeTruthy();
    expect(screen.getByText("Could not write settings.")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("drops an outdated draft when the user reverts during the storage check", async () => {
    const onClose = vi.fn();
    let finishStorageCheck!: (result: StorageCheck) => void;
    const storage = new Promise<StorageCheck>((resolve) => {
      finishStorageCheck = resolve;
    });
    vi.mocked(api.storageCheck).mockReturnValueOnce(storage);
    render(<SettingsModal onClose={onClose} />);
    const input = screen.getByDisplayValue("/tmp/downloads");
    fireEvent.change(input, { target: { value: "/tmp/other" } });
    await waitFor(() =>
      expect(api.storageCheck).toHaveBeenCalledWith("/tmp/other"),
    );
    fireEvent.change(input, { target: { value: "/tmp/downloads" } });
    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    finishStorageCheck({
      status: "ready",
      error: null,
      message: "Output folder is ready.",
      directory: "/tmp/other",
      requiredBytes: null,
      freeBytes: null,
    });

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(api.preferencesSave).not.toHaveBeenCalled();
  });

  it("does not save an invalid value", async () => {
    render(<SettingsModal onClose={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "Network" }));
    fireEvent.change(screen.getByPlaceholderText(/proxy.example.com/), {
      target: { value: "socks9://nope" },
    });
    expect(
      await screen.findByText("Not saved: fix the highlighted field."),
    ).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(api.preferencesSave).not.toHaveBeenCalled();
  });

  it("names history retention and sign-in choices instead of raw values", () => {
    render(<SettingsModal onClose={() => {}} />);
    expect(screen.getByText("Keep until cleared")).toBeTruthy();
    expect(
      screen.getByRole("combobox", { name: "Browser sign-in" }).textContent,
    ).toBe("Off");
  });

  it("asks before closing over a change that could not be saved", async () => {
    const onClose = vi.fn();
    render(<SettingsModal onClose={onClose} />);
    fireEvent.click(screen.getByRole("tab", { name: "Network" }));
    fireEvent.change(screen.getByPlaceholderText(/proxy.example.com/), {
      target: { value: "socks9://nope" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "General" }));
    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Your last change was not saved")).toBeTruthy();
    expect(screen.getByText(/The proxy still needs/)).toBeTruthy();

    // Keep editing goes back to the field's section.
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.getByPlaceholderText(/proxy.example.com/)).toBeTruthy();
    expect(screen.queryByText("Your last change was not saved")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard and close" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(api.preferencesSave).not.toHaveBeenCalled();
  });
});
