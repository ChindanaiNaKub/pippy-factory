import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { serializeState, type FactoryState } from '../core/index.js';

export const PIPPY_DIR = '.pippy';

export interface PippyPaths {
  readonly dir: string;
  readonly spec: string;
  readonly lock: string;
  readonly context: string;
  readonly state: string;
  readonly trace: string;
  readonly intent: string;
}

export function pippyPaths(root: string): PippyPaths {
  const dir = join(root, PIPPY_DIR);
  return {
    dir,
    spec: join(dir, 'spec.json'),
    lock: join(dir, 'spec.lock.json'),
    context: join(dir, 'context.json'),
    state: join(dir, 'state.json'),
    trace: join(dir, 'trace.jsonl'),
    intent: join(dir, 'intent.json'),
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

export function readText(path: string): string | undefined {
  if (!existsSync(path)) return undefined;
  try {
    return readFileSync(path, 'utf8');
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

/** The state file's bytes come from the core codec, so a simulation reads what a run writes. */
export function writeState(path: string, state: FactoryState): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, serializeState(state), 'utf8');
  renameSync(temporary, path);
}

/** One move per line, appended so the history survives a crash without a rewrite. */
export function appendLine(path: string, line: string): void {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${line}\n`, 'utf8');
}

/** Replaces the whole trace, for a restart that begins a new history. */
export function writeLines(path: string, lines: readonly string[]): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, lines.map((line) => `${line}\n`).join(''), 'utf8');
  renameSync(temporary, path);
}

export function ensurePippyDir(root: string): PippyPaths {
  const paths = pippyPaths(root);
  mkdirSync(paths.dir, { recursive: true });
  return paths;
}
