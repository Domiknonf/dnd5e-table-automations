#!/usr/bin/env node
/**
 * Compiles the compendium packs from their YAML source, for the release (the built
 * LevelDB folders are not in git):
 *
 *   npm install --no-save @foundryvtt/foundryvtt-cli
 *   node tools/build-packs.mjs
 *
 * packs/_source/<pack>/*.yml -> packs/<pack>/. Every pack in module.json needs a
 * folder of the same name under packs/_source.
 */
import fs from "node:fs";
import path from "node:path";
import { compilePack } from "@foundryvtt/foundryvtt-cli";

const manifest = JSON.parse(fs.readFileSync("module.json", "utf8"));
for (const pack of manifest.packs ?? []) {
  const src = path.join("packs", "_source", pack.name);
  if (!fs.existsSync(src)) throw new Error(`no source for pack ${pack.name} (${src})`);
  fs.rmSync(pack.path, { recursive: true, force: true });
  await compilePack(src, pack.path, { yaml: true, log: true });
}
