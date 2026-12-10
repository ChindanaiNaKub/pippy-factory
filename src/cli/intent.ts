import {
  buildIntent,
  intentPrompt,
  parseIntent,
  shortDigest,
  verifyIntent,
} from '../core/index.js';
import { pippyPaths, readJson, treeDigest, writeJson } from '../shell/index.js';
import { readVerifiedSpec } from './project.js';
import { collectFindings } from './scan.js';

export interface IntentOptions {
  readonly yes: boolean;
  readonly no: boolean;
  readonly json: boolean;
}

export interface IntentOutcome {
  readonly code: number;
  readonly lines: readonly string[];
  readonly errors: readonly string[];
  readonly payload: unknown;
}

/**
 * The plain-English check a person answers before a change leaves the factory.
 * Reading it prints the question; answering records the answer against the spec
 * it was asked for, so a later re-lock asks again instead of trusting an old yes.
 * The Ship question also names every ledger decision still open, so a person
 * confirming intent sees what they are accepting or leaving undecided.
 */
export function intent(root: string, options: IntentOptions): IntentOutcome {
  if (options.yes && options.no) {
    return { code: 1, lines: [], errors: ['choose --yes or --no, not both'], payload: { verdict: 'error' } };
  }

  const paths = pippyPaths(root);
  const read = readVerifiedSpec(paths);
  if ('error' in read) return failure(read.error, read.code);

  const prompt = intentPrompt(read.spec.layers.kind);
  const digest = shortDigest(read.digest);
  const recorded = parseIntent(readJson(paths.intent));
  const collected = collectFindings(root, { diff: false, staged: false, base: undefined });
  const open = 'error' in collected ? [] : collected.facts.open;
  const openLines = open.map((decision) => {
    const voice = decision.decision === 'ask' && decision.reason !== '' ? ` · asked: ${decision.reason}` : '';
    return `  open decision ${decision.finding.path}:${decision.finding.line} ${decision.finding.rule} · ${decision.finding.message}${voice}`;
  });
  const openPayload = open.map((decision) => ({
    fingerprint: decision.fingerprint,
    path: decision.finding.path,
    line: decision.finding.line,
    rule: decision.finding.rule,
    message: decision.finding.message,
    decision: decision.decision ?? 'undecided',
    reason: decision.reason,
  }));

  if (!options.yes && !options.no) {
    const verification = verifyIntent(recorded, read.digest, prompt, treeDigest(root));
    const status = verification.confirmed ? 'confirmed' : verification.answer === 'no' ? 'not confirmed' : 'unverified';
    return {
      code: 0,
      lines: [
        `pippy intent · ${status} · spec sha256 ${digest}`,
        `  ${prompt.question}`,
        ...openLines,
        `  answer with pippy intent --yes or pippy intent --no`,
      ],
      errors: [],
      payload: {
        verdict: status,
        question: prompt.question,
        answer: verification.answer,
        confirmed: verification.confirmed,
        reason: verification.reason,
        spec: digest,
        openDecisions: openPayload,
      },
    };
  }

  const answer = options.yes ? 'yes' : 'no';
  writeJson(paths.intent, buildIntent(read.digest, prompt, answer, treeDigest(root)));
  return {
    code: options.yes ? 0 : 2,
    lines: [
      options.yes
        ? `pippy intent · confirmed · spec sha256 ${digest}`
        : `pippy intent · not confirmed · spec sha256 ${digest}`,
      `  ${prompt.question}`,
      ...openLines,
    ],
    errors: [],
    payload: { verdict: options.yes ? 'confirmed' : 'not confirmed', question: prompt.question, answer, spec: digest, openDecisions: openPayload },
  };
}

function failure(error: string, code: number): IntentOutcome {
  return { code, lines: [], errors: [error], payload: { verdict: 'error', error } };
}
