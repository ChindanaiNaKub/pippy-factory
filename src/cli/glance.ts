import {
  countFindings,
  glanceCard,
  intentPrompt,
  parseIntent,
  rankHotspots,
  shortDigest,
  verifyIntent,
  type Card,
} from '../core/index.js';
import { pippyPaths, readJson, treeDigest } from '../shell/index.js';
import { readFactoryState, readVerifiedSpec } from './project.js';
import { collectFindings, type ScanRequest } from './scan.js';

export interface GlanceOutcome {
  readonly code: number;
  readonly lines: readonly string[];
  readonly errors: readonly string[];
  readonly payload: unknown;
}

/**
 * The whole 2-second view of one project: the factory state, the intent a person
 * confirms, the three places to look first and the next move. Every part comes
 * from the same files the gates read, so the card adds a view and no new truth.
 */
export function glance(root: string, request: ScanRequest): GlanceOutcome {
  const paths = pippyPaths(root);
  const read = readVerifiedSpec(paths);
  if ('error' in read) return failure(read.error, read.code);

  const state = readFactoryState(paths);
  if ('error' in state) return failure(state.error, 1);

  const collected = collectFindings(root, request);
  if ('error' in collected) return failure(collected.error, 1);

  const { facts } = collected;
  const counts = countFindings(facts.findings, facts.stops);
  const prompt = intentPrompt(read.spec.layers.kind);
  const intent = verifyIntent(parseIntent(readJson(paths.intent)), read.digest, prompt, treeDigest(root));
  const digest = shortDigest(read.digest);
  const card: Card = glanceCard({
    state: state.state,
    counts,
    files: facts.files,
    findings: facts.findings,
    evidence: facts.evidence,
    invariants: read.spec.invariants.length,
    transitions: read.spec.transitions.length,
    specDigest: digest,
    intent,
    openDecisions: facts.open.length,
  });

  return {
    code: card.verdict === 'blocked' || card.verdict === 'refuse' ? 2 : 0,
    lines: card.chunks.map((chunk) => chunk.text),
    errors: [],
    payload: {
      verdict: card.verdict,
      blocking: counts.blocking,
      warnings: counts.warnings,
      stops: facts.stops,
      files: facts.files,
      spec: digest,
      intent: {
        answer: intent.answer,
        confirmed: intent.confirmed,
        question: prompt.question,
        reason: intent.reason,
      },
      chunks: card.chunks,
      openDecisions: facts.open.map((decision) => ({
        fingerprint: decision.fingerprint,
        path: decision.finding.path,
        line: decision.finding.line,
        rule: decision.finding.rule,
        message: decision.finding.message,
        decision: decision.decision ?? 'undecided',
        reason: decision.reason,
      })),
      hotspots: rankHotspots(facts.findings).map((hotspot) => ({
        rank: hotspot.rank,
        path: hotspot.finding.path,
        line: hotspot.finding.line,
        rule: hotspot.finding.rule,
        severity: hotspot.finding.severity,
        fix: hotspot.fix,
        why: hotspot.why,
        later: hotspot.later,
        horizon: hotspot.horizon,
        ask: hotspot.ask,
        goodExample: hotspot.goodExample,
        badExample: hotspot.badExample,
      })),
    },
  };
}

function failure(error: string, code: number): GlanceOutcome {
  return { code, lines: [], errors: [error], payload: { verdict: 'error', error } };
}
