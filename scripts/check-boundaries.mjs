// Fails when code crosses the renderer / main-process boundary.
//
// - The renderer (src/) reaches main-process code only through @shared,
//   which is electron/shared/. The one exception is the type of the preload
//   bridge itself.
// - electron/shared/ is bundled into the renderer, so its runtime imports
//   stay inside it. Type-only imports from elsewhere are erased and allowed.
//
// Usage: node scripts/check-boundaries.mjs
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { parse } from "@babel/parser";

const SHARED = "electron/shared/";
const ALLOWED = new Set(["src/lib/api.ts -> electron/preload"]);

function sourceFiles() {
  const listed = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard"],
    { encoding: "utf8" },
  );
  return listed
    .split("\n")
    .filter((file) => /^(src|electron\/shared)\/.*\.tsx?$/.test(file))
    .filter((file) => existsSync(file));
}

function children(node) {
  return Object.entries(node)
    .filter(([key]) => key !== "loc" && !key.endsWith("Comments"))
    .flatMap(([, value]) => (Array.isArray(value) ? value : [value]))
    .filter((child) => typeof child?.type === "string");
}

// Whether TypeScript erases the statement: the whole statement is marked
// as a type, or every name it imports or exports is.
function isTypeOnly(node) {
  if (node.importKind === "type" || node.exportKind === "type") return true;
  const names = node.specifiers ?? [];
  return (
    names.length > 0 &&
    names.every((name) => (name.importKind ?? name.exportKind) === "type")
  );
}

// The module a node imports, if it imports one.
function importOf(node) {
  const line = node.loc?.start.line;
  if (node.type === "CallExpression" && node.callee.type === "Import") {
    const specifier = node.arguments[0]?.value;
    return specifier ? { specifier, typeOnly: false, line } : null;
  }
  if (node.source?.value)
    return { specifier: node.source.value, typeOnly: isTypeOnly(node), line };
  if (node.type !== "TSImportType") return null;
  const specifier = node.argument.value ?? node.argument.literal?.value;
  return { specifier, typeOnly: true, line };
}

// Every module specifier in the file, with whether it is erased at runtime.
function imports(file) {
  const ast = parse(readFileSync(file, "utf8"), {
    sourceType: "module",
    plugins: ["typescript", "jsx"],
  });
  const found = [];
  const pending = [ast.program];
  while (pending.length) {
    const node = pending.pop();
    const imported = importOf(node);
    if (imported) found.push(imported);
    pending.push(...children(node));
  }
  return found;
}

// The repository path a specifier points at, or null for a package.
function resolve(file, specifier) {
  if (specifier.startsWith("@shared/"))
    return SHARED + specifier.slice("@shared/".length);
  if (specifier.startsWith("@/")) return `src/${specifier.slice(2)}`;
  if (!specifier.startsWith(".")) return null;
  return normalize(join(dirname(file), specifier));
}

function problem(file, { specifier, typeOnly }) {
  const target = resolve(file, specifier);
  if (!target || ALLOWED.has(`${file} -> ${target}`)) return null;
  const fromRenderer = file.startsWith("src/");
  if (
    fromRenderer &&
    target.startsWith("electron/") &&
    !specifier.startsWith("@shared/")
  )
    return `imports ${specifier}; use @shared/ for main-process code`;
  if (!fromRenderer && !typeOnly && !target.startsWith(SHARED))
    return `imports ${specifier} at runtime from outside electron/shared`;
  return null;
}

let failures = 0;
for (const file of sourceFiles()) {
  for (const entry of imports(file)) {
    const message = problem(file, entry);
    if (!message) continue;
    failures++;
    console.error(`${file}:${entry.line} ${message}`);
  }
}
if (failures) {
  console.error(`\n${failures} import(s) cross the renderer boundary.`);
  process.exit(1);
}
