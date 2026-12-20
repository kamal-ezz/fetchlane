import { expect, test } from "@playwright/test";
import type { ElectronAPI } from "../electron/preload";
import { listJobs, offlineProfile } from "./offline-app";
import type { ExtractionResult } from "../src/lib/types";

test("queues a probed playlist through IPC and keeps narrow layout within viewport", async () => {
  const profile = offlineProfile();
  const { app, page } = await profile.launch();
  const rendererErrors: string[] = [];
  page.on("pageerror", (error) => rendererErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") rendererErrors.push(message.text());
  });
  const fixture: ExtractionResult = {
    requestedUrl: "https://example.com/playlist",
    capability: { kind: "supported", reason: null },
    warnings: [],
    probe: {
      kind: "playlist",
      title: "Playlist UI check",
      uploader: "Studio Notes",
      duration: null,
      thumbnail: null,
      formats: [],
      originalUrl: "https://example.com/playlist",
      entries: Array.from({ length: 51 }, (_, index) => ({
        url: `https://example.com/playlist-item/${index + 1}`,
        title:
          index === 1
            ? "A long playlist title that should stay within its row without pushing the options button out of reach"
            : index === 2
              ? "التصميم للمحتوى الحقيقي"
              : `Playlist video ${index + 1}`,
        duration: 754,
        thumbnail: null,
        uploader: "Studio Notes",
      })),
    },
  };
  try {
    // Replace only the external probe boundary; keep renderer, IPC, storage and queue real.
    await app.evaluate(({ ipcMain }, result) => {
      ipcMain.removeHandler("probe-url");
      ipcMain.handle("probe-url", () => result);
    }, fixture);

    await page
      .getByRole("textbox", { name: "Video URL" })
      .fill(fixture.requestedUrl);
    await page.getByRole("button", { name: "Check link", exact: true }).click();

    const playlist = page.getByRole("group", {
      name: "Playlist items",
      exact: true,
    });
    await expect(playlist.getByRole("article")).toHaveCount(50);

    await page.setViewportSize({ width: 375, height: 812 });
    const location = page.getByRole("region", { name: "Download location" });
    const browseBox = await location
      .getByRole("button", { name: "Browse…" })
      .boundingBox();
    const openBox = await location
      .getByRole("button", { name: "Open", exact: true })
      .boundingBox();
    expect(browseBox).not.toBeNull();
    expect(openBox).not.toBeNull();
    if (browseBox && openBox) {
      expect(
        browseBox.x + browseBox.width <= openBox.x ||
          browseBox.y + browseBox.height <= openBox.y,
      ).toBe(true);
    }
    expect(
      await playlist.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    expect(
      await playlist.evaluate(
        (element) => element.getBoundingClientRect().right <= window.innerWidth,
      ),
    ).toBe(true);

    await page.setViewportSize({ width: 1100, height: 800 });
    await page
      .getByRole("button", { name: "Clear selection", exact: true })
      .click();
    await page
      .getByRole("checkbox", { name: "Select item 1", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Queue 1 video", exact: true })
      .click();

    await expect
      .poll(async () => {
        const jobs = await listJobs(page);
        return jobs.find(
          (job) => job.spec.url === "https://example.com/playlist-item/1",
        )?.spec;
      })
      .toMatchObject({
        collection: { index: 1, total: 51 },
      });
    expect(rendererErrors).toEqual([]);
  } finally {
    await app.close();
    profile.dispose();
  }
});

test("requeues interrupted downloads, pages SQLite history, and runs bulk actions", async () => {
  const profile = offlineProfile();
  const { app, page } = await profile.launch();
  try {
    await page.getByRole("tab", { name: /^Downloads/ }).click();

    // The seeded crash-interrupted download goes back in the queue by itself.
    await expect
      .poll(
        async () =>
          (await listJobs(page)).find((job) => job.spec.title === "Fixture 0")
            ?.state,
      )
      .toBe("queued");

    await page.getByRole("button", { name: "Pause all", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Resume paused", exact: true }),
    ).toBeVisible();

    await page.getByRole("button", { name: /^Finished \(30\)$/ }).click();
    await expect(
      page.getByRole("checkbox", { name: /^Select Fixture/ }),
    ).toHaveCount(25);
    await page
      .getByRole("button", { name: "Go to page 2", exact: true })
      .click();
    await expect(
      page.getByRole("checkbox", { name: /^Select Fixture/ }),
    ).toHaveCount(5);

    await page
      .getByRole("searchbox", { name: "Search downloads" })
      .fill("Fixture 2");
    await page
      .getByRole("checkbox", { name: "Select Fixture 2", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Retry failed (1)", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: /^Finished \(29\)$/ }),
    ).toBeVisible();

    await page.getByRole("button", { name: /^All \(32\)$/ }).click();
    await page
      .getByRole("checkbox", { name: "Select Fixture 2", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Cancel selected (1)", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: /^Finished \(30\)$/ }),
    ).toBeVisible();

    await page
      .getByRole("searchbox", { name: "Search downloads" })
      .fill("Fixture 31");
    await page
      .getByRole("checkbox", { name: "Select Fixture 31", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Remove selected (1)", exact: true })
      .click();
    await expect(
      page.getByRole("checkbox", { name: /^Select Fixture/ }),
    ).toHaveCount(0);
  } finally {
    await app.close();
    profile.dispose();
  }
});

test("persists settings and paused queue across app restarts", async () => {
  const profile = offlineProfile();
  let desktop = await profile.launch();
  try {
    let { page } = desktop;
    await page.getByRole("tab", { name: /^Downloads/ }).click();
    await page.getByRole("button", { name: "Pause all", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Resume paused", exact: true }),
    ).toBeVisible();

    await page
      .getByRole("button", { name: "Open settings", exact: true })
      .click();
    await page
      .getByLabel("Max concurrent downloads", { exact: true })
      .fill("3");
    await page
      .getByRole("button", { name: "Close settings", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await desktop.app.close();
    desktop = await profile.launch();
    page = desktop.page;

    await page
      .getByRole("button", { name: "Open settings", exact: true })
      .click();
    await expect(
      page.getByLabel("Max concurrent downloads", { exact: true }),
    ).toHaveValue("3");
    await page
      .getByRole("button", { name: "Close settings", exact: true })
      .click();

    await page.getByRole("tab", { name: /^Downloads/ }).click();
    // Quitting preserves unfinished work instead of cancelling it into history.
    await expect(
      page.getByRole("button", { name: /^Finished \(30\)$/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^Active \(2\)$/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Resume paused", exact: true }),
    ).toBeVisible();
  } finally {
    await desktop.app.close();
    profile.dispose();
  }
});

test("closing hides Fetchlane, the quit shortcut exits, and settings persist", async () => {
  const isMac = process.platform === "darwin";
  const profile = offlineProfile();
  let desktop = await profile.launch();
  const errors: string[] = [];
  try {
    let { page } = desktop;
    page.on("pageerror", (error) => errors.push(error.message));

    await page.evaluate(() =>
      localStorage.setItem("fetchlane-view", "subscriptions"),
    );
    await page.reload();
    await expect(
      page.getByRole("tab", { name: "New", exact: true }),
    ).toHaveAttribute("aria-selected", "true");

    // Staying in the tray is the default, as in Slack.
    await page
      .getByRole("button", { name: "Open settings", exact: true })
      .click();
    await expect(
      page.getByRole("checkbox", { name: /Keep running in the tray/ }),
    ).toBeChecked();
    await page
      .getByRole("checkbox", { name: /Prevent sleep during downloads/ })
      .click();
    await page
      .getByRole("button", { name: "Close settings", exact: true })
      .click();
    // Closing before the save lands would test the old setting.
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await desktop.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].close(),
    );
    expect(
      await desktop.app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].isVisible(),
      ),
    ).toBe(false);
    await desktop.app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.show();
      window.focus();
    });
    await expect(
      page.getByRole("tab", { name: "New", exact: true }),
    ).toBeVisible();

    await page
      .getByRole("button", { name: "Open settings", exact: true })
      .click();
    await page
      .getByRole("checkbox", { name: "Download notifications" })
      .click();
    const processBeforeRelaunch = desktop.app.process();
    // Playwright's key presses skip Electron's input hook; this one does not.
    await desktop.app.evaluate(
      ({ BrowserWindow }, modifier: "meta" | "control") => {
        const contents = BrowserWindow.getAllWindows()[0].webContents;
        contents.sendInputEvent({
          type: "keyDown",
          keyCode: "Q",
          modifiers: [modifier],
        });
      },
      isMac ? "meta" : "control",
    );
    await expect
      .poll(() => processBeforeRelaunch.exitCode, {
        message: "The platform quit shortcut should exit Fetchlane",
        timeout: 15_000,
      })
      .toBe(0);

    desktop = await profile.launch();
    page = desktop.page;
    page.on("pageerror", (error) => errors.push(error.message));

    await page
      .getByRole("button", { name: "Open settings", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("checkbox", { name: /Prevent sleep during downloads/ }),
    ).not.toBeChecked();
    await expect(
      dialog.getByRole("checkbox", { name: "Download notifications" }),
    ).not.toBeChecked();

    await page.setViewportSize({ width: 375, height: 812 });
    expect(
      await dialog.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);

    // Without the tray, macOS still keeps Fetchlane running in the Dock.
    await dialog
      .getByRole("checkbox", { name: /Keep running in the tray/ })
      .click();
    await dialog
      .getByRole("button", { name: "Close settings", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    expect(errors).toEqual([]);
    const processAfterRelaunch = desktop.app.process();
    await desktop.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].close(),
    );
    if (isMac) {
      expect(
        await desktop.app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].isVisible(),
        ),
      ).toBe(false);
    } else {
      await expect
        .poll(() => processAfterRelaunch.exitCode, {
          message: "Closing with the tray disabled should exit Fetchlane",
          timeout: 15_000,
        })
        .toBe(0);
    }
  } finally {
    await desktop.app.close().catch(() => {});
    profile.dispose();
  }
});

test("database failure stays visible while the app remains usable", async () => {
  const profile = offlineProfile(true);
  const { app, page } = await profile.launch();
  try {
    await expect(
      page.getByRole("button", { name: "Open data folder", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Restart app", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Open settings", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
  } finally {
    await app.close();
    profile.dispose();
  }
});

test("broken tools hold downloads and offer a repair", async () => {
  const profile = offlineProfile();
  const { app, page } = await profile.launch();
  try {
    await expect(page.getByText("Downloads are on hold")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Repair tools", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "Open settings", exact: true })
      .click();
    await page.getByRole("tab", { name: "Dependencies" }).click();
    await expect(
      page
        .getByRole("article", { name: "yt-dlp tool" })
        .getByText("Needs repair"),
    ).toBeVisible();
  } finally {
    await app.close();
    profile.dispose();
  }
});

test("queues a batch by quality and edits a download from history", async () => {
  const profile = offlineProfile();
  const { app, page } = await profile.launch();
  try {
    await app.evaluate(({ ipcMain }, output) => {
      ipcMain.removeHandler("show-open-dialog");
      ipcMain.handle("show-open-dialog", () => ({
        canceled: false,
        filePaths: [output],
      }));
    }, profile.output);
    await page.getByRole("button", { name: "Batch import" }).click();
    const batch = page.getByRole("dialog", { name: "Import URLs" });
    await batch
      .getByRole("textbox", { name: "URLs", exact: true })
      .fill("https://example.com/audio-one\nhttps://example.com/audio-two");
    await batch.getByRole("combobox", { name: "Type for this batch" }).click();
    await page.getByRole("option", { name: "MP3", exact: true }).click();
    await expect(
      batch.getByRole("combobox", { name: "Quality for this batch" }),
    ).toHaveText("Audio");
    await batch.getByRole("button", { name: "Browse…" }).click();
    await batch.getByRole("button", { name: "Queue 2 URLs" }).click();
    await expect(batch).toHaveCount(0);
    await expect
      .poll(async () =>
        (await listJobs(page))
          .filter(({ spec }) =>
            spec.url.startsWith("https://example.com/audio-"),
          )
          .map(({ spec }) => ({
            format: spec.format,
            extraArgs: spec.extraArgs,
          })),
      )
      .toEqual(
        Array.from({ length: 2 }, () => ({
          format: "bestaudio/best",
          extraArgs: ["-x", "--audio-format", "mp3"],
        })),
      );

    const completed = page
      .getByRole("row")
      .filter({ has: page.getByText("Fixture 3", { exact: true }) });
    await completed
      .getByRole("button", { name: "More download actions" })
      .click();
    await page
      .getByRole("menuitem", { name: "Download again with options" })
      .click();
    const options = page.getByRole("dialog", {
      name: "Download again with options",
    });
    await options
      .getByRole("textbox", { name: "URL", exact: true })
      .fill("https://example.com/copy");
    await options
      .getByRole("textbox", { name: "Format selector" })
      .fill("best[height<=720]");
    await options.getByRole("spinbutton", { name: "Retries" }).fill("3");
    await options
      .getByRole("button", { name: "Download again", exact: true })
      .click();
    await expect(options).toHaveCount(0);
    await expect
      .poll(
        async () =>
          (await listJobs(page)).find(
            ({ spec }) => spec.url === "https://example.com/copy",
          )?.spec,
      )
      .toMatchObject({
        format: "best[height<=720]",
        networkOptions: { retries: 3 },
      });
  } finally {
    await app.close();
    profile.dispose();
  }
});

test("returns to the last active page when a download leaves the queue", async () => {
  const profile = offlineProfile(false, 24);
  const { app, page } = await profile.launch();
  try {
    await page.getByRole("tab", { name: /^Downloads/ }).click();
    await page
      .getByRole("button", { name: "Active (26)", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Go to page 2", exact: true })
      .click();
    const rows = page.getByRole("checkbox", { name: /^Select Fixture/ });
    await expect(rows).toHaveCount(1);
    await rows.first().click();
    await page
      .getByRole("button", { name: "Cancel selected (1)", exact: true })
      .click();
    await expect(rows).toHaveCount(25);
  } finally {
    await app.close();
    profile.dispose();
  }
});

test("incognito batch stays in session history and disappears after restart", async () => {
  const profile = offlineProfile();
  const { app, page } = await profile.launch();
  try {
    try {
      const toggle = page.getByRole("button", { name: "Incognito" });
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-pressed", "true");
      await app.evaluate(({ ipcMain }, output) => {
        ipcMain.removeHandler("show-open-dialog");
        ipcMain.handle("show-open-dialog", () => ({
          canceled: false,
          filePaths: [output],
        }));
      }, profile.output);
      await page.getByRole("button", { name: "Batch import" }).click();
      const batch = page.getByRole("dialog", { name: "Import URLs" });
      await batch
        .getByRole("textbox", { name: "URLs", exact: true })
        .fill(
          "https://example.com/incognito-one\nhttps://example.com/incognito-two",
        );
      await batch.getByRole("button", { name: "Browse…" }).click();
      await batch.getByRole("button", { name: "Queue 2 URLs" }).click();
      await expect(batch).toHaveCount(0);
      const privateJobs = (await listJobs(page)).filter(({ spec }) =>
        spec.url.startsWith("https://example.com/incognito-"),
      );
      expect(privateJobs).toHaveLength(2);
      await toggle.click();
      await page.evaluate(async (id) => {
        await (
          window as unknown as { electronAPI: ElectronAPI }
        ).electronAPI.cancel(id);
      }, privateJobs[0]!.id);
      expect(
        (await listJobs(page)).find(({ id }) => id === privateJobs[0]!.id)
          ?.state,
      ).toBe("cancelled");
    } finally {
      await app.close();
    }
    const restarted = await profile.launch();
    try {
      expect(
        (await listJobs(restarted.page)).filter(({ spec }) =>
          spec.url.startsWith("https://example.com/incognito-"),
        ),
      ).toHaveLength(0);
      await expect(
        restarted.page.getByRole("button", { name: "Incognito" }),
      ).toHaveAttribute("aria-pressed", "false");
    } finally {
      await restarted.app.close();
    }
  } finally {
    profile.dispose();
  }
});

test("queues a large playlist, skips existing copies, and focuses the active shortcut target", async () => {
  const profile = offlineProfile();
  const { app, page } = await profile.launch();
  try {
    await page.getByRole("textbox", { name: "Video URL" }).click();
    const modifier = process.platform === "darwin" ? "Meta" : "Control";
    await page.keyboard.press(`${modifier}+Shift+p`);
    await expect
      .poll(
        async () =>
          (await listJobs(page)).filter((job) => job.state === "paused").length,
      )
      .toBe(2);
    await page.keyboard.press(`${modifier}+f`);
    await expect(page.getByRole("searchbox")).toBeFocused();
    await page.keyboard.press(`${modifier}+n`);
    const url = page.getByRole("textbox", { name: "Video URL" });
    await expect(url).toBeFocused();

    const requestedUrl = "https://example.com/large";
    // Public IP literals avoid DNS. The fixture's missing dependencies hold
    // the queue, so no download process or network request starts.
    const result: ExtractionResult = {
      requestedUrl,
      capability: { kind: "supported", reason: null },
      warnings: [],
      probe: {
        kind: "playlist",
        title: "Large",
        originalUrl: requestedUrl,
        duration: null,
        thumbnail: null,
        uploader: null,
        formats: [],
        entries: Array.from({ length: 501 }, (_, i) => ({
          url: `https://93.184.216.34/clip/${i}`,
          title: `Track ${i}`,
          duration: 30,
          thumbnail: null,
          uploader: null,
        })),
      },
    };
    await app.evaluate(
      ({ ipcMain }, { result, output }) => {
        ipcMain.removeHandler("probe-url");
        ipcMain.handle("probe-url", () => result);
        ipcMain.removeHandler("show-open-dialog");
        ipcMain.handle("show-open-dialog", () => ({
          canceled: false,
          filePaths: [output],
        }));
      },
      { result, output: profile.output },
    );
    await url.fill(requestedUrl);
    await url.press("Enter");
    await page
      .getByRole("region", { name: "Download location" })
      .getByRole("button", { name: "Browse…" })
      .click();
    await expect(page.getByText(/Estimated download size/)).toBeVisible();
    const queue = page.getByRole("button", { name: "Queue 501 videos" });
    await queue.click();
    await expect(page.getByText("Queued 501 downloads.")).toBeVisible();
    const playlist = (await listJobs(page)).filter(
      (j) => j.spec.collection?.sourceUrl === requestedUrl,
    );
    expect(playlist).toHaveLength(501);
    expect(playlist.at(-1)?.spec.collection?.index).toBe(501);
    expect(playlist.at(-1)?.spec.outputDir).toBe(profile.output);
    await queue.click();
    await page
      .getByRole("checkbox", { name: /Apply to all duplicates/ })
      .click();
    await page.getByRole("button", { name: "Skip", exact: true }).click();
    await expect(page.getByText(/Skipped 501 duplicates/)).toBeVisible();

    await page
      .getByRole("button", { name: "Clear selection", exact: true })
      .click();
    for (const name of ["Select item 1", "Select item 2"])
      await page.getByRole("checkbox", { name, exact: true }).click();
    await page.getByRole("button", { name: "Queue 2 videos" }).click();
    const apply = page.getByRole("checkbox", {
      name: /Apply to all duplicates/,
    });
    await expect(apply).not.toBeChecked();
    await apply.click();
    await page.getByRole("button", { name: "Keep both" }).click();
    await expect(page.getByText("Queued 2 downloads.")).toBeVisible();
    await page.getByRole("button", { name: "View downloads" }).click();
    await expect(page.getByRole("searchbox")).toBeVisible();
    const copies = (await listJobs(page)).filter((job) =>
      job.spec.outputTemplate?.includes("(copy 2)"),
    );
    expect(copies).toHaveLength(2);
  } finally {
    await app.close();
    profile.dispose();
  }
});
