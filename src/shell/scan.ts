import { closeSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { extractImports, isCodeFile, languageOf, type Language, type SourceFile } from '../core/index.js';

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
  '.opencode',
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

export interface SourceText {
  readonly path: string;
  readonly content: string;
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
  const files: SourceFile[] = [];
  const { skippedDirectories, truncated } = walkSources(root, options, (path, content) => {
    const language: Language = languageOf(path);
    files.push({
      path,
      language,
      imports: extractImports(path, content),
      lines: content.length === 0 ? 0 : content.split('\n').length,
    });
  });
  return { root, files, skippedDirectories, truncated };
}

/** The same walk, keeping the text: the sensors need code to read, not just counts. */
export function readSourceTexts(root: string, options: ScanOptions = {}): SourceText[] {
  const sources: SourceText[] = [];
  walkSources(root, options, (path, content) => sources.push({ path, content }));
  return sources;
}

function walkSources(
  root: string,
  options: ScanOptions,
  onSource: (path: string, content: string) => void,
): { skippedDirectories: string[]; truncated: boolean } {
  const maxFiles = options.maxFiles ?? MAX_FILES;
  const maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
  const skippedDirectories: string[] = [];
  let count = 0;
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
      if (count >= maxFiles) {
        truncated = true;
        return;
      }
      const content = readSourceText(path, maxFileBytes);
      if (content === undefined) continue;
      count += 1;
      onSource(relative(root, path).split(sep).join('/'), content);
    }
  };

  walk(root);
  return { skippedDirectories, truncated };
}

function readSourceText(path: string, maxBytes: number): string | undefined {
  const descriptor = openSync(path, 'r');
  try {
    const size = Math.min(statSync(path).size, maxBytes);
    const buffer = Buffer.alloc(size);
    readSync(descriptor, buffer, 0, size, 0);
    if (buffer.includes(0)) return undefined;
    return buffer.toString('utf8');
  } finally {
    closeSync(descriptor);
  }
}
