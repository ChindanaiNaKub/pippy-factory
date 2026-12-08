/** The word our files carry, so a second run recognises its own work and removal knows what is safe to delete. */
export const MARKER = 'pippy-factory';

/** The one relative command every agent config calls, so it survives a moved checkout or a fresh clone. */
export const LAUNCHER_PATH = '.pippy/agent/pippy.mjs';

/** The machine-specific fallback, recorded by the adapters and never committed. */
export const CLI_PATH_FILE = '.pippy/agent/cli-path';

/** The arguments after `node` that every config carries. */
export function launcherArgs(...args: string[]): string[] {
  return [LAUNCHER_PATH, ...args];
}

/** The whole shell command an agent config carries. */
export function launcherCommand(...args: string[]): string {
  return `node ${launcherArgs(...args).join(' ')}`;
}

/**
 * The generated launcher. It resolves the built CLI at run time in this order:
 * the project's installed package, `pippy` on PATH, then the recorded path. The
 * recorded path is last because it belongs to one machine, while the other two
 * travel with the checkout. It is generated text, not a module of this project,
 * so agent configs can call it before pippy is on PATH.
 */
export function launcherSource(): string {
  return [
    '#!/usr/bin/env node',
    `// ${MARKER}: the one command every agent config calls.`,
    'import { existsSync, readFileSync } from "node:fs";',
    'import { spawnSync } from "node:child_process";',
    'import { createRequire } from "node:module";',
    'import { delimiter, dirname, join, resolve } from "node:path";',
    'import { fileURLToPath } from "node:url";',
    '',
    'const here = dirname(fileURLToPath(import.meta.url));',
    'const root = resolve(here, "..", "..");',
    'const args = process.argv.slice(2);',
    '',
    'function fromPackage() {',
    '  try {',
    '    const require = createRequire(join(root, "package.json"));',
    '    const entry = require.resolve("pippy-factory");',
    '    const cli = join(dirname(entry), "cli", "main.js");',
    '    return existsSync(cli) ? { command: process.execPath, pre: [cli] } : undefined;',
    '  } catch {',
    '    return undefined;',
    '  }',
    '}',
    '',
    'function fromPath() {',
    '  const names = process.platform === "win32" ? ["pippy.cmd", "pippy.exe", "pippy"] : ["pippy"];',
    '  for (const dir of (process.env.PATH ?? "").split(delimiter)) {',
    '    for (const name of names) {',
    '      const candidate = join(dir, name);',
    '      if (dir.length > 0 && existsSync(candidate)) return { command: candidate, pre: [] };',
    '    }',
    '  }',
    '  return undefined;',
    '}',
    '',
    'function fromRecord() {',
    '  try {',
    '    const value = readFileSync(join(here, "cli-path"), "utf8").trim();',
    '    return value.length > 0 && existsSync(value) ? { command: process.execPath, pre: [value] } : undefined;',
    '  } catch {',
    '    return undefined;',
    '  }',
    '}',
    '',
    '// The recorded path is last: a moved checkout still finds the package or PATH first.',
    'const found = fromPackage() ?? fromPath() ?? fromRecord();',
    'if (found === undefined) {',
    '  process.stderr.write("pippy: no pippy CLI found; run pippy adapters in this project\\n");',
    '  process.exit(1);',
    '}',
    'const child = spawnSync(found.command, [...found.pre, ...args], { stdio: "inherit" });',
    'if (child.error !== undefined) {',
    '  process.stderr.write(`pippy: ${child.error.message}\\n`);',
    '  process.exit(1);',
    '}',
    'process.exit(child.status ?? 1);',
    '',
  ].join('\n');
}
