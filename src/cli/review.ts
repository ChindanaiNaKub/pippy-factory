import {
  findingFingerprint,
  recordForFinding,
  ruleVoice,
  type Finding,
  type OpenDecision,
  type ReviewDecision,
  type ReviewRecord,
} from '../core/index.js';
import { appendLine, pippyPaths } from '../shell/index.js';
import { collectFindings, type ScanFacts } from './scan.js';

export interface ReviewOptions {
  readonly decision: ReviewDecision | undefined;
  /** Two decision flags at once is an error the caller names, not a guess. */
  readonly conflicting: boolean;
  readonly reason: string | undefined;
  readonly index: number | undefined;
  readonly fingerprint: string | undefined;
  readonly rule: string | undefined;
  readonly path: string | undefined;
  readonly line: number | undefined;
  readonly json: boolean;
}

export interface ReviewOutcome {
  readonly code: number;
  readonly lines: readonly string[];
  readonly errors: readonly string[];
  readonly payload: unknown;
}

/**
 * The decision ledger a person works through: `pippy review` lists what is
 * still open, and with --fixed, --accept or --ask plus a finding and a
 * --reason it appends that person's word to `.pippy/review.jsonl`. A finding
 * is named by its number in the open list, its fingerprint, or its rule,
 * path and line. Accepting declares an exception in that person's own
 * reason, and later scans stop repeating that finding.
 */
export function review(root: string, options: ReviewOptions): ReviewOutcome {
  if (options.conflicting) {
    return failure('choose one of --fixed, --accept or --ask, not several', 1);
  }
  const collected = collectFindings(root, { diff: false, staged: false, base: undefined });
  if ('error' in collected) return failure(collected.error, 1);
  const { facts } = collected;

  if (options.decision === undefined) {
    const lines = [
      `pippy review · ${facts.open.length} open decision${facts.open.length === 1 ? '' : 's'} · ${facts.records.length} recorded`,
    ];
    facts.open.forEach((decision, index) => {
      const voice = ruleVoice(decision.finding.rule);
      const held = decision.decision === 'ask' && decision.reason !== '' ? ` · asked: ${decision.reason}` : '';
      lines.push(
        `  ${index + 1}. ${decision.finding.path}:${decision.finding.line} ${decision.finding.rule} · ${decision.finding.message} · why: ${voice.why} · ask: ${voice.ask}${held}`,
      );
    });
    if (facts.open.length > 0) {
      lines.push('  decide with pippy review --accept|--fixed|--ask <number> --reason "<why>"');
    }
    return { code: 0, lines, errors: [], payload: { open: facts.open, records: facts.records } };
  }

  const reason = (options.reason ?? '').trim();
  if (options.decision === 'accepted' && reason === '') {
    return failure('accepting needs --reason "<why this exception is safe>"', 1);
  }
  const resolved = resolveTarget(facts, options, options.decision, reason);
  if ('error' in resolved) return failure(resolved.error, 1);

  appendLine(pippyPaths(root).reviewLedger, JSON.stringify(resolved.record));
  return {
    code: 0,
    lines: [
      `pippy review · recorded ${resolved.record.decision} · ${resolved.record.path} ${resolved.record.rule}`,
      `  ${resolved.record.fingerprint}${reason === '' ? '' : ` · ${reason}`}`,
    ],
    errors: [],
    payload: { recorded: resolved.record },
  };
}

type Resolved = { readonly record: ReviewRecord } | { readonly error: string };

/**
 * The record one decision makes. A finding named by number, rule or
 * fingerprint is fingerprinted from its flagged line's own text, so moving
 * the line keeps the decision and editing it asks again. A fingerprint with
 * no current finding still records, under the rule and path it names.
 */
function resolveTarget(
  facts: ScanFacts,
  options: ReviewOptions,
  decision: ReviewDecision,
  reason: string,
): Resolved {
  const of = (finding: Finding): Resolved => ({
    record: recordForFinding(finding, facts.textAt(finding.path, finding.line), decision, reason, new Date().toISOString()),
  });
  const byFingerprint = (fingerprint: string): Resolved | undefined => {
    const parsed = parseFingerprint(fingerprint);
    if (parsed === undefined) return undefined;
    // Only the exact fingerprint records against the current finding; a
    // changed hash means the flagged line changed, so the decision lands
    // on the fingerprint as given and the new line is asked about afresh.
    const finding = facts.findings.find(
      (entry) => findingFingerprint(entry, facts.textAt(entry.path, entry.line)) === fingerprint,
    );
    return finding === undefined
      ? { record: { fingerprint, rule: parsed.rule, path: parsed.path, decision, reason, at: new Date().toISOString() } }
      : of(finding);
  };

  if (options.index !== undefined) {
    const open: OpenDecision | undefined = facts.open[options.index - 1];
    return open === undefined
      ? { error: `no open decision ${options.index}; pippy review lists them` }
      : of(open.finding);
  }
  if (options.fingerprint !== undefined) {
    return byFingerprint(options.fingerprint) ?? {
      error: `not a fingerprint: ${options.fingerprint} · expected <rule>|<path>|<hash>`,
    };
  }
  if (options.rule !== undefined && options.path !== undefined) {
    const finding = facts.findings.find(
      (entry) =>
        entry.rule === options.rule &&
        entry.path === options.path &&
        (options.line === undefined || entry.line === options.line),
    );
    return finding === undefined
      ? { error: `no current finding ${options.rule} in ${options.path}; pippy review lists the open ones` }
      : of(finding);
  }
  return { error: 'name the finding by its open-list number, --fingerprint, or --rule and --path' };
}

function parseFingerprint(fingerprint: string): { readonly rule: string; readonly path: string } | undefined {
  const first = fingerprint.indexOf('|');
  const last = fingerprint.lastIndexOf('|');
  if (first <= 0 || last <= first || fingerprint.slice(last + 1).trim() === '') return undefined;
  return { rule: fingerprint.slice(0, first), path: fingerprint.slice(first + 1, last) };
}

function failure(error: string, code: number): ReviewOutcome {
  return { code, lines: [], errors: [error], payload: { verdict: 'error', error } };
}
