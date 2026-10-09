import { expect, test } from "@playwright/test";
import { offlineProfile } from "./offline-app";

test("setup, recovery, paged history, bulk actions and settings survive a restart", async () => {
  const profile = offlineProfile();
  let desktop = await profile.launch();
  try {
    let { page } = desktop;
    await expect(
      page.getByText("Finish setting up Fetchlane", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Check again", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Check again", exact: true }),
    ).toBeEnabled();
    await page.getByRole("tab", { name: /^Downloads/ }).click();
    await expect(
      page.getByText("1 interrupted download recovered", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Resume recovered", exact: true })
      .click();
    await expect(
      page.getByText("1 interrupted download recovered", { exact: true }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Pause all", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Resume paused", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Finished (30)", exact: true })
      .click();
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
    await expect(
      page.getByRole("checkbox", { name: "Select Fixture 2", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("checkbox", { name: "Select Fixture 2", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Retry failed (1)", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Finished (29)", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "All (32)", exact: true }).click();
    await page
      .getByRole("checkbox", { name: "Select Fixture 2", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Cancel selected (1)", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Finished (30)", exact: true }),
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
      page.getByText("No downloads match these filters.", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Open settings", exact: true })
      .click();
    await page
      .getByLabel("Max concurrent downloads", { exact: true })
      .fill("3");
    await page
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Close settings", exact: true }),
    ).toHaveCount(0);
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
    await expect(
      page.getByRole("button", { name: "Finished (31)", exact: true }),
    ).toBeVisible();
  } finally {
    await desktop.app.close();
    profile.dispose();
  }
});

test("database failure stays visible while the app remains usable", async () => {
  const profile = offlineProfile(true);
  const { app, page } = await profile.launch();
  try {
    await expect(
      page.getByText("Changes are not being saved", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Open data folder", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Restart app", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Open settings", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Close settings", exact: true }),
    ).toBeVisible();
  } finally {
    await app.close();
    profile.dispose();
  }
});
