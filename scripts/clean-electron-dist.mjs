import { rmSync } from "node:fs";

rmSync(new URL("../electron-dist", import.meta.url), {
  recursive: true,
  force: true,
});
