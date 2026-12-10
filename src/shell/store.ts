import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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
  readonly native: string;
  readonly review: string;
  readonly layers: string;
  readonly reviewLedger: string;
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
    native: join(dir, 'native.json'),
    review: join(dir, 'review.json'),
    layers: join(dir, 'layers.json'),
    reviewLedger: join(dir, 'review.jsonl'),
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

let temporaryCounter = 0;

/**
 * Publishes content through a per-writer temporary file, synced before the
 * rename and with the directory after it, so a crash leaves the old bytes
 * or the new bytes, durable ones either way.
 */
function durableWrite(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  temporaryCounter += 1;
  const temporary = `${path}.tmp-${process.pid}-${temporaryCounter}`;
  const descriptor = openSync(temporary, 'w');
  try {
    writeFileSync(descriptor, content, 'utf8');
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
  renameSync(temporary, path);
  syncDirectory(dirname(path));
}

function syncDirectory(directory: string): void {
  try {
    const descriptor = openSync(directory, 'r');
    try {
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
  } catch {
    return;
  }
}

/** Writes JSON through a temporary file so a crash never leaves a half spec. */
export function writeJson(path: string, value: unknown): void {
  durableWrite(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** The state file's bytes come from the core codec, so a simulation reads what a run writes. */
export function writeState(path: string, state: FactoryState): void {
  durableWrite(path, serializeState(state));
}

/** One move per line, appended and synced so the history survives a crash without a rewrite. */
export function appendLine(path: string, line: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const descriptor = openSync(path, 'a');
  try {
    writeFileSync(descriptor, `${line}\n`, 'utf8');
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

/** Replaces the whole trace, for a restart that begins a new history. */
export function writeLines(path: string, lines: readonly string[]): void {
  durableWrite(path, lines.map((line) => `${line}\n`).join(''));
}

export function ensurePippyDir(root: string): PippyPaths {
  const paths = pippyPaths(root);
  mkdirSync(paths.dir, { recursive: true });
  return paths;
}
