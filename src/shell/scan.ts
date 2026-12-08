import { openSync, readSync, closeSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { extractImports, isCodeFile, type Language, languageOf, type SourceFile } from '../core/index.js';

export const SKIPPED_DIRECTORIES = new Set([
  '.git',
  '.pippy',
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  '.venv',
  'venv',
  '__pycache__',
  'target',
  'vendor',
  '.next',
  '.nuxt',
  '.cache',
  '.idea',
  '.infinitary-artifacts',
]);

const MAX_FILE_BYTES = 512 * 1024;
const MAX_FILES = 20_000;

export interface ScanResult {
  readonly root: string;
  readonly files: readonly SourceFile[];
  readonly skippedDirectories: readonly string[];
  readonly truncated: boolean;
}

export interface ScanOptions {
  readonly maxFiles?: number;
  readonly maxFileBytes?: number;
}

/**
 * Reads the project tree once: paths, line counts and import specifiers.
 * Bounded in size so a huge repository cannot hang a factory step.
 */
export function scanProject(root: string, options: ScanOptions = {}): ScanResult {
  const maxFiles = options.maxFiles ?? MAX_FILES;
  const maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
  const files: SourceFile[] = [];
  const skippedDirectories: string[] = [];
  let truncated = false;

  const walk = (directory: string): void => {
    let entries: string[];
    try {
      entries = readdirSync(directory);
    } catch {
      return;
    }
    entries.sort();
    for (const entry of entries) {
      const path = join(directory, entry);
      let stats;
      try {
        stats = statSync(path);
      } catch {
        continue;
      }
      if (stats.isDirectory()) {
        if (SKIPPED_DIRECTORIES.has(entry)) {
          skippedDirectories.push(relative(root, path) || entry);
          continue;
        }
        walk(path);
        continue;
      }
      if (!stats.isFile() || !isCodeFile(entry)) continue;
      if (files.length >= maxFiles) {
        truncated = true;
        return;
      }
      const file = readSourceFile(root, path, maxFileBytes);
      if (file !== undefined) files.push(file);
    }
  };

  walk(root);
  return { root, files, skippedDirectories, truncated };
}

function readSourceFile(root: string, path: string, maxBytes: number): SourceFile | undefined {
  const descriptor = openSync(path, 'r');
  try {
    const size = Math.min(statSync(path).size, maxBytes);
    const buffer = Buffer.alloc(size);
    readSync(descriptor, buffer, 0, size, 0);
    if (buffer.includes(0)) return undefined;
    const content = buffer.toString('utf8');
    const language: Language = languageOf(path);
    return {
      path: relative(root, path).split(sep).join('/'),
      language,
      imports: extractImports(path, content),
      lines: content.length === 0 ? 0 : content.split('\n').length,
    };
  } finally {
    closeSync(descriptor);
  }
}
