import { writeFileSync, mkdirSync } from "fs";
mkdirSync("electron-dist", { recursive: true });
writeFileSync("electron-dist/package.json", '{"type":"commonjs"}');
