import { closeSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { extractImports, isCodeFile, languageOf, type Language, type SourceFile } from '../core/index.js';

/** Tool and dependency folders, skipped wherever they appear. */
export const SKIPPED_DIRECTORIES = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.opencode',
  '.next',
  '.nuxt',
  '.cache',
  '.idea',
  '.infinitary-artifacts',
]);

/**
 * Output folders, skipped only at the project root. A source folder named
 * `build` deep in the tree is evidence, not output, so it stays scanned.
 */
export const ROOT_SKIPPED_DIRECTORIES = new Set(['.pippy', 'dist', 'build', 'out', 'coverage', 'target', 'vendor']);

const MAX_FILE_BYTES = 512 * 1024;
const MAX_FILES = 20_000;

export interface ScanResult {
  readonly root: string;
  readonly files: readonly SourceFile[];
  readonly skippedDirectories: readonly string[];
  readonly unreadable: readonly string[];
  readonly truncated: boolean;
}

export interface SourceText {
  readonly path: string;
  readonly content: string;
}

export interface SourceTexts {
  readonly sources: readonly SourceText[];
  readonly unreadable: readonly string[];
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
  const files: SourceFile[] = [];
  const { skippedDirectories, truncated, unreadable } = walkSources(root, options, (path, content) => {
    const language: Language = languageOf(path);
    files.push({
      path,
      language,
      imports: extractImports(path, content),
      lines: content.length === 0 ? 0 : content.split('\n').length,
    });
  });
  return { root, files, skippedDirectories, unreadable, truncated };
}

/** The same walk, keeping the text and the names of anything it could not read. */
export function readSourceTexts(root: string, options: ScanOptions = {}): SourceTexts {
  const sources: SourceText[] = [];
  const { unreadable, truncated } = walkSources(root, options, (path, content) => sources.push({ path, content }));
  return { sources, unreadable, truncated };
}

interface WalkResult {
  readonly skippedDirectories: string[];
  readonly unreadable: string[];
  readonly truncated: boolean;
}

function walkSources(
  root: string,
  options: ScanOptions,
  onSource: (path: string, content: string) => void,
): WalkResult {
  const maxFiles = options.maxFiles ?? MAX_FILES;
  const maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
  const skippedDirectories: string[] = [];
  const unreadable: string[] = [];
  let count = 0;
  let truncated = false;

  const walk = (directory: string, depth = 0): void => {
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
        if (SKIPPED_DIRECTORIES.has(entry) || (depth === 0 && ROOT_SKIPPED_DIRECTORIES.has(entry))) {
          skippedDirectories.push(relative(root, path) || entry);
          continue;
        }
        walk(path, depth + 1);
        continue;
      }
      if (!stats.isFile() || !isCodeFile(entry)) continue;
      if (count >= maxFiles) {
        truncated = true;
        return;
      }
      const content = readSourceText(path, maxFileBytes);
      const relativePath = relative(root, path).split(sep).join('/');
      if (content === undefined || stats.size > maxFileBytes) {
        unreadable.push(relativePath);
        continue;
      }
      count += 1;
      onSource(relativePath, content);
    }
  };

  walk(root);
  return { skippedDirectories, unreadable, truncated };
}

function readSourceText(path: string, maxBytes: number): string | undefined {
  let descriptor: number;
  try {
    descriptor = openSync(path, 'r');
  } catch {
    return undefined;
  }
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
