// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import DependencyBanner from "./DependencyBanner";
import type { DependencyHealth } from "../lib/types";

const missing: DependencyHealth = {
  name: "ffmpeg",
  status: "missing",
  phase: "missing",
  version: null,
  path: null,
  message: "FFmpeg was not found on PATH.",
  installationGuidance: "Install FFmpeg.",
  error: null,
};

describe("DependencyBanner", () => {
  it("hides when FFmpeg is ready", () => {
    const { container } = render(
      <DependencyBanner
        ffmpeg={{ ...missing, status: "ready", phase: "ready" }}
        onOpenSettings={() => undefined}
        onRefresh={() => undefined}
      />,
    );
    expect(container.textContent).toBe("");
  });

  it("exposes recovery actions when FFmpeg is missing", async () => {
    const onOpenSettings = vi.fn();
    const onRefresh = vi.fn();
    render(
      <DependencyBanner
        ffmpeg={missing}
        onOpenSettings={onOpenSettings}
        onRefresh={onRefresh}
      />,
    );

    expect(screen.getByRole("status").textContent).toContain("FFmpeg is not available");
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await userEvent.click(screen.getByRole("button", { name: "Open settings" }));
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });
});
