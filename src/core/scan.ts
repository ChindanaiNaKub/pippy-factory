import { checkBoundaries } from './boundaries.js';
import { checkCognitive } from './cognitive.js';
import { checkDebt } from './debt.js';
import type { DiffScope } from './diff.js';
import { checkEscapes } from './escapes.js';
import { countFindings, DEFAULT_STOPPING_RULES, dedupeFindings, sortFindings, type Finding, type FindingCounts } from './findings.js';
import { extractImports, isCodeFile, languageOf } from './imports.js';
import { detectLayers, type LayerModel, type SourceFile } from './layers.js';
import { lexSource } from './lexer.js';
import { checkPurity } from './purity.js';
import { checkSlop } from './slop.js';
import type { PathAlias } from './resolve.js';

export interface ProjectSource {
  readonly path: string;
  readonly content: string;
}

export interface ScanReport {
  readonly findings: readonly Finding[];
  readonly counts: FindingCounts;
  readonly files: number;
  readonly layers: LayerModel;
}

/** A scanned file read the same way the brief reads it, so both agree on layers. */
export function sourceFileOf(path: string, content: string): SourceFile {
  return {
    path,
    language: languageOf(path),
    imports: extractImports(path, content),
    lines: content.length === 0 ? 0 : content.split('\n').length,
  };
}

export function detectLayersOf(sources: readonly ProjectSource[]): LayerModel {
  const files = sources
    .filter((source) => isCodeFile(source.path))
    .map((source) => sourceFileOf(source.path, source.content));
  return detectLayers(files);
}

/**
 * Every sensor in one pass over the same lexed sources. Pure: the caller reads
 * the files and hands in their text, so a scan can be replayed from a fixture.
 */
export function scanSources(
  sources: readonly ProjectSource[],
  model: LayerModel,
  aliases: readonly PathAlias[] = [],
  changed?: DiffScope,
  stops: readonly string[] = DEFAULT_STOPPING_RULES,
): ScanReport {
  const lexed = sources.map((source) => lexSource(source.path, source.content));
  const findings = dedupeFindings(
    sortFindings([
      ...checkBoundaries(lexed, model, aliases),
      ...checkPurity(lexed, model),
      ...checkEscapes(lexed),
      ...checkCognitive(lexed),
      ...checkSlop(lexed, aliases),
      ...checkDebt(lexed, aliases, changed),
    ]),
  );
  return { findings, counts: countFindings(findings, stops), files: sources.length, layers: model };
}
