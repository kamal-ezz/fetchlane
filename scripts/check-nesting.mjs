// Fails when code nests deeper than MAX_DEPTH.
//
// Depth counts from the body of a top-level function or method, which is 0.
// Each if/loop/try/switch and each nested function or callback adds 1; an
// `else if` chain counts once, and JSX layout does not count. So a guard
// inside a loop (`for` → `if`) is depth 2, and one more level is too deep.
//
// Usage: node scripts/check-nesting.mjs [files...]  (default: tracked sources)
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parse } from "@babel/parser";

const MAX_DEPTH = 2;
const SOURCES = /^(electron|src|scripts|e2e)\/.*\.(ts|tsx|mjs)$|^[^/]+\.ts$/;
const TESTS = /(^|\/)test\/|\.(test|e2e)\.|\.d\.ts$|smoke/;

const FUNCTIONS = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ObjectMethod",
  "ClassMethod",
  "ClassPrivateMethod",
]);
const BLOCKS = new Set([
  "IfStatement",
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "WhileStatement",
  "DoWhileStatement",
  "TryStatement",
  "SwitchStatement",
]);
const STATEMENTS = new Set([
  "ExpressionStatement",
  "ReturnStatement",
  "VariableDeclaration",
  "ThrowStatement",
  "ContinueStatement",
  "BreakStatement",
]);

function trackedSources() {
  // Tracked and new files, skipping ignored ones and ones deleted locally.
  const listed = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard"],
    { encoding: "utf8" },
  );
  return listed
    .split("\n")
    .filter((file) => SOURCES.test(file) && !TESTS.test(file))
    .filter((file) => existsSync(file));
}

// Whether a node adds a level, given the node that contains it.
function addsLevel(node, parent, depth) {
  if (FUNCTIONS.has(node.type)) return true;
  if (depth < 0 || !BLOCKS.has(node.type)) return false;
  const elseIf = parent?.type === "IfStatement" && parent.alternate === node;
  return !elseIf;
}

function children(node) {
  const found = [];
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc" || key.endsWith("Comments")) continue;
    const values = Array.isArray(value) ? value : [value];
    found.push(...values.filter((child) => typeof child?.type === "string"));
  }
  return found;
}

function parseFile(file) {
  try {
    return parse(readFileSync(file, "utf8"), {
      sourceType: "module",
      plugins: file.endsWith(".mjs") ? [] : ["typescript", "jsx"],
    });
  } catch (error) {
    throw new Error(`Could not parse ${file}: ${error.message}`);
  }
}

// Reports the first statement of each too-deep chain.
function tooDeep(file) {
  const ast = parseFile(file);
  const found = new Map();
  // Depth is -1 outside any function; the outermost function body is 0.
  const visit = (node, parent, { depth, chain }) => {
    const deeper = addsLevel(node, parent, depth);
    const ownDepth = deeper ? depth + 1 : depth;
    const ownChain = deeper ? [...chain, node] : chain;
    const key = chain.map((item) => item.start).join(">");
    // A loop header such as `const item of` is not inside the loop.
    const loopHeader =
      node.type === "VariableDeclaration" &&
      (parent.left === node ||
        (parent.type === "ForStatement" && parent.init === node));
    if (
      STATEMENTS.has(node.type) &&
      !loopHeader &&
      depth > MAX_DEPTH &&
      !found.has(key)
    )
      found.set(key, { line: node.loc.start.line, depth });
    const nesting = { depth: ownDepth, chain: ownChain };
    for (const child of children(node)) visit(child, node, nesting);
  };
  visit(ast.program, null, { depth: -1, chain: [] });
  return [...found.values()];
}

const files = process.argv.slice(2);
let failures = 0;
for (const file of files.length ? files : trackedSources()) {
  for (const { line, depth } of tooDeep(file)) {
    failures++;
    console.error(`${file}:${line} nests ${depth} deep (max ${MAX_DEPTH})`);
  }
}
if (failures) {
  console.error(`\n${failures} spot(s) nest deeper than ${MAX_DEPTH}.`);
  process.exit(1);
}
