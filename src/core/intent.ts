import type { LayerModelKind } from './layers.js';

export type IntentAnswer = 'yes' | 'no';

/** The one sentence a person must be able to say yes to, and the question that asks it. */
export interface IntentPrompt {
  readonly statement: string;
  readonly question: string;
}

/**
 * A person's answer to one plain-English question about one spec. The spec digest
 * is part of the record so an answer can never carry over to a re-locked spec.
 */
export interface IntentRecord {
  readonly schema: 'pippy.intent/v1';
  /** SHA-256 of the spec the question was asked about. */
  readonly spec: string;
  readonly question: string;
  readonly answer: IntentAnswer;
  /** Digest of the source tree the question was asked about; absent in older records. */
  readonly tree?: string;
}

export interface IntentVerification {
  /** True only for a recorded yes about this exact spec and this exact question. */
  readonly confirmed: boolean;
  readonly answer: IntentAnswer | 'unverified';
  readonly prompt: IntentPrompt;
  readonly reason: string;
}

/**
 * The question a person answers before a change leaves the factory. It is read
 * from the layer depth the project already uses, so it names the one rule that
 * matters for this project rather than a generic prompt.
 */
export function intentPrompt(kind: LayerModelKind): IntentPrompt {
  const statement =
    kind === 'clean-architecture'
      ? 'Inner layers import only inward, and entities keep the rules.'
      : 'Core stays pure, and the Shell keeps every side effect.';
  return { statement, question: `${statement} Is that still true of this change?` };
}

export function buildIntent(specDigest: string, prompt: IntentPrompt, answer: IntentAnswer, tree?: string): IntentRecord {
  return { schema: 'pippy.intent/v1', spec: specDigest, question: prompt.question, answer, ...(tree !== undefined ? { tree } : {}) };
}

export function parseIntent(value: unknown): IntentRecord | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  if (record['schema'] !== 'pippy.intent/v1') return undefined;
  const spec = record['spec'];
  const question = record['question'];
  const answer = record['answer'];
  if (typeof spec !== 'string' || spec.length === 0) return undefined;
  if (typeof question !== 'string' || question.length === 0) return undefined;
  if (answer !== 'yes' && answer !== 'no') return undefined;
  const tree = record['tree'];
  return { schema: 'pippy.intent/v1', spec, question, answer, ...(typeof tree === 'string' ? { tree } : {}) };
}

/**
 * Whether a recorded answer still covers the spec in front of us. An answer is
 * bound to the digest and the wording it was given for: a changed spec or a
 * changed question needs a fresh answer, and a no never counts as a yes.
 */
export function verifyIntent(
  record: IntentRecord | undefined,
  specDigest: string,
  prompt: IntentPrompt,
  treeDigest?: string,
): IntentVerification {
  if (record === undefined) {
    return { confirmed: false, answer: 'unverified', prompt, reason: 'no intent answer is recorded for this spec' };
  }
  if (record.spec !== specDigest) {
    return {
      confirmed: false,
      answer: 'unverified',
      prompt,
      reason: 'the spec changed since the last answer, so it needs a fresh one',
    };
  }
  if (record.question !== prompt.question) {
    return {
      confirmed: false,
      answer: 'unverified',
      prompt,
      reason: 'the intent question changed, so the last answer does not cover it',
    };
  }
  if (record.tree !== undefined && treeDigest !== undefined && record.tree !== treeDigest) {
    return {
      confirmed: false,
      answer: 'unverified',
      prompt,
      reason: 'the tree changed since the last answer, so it needs a fresh one',
    };
  }
  if (record.answer === 'no') {
    return {
      confirmed: false,
      answer: 'no',
      prompt,
      reason: 'the person said this change does not match the intent',
    };
  }
  return { confirmed: true, answer: 'yes', prompt, reason: 'the person confirmed this change matches the intent' };
}
