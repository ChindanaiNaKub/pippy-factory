import { detectLayersOf, scanSources, type Finding, type ProjectSource, type ScanReport } from '../../src/core/index.js';

export function sourcesOf(files: Readonly<Record<string, string>>): ProjectSource[] {
  return Object.entries(files).map(([path, content]) => ({ path, content }));
}

export function scanOf(files: Readonly<Record<string, string>>): ScanReport {
  const sources = sourcesOf(files);
  return scanSources(sources, detectLayersOf(sources));
}

/** `rule@path:line`, sorted, so a test states exactly which rules fired where. */
export function rulesOf(findings: readonly Finding[]): string[] {
  return findings.map((entry) => `${entry.rule}@${entry.path}:${entry.line}`).sort();
}
