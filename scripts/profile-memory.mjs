import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron, expect } from "@playwright/test";

const project = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const appDirectory = resolve(process.argv[2] ?? project);
const profile = mkdtempSync(join(tmpdir(), "fetchlane-memory-"));
const env = { ...process.env, NODE_ENV: "production" };
delete env.ELECTRON_RUN_AS_NODE;

// Reads a /proc file, or null if its process has already exited.
function readProcFile(file) {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ESRCH") return null;
    throw error;
  }
}

function processTreeMemory(root) {
  if (process.platform !== "linux") return null;
  const parents = new Map();
  for (const pid of readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
    const status = readProcFile(`/proc/${pid}/status`);
    if (status !== null)
      parents.set(Number(pid), Number(/^PPid:\s+(\d+)/m.exec(status)?.[1]));
  }
  // The set grows while it is walked, so this reaches every descendant.
  const ids = new Set([root]);
  for (const id of ids) {
    const children = [...parents].filter(([, parent]) => parent === id);
    for (const [pid] of children) ids.add(pid);
  }
  let rssKiB = 0;
  let pssKiB = 0;
  let count = 0;
  for (const pid of ids) {
    const rollup = readProcFile(`/proc/${pid}/smaps_rollup`);
    if (rollup === null) continue;
    rssKiB += Number(/^Rss:\s+(\d+)/m.exec(rollup)?.[1] ?? 0);
    pssKiB += Number(/^Pss:\s+(\d+)/m.exec(rollup)?.[1] ?? 0);
    count++;
  }
  return { processes: count, rssMiB: rssKiB / 1024, pssMiB: pssKiB / 1024 };
}

let app;
try {
  app = await _electron.launch({
    args: [appDirectory, `--user-data-dir=${profile}`],
    env,
  });
  const page = await app.firstWindow();
  await expect(page.getByRole("tab", { name: /^Downloads/ })).toBeVisible();
  const runtime = await page.evaluate(() => window.electronAPI.runtimeInfo());
  const session = await page.context().newCDPSession(page);
  await session.send("HeapProfiler.enable");
  const samples = [];
  async function sample(phase) {
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter(
            (animation) =>
              animation.effect?.getTiming().iterations !== Infinity,
          )
          .map((animation) => animation.finished.catch(() => {})),
      ),
    );
    await session.send("HeapProfiler.collectGarbage");
    samples.push({
      phase,
      tree: processTreeMemory(app.process().pid),
      rendererHeap: await session.send("Runtime.getHeapUsage"),
      mainMemory: await app.evaluate(() => process.memoryUsage()),
    });
  }
  await sample("idle");
  for (let cycle = 1; cycle <= 30; cycle++) {
    await page
      .getByRole("button", { name: "Open settings", exact: true })
      .click();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    if ([1, 10, 30].includes(cycle)) await sample(`settings-${cycle}`);
  }
  process.stdout.write(
    `${JSON.stringify({ appDirectory, runtimeReady: runtime.ready, samples }, null, 2)}\n`,
  );
} finally {
  if (app) await app.close();
  rmSync(profile, { recursive: true, force: true });
}
