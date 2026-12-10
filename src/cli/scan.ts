import {
  checkTamper,
  effectiveStoppingRules,
  layersWithLocked,
  lineTextOf,
  mergeScopes,
  openDecisions,
  parseDiffEdits,
  parseLayerProfile,
  parseReviewLedger,
  quietAcceptedFindings,
  parseUnifiedDiff,
  resolveLayers,
  scanSources,
  scanVerdict,
  sourceFileOf,
  wholeFiles,
  withinScope,
  type Finding,
  type GateEvidence,
  type LayerModel,
  type OpenDecision,
  type ReviewRecord,
  type ScanVerdict,
} from '../core/index.js';
import { pippyPaths, readJson, readPathAliases, readSourceTexts, readText, readWorkingDiff } from '../shell/index.js';
import { readVerifiedSpec } from './project.js';

export interface ScanRequest {
  readonly diff: boolean;
  readonly staged: boolean;
  readonly base: string | undefined;
  /** Restore the pre-advice answer: every historically blocking rule stops. */
  readonly strict?: boolean;
}

export interface ScanFacts {
  readonly findings: readonly Finding[];
  readonly files: number;
  readonly layers: LayerModel;
  readonly evidence: GateEvidence;
  readonly verdict: ScanVerdict;
  /** The stopping policy this scan ran under, from .pippy/review.json or --strict. */
  readonly stops: readonly string[];
  /** Every decision in .pippy/review.jsonl, in the order it was made. */
  readonly records: readonly ReviewRecord[];
  /** Findings still waiting on a person's decision, accepted ones already quieted out. */
  readonly open: readonly OpenDecision[];
  /** The flagged line's own text, for fingerprinting a finding by what it says. */
  readonly textAt: (path: string, line: number) => string | undefined;
}

/**
 * The stopping policy in force: --strict, else the project's review.json,
 * else the secret-only default. A profile declared in .pippy/layers.json is
 * the project choosing enforcement for its boundary edges, so those stop too;
 * a merely recommended profile stays advisory until policy names the rule.
 */
export function stoppingRulesFor(root: string, strict = false): readonly string[] {
  const stops = effectiveStoppingRules(readJson(pippyPaths(root).review), strict);
  if (strict || stops.includes('boundary/import')) return stops;
  return parseLayerProfile(readJson(pippyPaths(root).layers)) === undefined ? stops : [...stops, 'boundary/import'];
}

export type ScanCollection = { readonly facts: ScanFacts } | { readonly error: string };

/**
 * Every sensor in one place, on the whole project or on the lines a change
 * touched. `pippy scan`, `pippy glance` and `pippy watch` all read from here, so
 * the card can never disagree with the gate it summarises.
 */
export function collectFindings(root: string, request: ScanRequest): ScanCollection {
  const { sources, unreadable, truncated } = readSourceTexts(root);
  const textAt = lineTextOf(sources);
  // The ledger is the project's declared exceptions: accepted findings are
  // quieted here, once, so scan, glance, studio and the hooks all agree.
  const ledgerText = readText(pippyPaths(root).reviewLedger);
  const records = ledgerText === undefined ? [] : parseReviewLedger(ledgerText);
  if (records === undefined) return { error: '.pippy/review.jsonl is not a decision ledger; fix or remove the malformed line' };
  const quiet = (findings: readonly Finding[]): Finding[] => quietAcceptedFindings(findings, records, textAt);
  const factsOf = (findings: Finding[]): ScanFacts => ({
    findings,
    files: sources.length,
    layers,
    evidence,
    verdict: scanVerdict(findings, evidence, stops),
    stops,
    records,
    open: openDecisions(findings, records, textAt),
    textAt,
  });
  // A verified locked spec pins the layer model; without one, a declared profile wins over the recommendation.
  const locked = readVerifiedSpec(pippyPaths(root));
  const declared = readJson(pippyPaths(root).layers);
  const layers =
    'error' in locked
      ? resolveLayers(declared, sources.map((source) => sourceFileOf(source.path, source.content))).model
      : layersWithLocked(locked.spec.layers, sources.map((source) => sourceFileOf(source.path, source.content)));
  const aliases = readPathAliases(root);
  const stops = stoppingRulesFor(root, request.strict === true);
  const evidence: GateEvidence = { count: sources.length, skipped: unreadable, capped: truncated };

  if (!request.diff && !request.staged && request.base === undefined) {
    const report = scanSources(sources, layers, aliases, undefined, stops);
    return { facts: factsOf(quiet(report.findings)) };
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
  // The changed scope is also what the untested-module sensor reads: it asks
  // which modules this change touched, not which exist.
  const report = scanSources(sources, layers, aliases, scope, stops);
  // Tamper is about the diff itself - a changed spec, a deleted test - so it is not scope-filtered.
  const findings = quiet([...withinScope(report.findings, scope), ...checkTamper(parseDiffEdits(working.text))]);
  return { facts: factsOf(findings) };
}
