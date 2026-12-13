#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const version = pkg.version;

for (const file of ["manifest_gc.json", "manifest_ff.json"]) {
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  if (manifest.version !== version) {
    manifest.version = version;
    writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n", "utf8");
    console.log(`Synced ${file} version -> ${version}`);
  }
}
