import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DependenciesSection from "@/features/settings/DependenciesSection";
import RuntimeStatus from "@/app/RuntimeStatus";
import { dependencyActions, runtime } from "@/stores/runtime";
import { api } from "@/lib/api";
import type { RuntimeInfo } from "@/lib/types";

vi.mock("@/lib/api", () => ({
  api: {
    runtimeInfo: vi.fn(),
    repairTools: vi.fn(),
    checkDependencyUpdate: vi.fn(),
    updateDependency: vi.fn(),
  },
}));

const idle = {
  installing: null,
  updating: false,
  receivedBytes: 0,
  totalBytes: null,
  error: null,
  updatedTo: null,
};
const ready: RuntimeInfo = {
  ready: true,
  persistenceError: null,
  setup: idle,
  dependencies: [
    {
      id: "ytDlp",
      name: "yt-dlp",
      status: "ready",
      message: "2026.1.1",
      version: "2026.1.1",
    },
    {
      id: "ffmpeg",
      name: "FFmpeg",
      status: "ready",
      message: "ffmpeg version 8.0",
      version: "8.0",
    },
  ],
};
const broken: RuntimeInfo = {
  ...ready,
  ready: false,
  dependencies: ready.dependencies.map((item) =>
    item.id === "ffmpeg"
      ? { ...item, status: "error", message: "FFmpeg could not run." }
      : item,
  ),
};
const update = {
  installedVersion: "2026.1.1",
  latestVersion: "2026.10.1",
  available: true,
};

beforeEach(() => {
  vi.resetAllMocks();
  runtime.replace(ready);
  dependencyActions.replace({
    busy: null,
    update: null,
    error: null,
    message: null,
  });
  vi.mocked(api.checkDependencyUpdate).mockResolvedValue(update);
});

describe("managed tools", () => {
  it("lists the installed tools without any way to choose executables", () => {
    render(<DependenciesSection />);
    const ytdlp = within(screen.getByRole("article", { name: "yt-dlp tool" }));
    expect(ytdlp.getByText("Ready")).toBeTruthy();
    expect(ytdlp.getByText("2026.1.1")).toBeTruthy();
    expect(screen.queryByText(/Choose .*executable/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Repair tools" })).toBeNull();
  });

  it("shows download progress while Fetchlane installs a tool", () => {
    runtime.replace({
      ...ready,
      ready: false,
      setup: {
        ...idle,
        installing: "ffmpeg",
        receivedBytes: 10 * 1024 * 1024,
        totalBytes: 40 * 1024 * 1024,
      },
    });
    render(<RuntimeStatus />);
    expect(screen.getByText("Setting up Fetchlane")).toBeTruthy();
    expect(
      screen.getByText("Downloading FFmpeg… 10.0 MB of 40.0 MB"),
    ).toBeTruthy();
  });

  it("waits quietly for missing tools to install instead of asking the user", () => {
    runtime.replace({
      ...ready,
      ready: false,
      dependencies: ready.dependencies.map((item) => ({
        ...item,
        status: "missing" as const,
      })),
    });
    render(<RuntimeStatus />);
    expect(screen.getByText("Preparing tools…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Repair tools" })).toBeNull();
  });

  it("repairs a broken tool from the app and from Settings", async () => {
    vi.mocked(api.repairTools).mockResolvedValue(ready);
    runtime.replace(broken);
    render(<RuntimeStatus />);
    expect(screen.getByText("Downloads are on hold")).toBeTruthy();
    expect(screen.getByText(/FFmpeg could not run/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Repair tools" }));
    await waitFor(() => expect(runtime.getState()).toEqual(ready));
    expect(api.repairTools).toHaveBeenCalledOnce();
  });

  it("offers a retry when first-run setup fails", () => {
    runtime.replace({
      ...ready,
      ready: false,
      setup: { ...idle, error: "Download failed (HTTP 503)." },
      dependencies: ready.dependencies.map((item) => ({
        ...item,
        status: "missing" as const,
      })),
    });
    render(<RuntimeStatus />);
    expect(
      screen.getByText("Fetchlane could not finish setting up"),
    ).toBeTruthy();
    expect(screen.getByText("Download failed (HTTP 503).")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("tells the user when yt-dlp was updated on its own", () => {
    runtime.replace({ ...ready, setup: { ...idle, updatedTo: "2026.12.1" } });
    render(<RuntimeStatus />);
    expect(screen.getByText("yt-dlp updated")).toBeTruthy();
    expect(screen.getByText(/updated yt-dlp to 2026.12.1/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("yt-dlp updated")).toBeNull();
  });

  it("names an automatic update while it downloads", () => {
    runtime.replace({
      ...ready,
      ready: false,
      setup: { ...idle, installing: "ytDlp", updating: true },
    });
    render(<RuntimeStatus />);
    expect(screen.getByText("Updating yt-dlp")).toBeTruthy();
  });

  it("checks for a yt-dlp update and installs it once", async () => {
    let finish!: (info: RuntimeInfo) => void;
    vi.mocked(api.updateDependency).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    render(<DependenciesSection />);
    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    const updateButton = await screen.findByRole("button", {
      name: "Update to 2026.10.1",
    });
    fireEvent.click(updateButton);
    expect(dependencyActions.getState().busy).toBe("update");
    const busy = screen.getByRole("button", {
      name: "Updating yt-dlp…",
    }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    fireEvent.click(busy);
    expect(api.updateDependency).toHaveBeenCalledOnce();
    await act(async () => finish(ready));
    expect(await screen.findByText("yt-dlp is up to date.")).toBeTruthy();
    expect(dependencyActions.getState().update).toBeNull();
  });

  it("reports a failed update", async () => {
    dependencyActions.replace((state) => ({ ...state, update }));
    vi.mocked(api.updateDependency).mockRejectedValue(
      new Error("The download stopped responding. Try again."),
    );
    render(<DependenciesSection />);
    fireEvent.click(
      screen.getByRole("button", { name: "Update to 2026.10.1" }),
    );
    await waitFor(() =>
      expect(screen.getByText(/stopped responding/)).toBeTruthy(),
    );
    expect(dependencyActions.getState().busy).toBeNull();
  });
});
