import {
  checkTamper,
  detectLayersOf,
  mergeScopes,
  parseDiffEdits,
  parseUnifiedDiff,
  scanSources,
  scanVerdict,
  wholeFiles,
  withinScope,
  type Finding,
  type GateEvidence,
  type LayerModel,
  type ScanVerdict,
} from '../core/index.js';
import { readSourceTexts, readWorkingDiff } from '../shell/index.js';

export interface ScanRequest {
  readonly diff: boolean;
  readonly staged: boolean;
  readonly base: string | undefined;
}

export interface ScanFacts {
  readonly findings: readonly Finding[];
  readonly files: number;
  readonly layers: LayerModel;
  readonly evidence: GateEvidence;
  readonly verdict: ScanVerdict;
}

export type ScanCollection = { readonly facts: ScanFacts } | { readonly error: string };

/**
 * Every sensor in one place, on the whole project or on the lines a change
 * touched. `pippy scan`, `pippy glance` and `pippy watch` all read from here, so
 * the card can never disagree with the gate it summarises.
 */
export function collectFindings(root: string, request: ScanRequest): ScanCollection {
  const { sources, unreadable, truncated } = readSourceTexts(root);
  const layers = detectLayersOf(sources);
  const report = scanSources(sources, layers);
  const evidence: GateEvidence = { count: sources.length, skipped: unreadable, capped: truncated };

  if (!request.diff && !request.staged && request.base === undefined) {
    return { facts: { findings: report.findings, files: sources.length, layers, evidence, verdict: scanVerdict(report.findings, evidence) } };
  }

  const working = readWorkingDiff(root, {
    ...(request.staged ? { staged: true } : {}),
    ...(request.base !== undefined ? { base: request.base } : {}),
  });
  if (working === undefined) return { error: '--diff needs a git repository with at least one commit' };

  const untracked =
    request.base === undefined && !request.staged
      ? sources
          .filter((source) => working.untracked.includes(source.path))
          .map((source) => ({
            path: source.path,
            lines: source.content.length === 0 ? 0 : source.content.split('\n').length,
          }))
      : [];
  const scope = mergeScopes(parseUnifiedDiff(working.text), wholeFiles(untracked));
  // Tamper is about the diff itself - a changed spec, a deleted test - so it is not scope-filtered.
  const findings = [...withinScope(report.findings, scope), ...checkTamper(parseDiffEdits(working.text))];
  return { facts: { findings, files: sources.length, layers, evidence, verdict: scanVerdict(findings, evidence) } };
}
