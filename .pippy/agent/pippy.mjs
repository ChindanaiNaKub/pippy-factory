#!/usr/bin/env node
// pippy-factory: the one command every agent config calls.
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const args = process.argv.slice(2);

function fromPackage() {
  try {
    const require = createRequire(join(root, "package.json"));
    const entry = require.resolve("pippy-factory");
    const cli = join(dirname(entry), "cli", "main.js");
    return existsSync(cli) ? { command: process.execPath, pre: [cli] } : undefined;
  } catch {
    return undefined;
  }
}

function fromPath() {
  const names = process.platform === "win32" ? ["pippy.cmd", "pippy.exe", "pippy"] : ["pippy"];
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    for (const name of names) {
      const candidate = join(dir, name);
      if (dir.length > 0 && existsSync(candidate)) return { command: candidate, pre: [] };
    }
  }
  return undefined;
}

function fromRecord() {
  try {
    const value = readFileSync(join(here, "cli-path"), "utf8").trim();
    return value.length > 0 && existsSync(value) ? { command: process.execPath, pre: [value] } : undefined;
  } catch {
    return undefined;
  }
}

// The recorded path is last: a moved checkout still finds the package or PATH first.
const found = fromPackage() ?? fromPath() ?? fromRecord();
if (found === undefined) {
  process.stderr.write("pippy: no pippy CLI found; run pippy adapters in this project\n");
  process.exit(1);
}
const child = spawnSync(found.command, [...found.pre, ...args], { stdio: "inherit" });
if (child.error !== undefined) {
  process.stderr.write(`pippy: ${child.error.message}\n`);
  process.exit(1);
}
process.exit(child.status ?? 1);
