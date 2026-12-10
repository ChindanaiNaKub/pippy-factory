import { sha256Hex, shortDigest } from './canonical.js';
import type { Finding } from './findings.js';
import type { ProjectSource } from './scan.js';

/** What a person decided about one finding: fix it, accept it as declared, or leave it open as a question. */
export type ReviewDecision = 'fixed' | 'accepted' | 'ask';

/**
 * One decision in `.pippy/review.jsonl`, appended in the order it was made.
 * The fingerprint names the finding by its rule, its path and a short hash
 * of the flagged line's text, never its line number, so moving the line
 * keeps the decision and editing the line asks again. `at` is stamped by
 * the shell that records it; Core never reads a clock.
 */
export interface ReviewRecord {
  readonly fingerprint: string;
  readonly rule: string;
  readonly path: string;
  readonly decision: ReviewDecision;
  readonly reason: string;
  readonly at?: string;
}

/** A finding still waiting on a person, with the latest word on it if there is one. */
export interface OpenDecision {
  readonly finding: Finding;
  readonly fingerprint: string;
  readonly decision: ReviewDecision | undefined;
  readonly reason: string;
}

export const REVIEW_DECISIONS: readonly ReviewDecision[] = ['fixed', 'accepted', 'ask'];

/** The stable name of one finding: rule, path and a short hash of the flagged line. */
export function fingerprintOf(rule: string, path: string, lineText: string): string {
  return `${rule}|${path}|${shortDigest(sha256Hex(lineText), 8)}`;
}

/**
 * The fingerprint of one finding. The flagged line's own text is what gets
 * hashed; the message is only the fallback for a finding whose source text
 * is no longer at hand, so a decision made from a listing still names it.
 */
export function findingFingerprint(finding: Finding, lineText?: string): string {
  return fingerprintOf(finding.rule, finding.path, lineText ?? finding.message);
}

/** Reads one line of one source by its 1-based number, for fingerprinting. */
export function lineTextOf(sources: readonly ProjectSource[]): (path: string, line: number) => string | undefined {
  const byPath = new Map(sources.map((source) => [source.path, source.content.split('\n')]));
  return (path, line) => byPath.get(path)?.[line - 1];
}

export function recordForFinding(
  finding: Finding,
  lineText: string | undefined,
  decision: ReviewDecision,
  reason: string,
  at?: string,
): ReviewRecord {
  return {
    fingerprint: findingFingerprint(finding, lineText),
    rule: finding.rule,
    path: finding.path,
    decision,
    reason,
    ...(at === undefined ? {} : { at }),
  };
}

export function isReviewRecord(value: unknown): value is ReviewRecord {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record['fingerprint'] === 'string' &&
    record['fingerprint'].length > 0 &&
    typeof record['rule'] === 'string' &&
    typeof record['path'] === 'string' &&
    typeof record['decision'] === 'string' &&
    REVIEW_DECISIONS.includes(record['decision'] as ReviewDecision) &&
    typeof record['reason'] === 'string' &&
    (record['at'] === undefined || typeof record['at'] === 'string')
  );
}

/** One record per line, so appending a decision never rewrites the ledger. */
export function formatReviewLedger(records: readonly ReviewRecord[]): string {
  return records.map((record) => JSON.stringify(record)).join('\n');
}

/**
 * The ledger as records, or undefined when any line is not one, so a
 * hand-edited or torn ledger stops the reader instead of being half-trusted.
 */
export function parseReviewLedger(text: string): ReviewRecord[] | undefined {
  const records: ReviewRecord[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let value: unknown;
    try {
      value = JSON.parse(trimmed) as unknown;
    } catch {
      return undefined;
    }
    if (!isReviewRecord(value)) return undefined;
    records.push(value);
  }
  return records;
}

/** The newest word on each fingerprint; a later decision replaces an earlier one. */
export function latestDecisions(records: readonly ReviewRecord[]): ReadonlyMap<string, ReviewRecord> {
  const latest = new Map<string, ReviewRecord>();
  for (const record of records) latest.set(record.fingerprint, record);
  return latest;
}

/**
 * Findings a person has accepted, removed. An accepted reason is the
 * project's declared exception, so the sensor stops repeating itself about
 * that exact line. A `fixed` record does not quiet anything: it claims the
 * line was fixed, and until the line actually changes the sensor reports
 * what is there, not what was claimed.
 */
export function quietAcceptedFindings(
  findings: readonly Finding[],
  records: readonly ReviewRecord[],
  textAt: (path: string, line: number) => string | undefined,
): Finding[] {
  const latest = latestDecisions(records);
  return findings.filter((finding) => latest.get(findingFingerprint(finding, textAt(finding.path, finding.line)))?.decision !== 'accepted');
}

/** Findings no standing decision has closed: never decided, or latest word `ask`. */
export function openDecisions(
  findings: readonly Finding[],
  records: readonly ReviewRecord[],
  textAt: (path: string, line: number) => string | undefined,
): OpenDecision[] {
  const latest = latestDecisions(records);
  const open: OpenDecision[] = [];
  for (const finding of findings) {
    const fingerprint = findingFingerprint(finding, textAt(finding.path, finding.line));
    const record = latest.get(fingerprint);
    if (record?.decision === 'accepted' || record?.decision === 'fixed') continue;
    open.push({ finding, fingerprint, decision: record?.decision, reason: record?.reason ?? '' });
  }
  return open;
}
