import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const PIPPY_DIR = '.pippy';

export interface PippyPaths {
  readonly dir: string;
  readonly spec: string;
  readonly lock: string;
  readonly context: string;
  readonly state: string;
}

export function pippyPaths(root: string): PippyPaths {
  const dir = join(root, PIPPY_DIR);
  return {
    dir,
    spec: join(dir, 'spec.json'),
    lock: join(dir, 'spec.lock.json'),
    context: join(dir, 'context.json'),
    state: join(dir, 'state.json'),
  };
}

export function readJson(path: string): unknown {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    return undefined;
  }
}

/** Writes JSON through a temporary file so a crash never leaves a half spec. */
export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  renameSync(temporary, path);
}

export function ensurePippyDir(root: string): PippyPaths {
  const paths = pippyPaths(root);
  mkdirSync(paths.dir, { recursive: true });
  return paths;
}
