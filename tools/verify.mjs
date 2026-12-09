#!/usr/bin/env node
/**
 * The checks a syntax check alone cannot make. Run from the repo root:
 *
 *   node tools/verify.mjs
 *
 * Reads files and never writes any. Does NOT replace trying it in a running world.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const filesIn = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? filesIn(full) : [full];
});

let bad = 0;
const fail = (msg) => { console.log("FAIL  " + msg); bad++; };
const ok = (msg) => console.log("ok    " + msg);

const scripts = filesIn("scripts").filter(f => f.endsWith(".mjs"));

/* 1. Every script parses. */
for (const file of scripts) {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (result.status !== 0) fail(`${file} does not parse:\n${result.stderr}`);
}
ok(`${scripts.length} scripts parse`);

/* 2. Every relative import points at a file, and the graph has no cycle. */
const graph = {};
for (const file of scripts) {
  const src = fs.readFileSync(file, "utf8");
  graph[file] = [...src.matchAll(/(?:from|import)\s+"(\.\.?\/[\w./-]+\.mjs)"/g)]
    .map(m => path.normalize(path.join(path.dirname(file), m[1])));
}
const state = {};
const walk = (node, stack) => {
  if (state[node] === "done") return;
  if (state[node] === "open") return fail(`import cycle: ${[...stack, node].join(" -> ")}`);
  state[node] = "open";
  for (const dep of graph[node] ?? []) {
    if (!graph[dep]) fail(`${node} imports missing file ${dep}`);
    else walk(dep, [...stack, node]);
  }
  state[node] = "done";
};
for (const node of Object.keys(graph)) walk(node, []);
ok("imports resolve, no cycles");

/* 3. module.json parses and its scripts exist. */
const manifest = JSON.parse(fs.readFileSync("module.json", "utf8"));
for (const file of manifest.esmodules ?? []) {
  if (!fs.existsSync(file)) fail(`module.json lists ${file}, which does not exist`);
}
ok("module.json parses, esmodules exist");

/* 4. Every automation file is on the list. One dropped into the folder and never
      imported in index.mjs would simply never run, and nothing would say so. */
const AUTOMATIONS = path.join("scripts", "automations");
const listed = new Set(graph[path.join(AUTOMATIONS, "index.mjs")] ?? []);
for (const file of fs.readdirSync(AUTOMATIONS)) {
  if (!file.endsWith(".mjs") || file === "index.mjs") continue;
  if (!listed.has(path.join(AUTOMATIONS, file))) fail(`${file} is not imported in automations/index.mjs`);
}
ok("every automation file is listed");

/* 5. The list itself: loaded for real (automations touch Foundry only inside their
      functions, never at import), every entry with the shape registry.mjs expects. */
const { default: list } = await import(pathToFileURL(path.resolve(AUTOMATIONS, "index.mjs")).href);
const ids = new Set();
for (const automation of list) {
  const id = automation?.id;
  if (typeof id !== "string" || !/^[a-z][A-Za-z0-9]*$/.test(id)) fail(`an automation has no camelCase id: ${id}`);
  else if (ids.has(id)) fail(`two automations share the id ${id}`);
  ids.add(id);
  if (typeof automation?.name !== "string" || !automation.name) fail(`${id}: no name`);
  if (typeof automation?.hint !== "string") fail(`${id}: no hint`);
  if (typeof automation?.register !== "function") fail(`${id}: no register()`);
}
ok(`${list.length} automation(s) well-formed`);

console.log(bad ? `\n${bad} check(s) failed` : "\nall checks passed");
process.exit(bad ? 1 : 0);
