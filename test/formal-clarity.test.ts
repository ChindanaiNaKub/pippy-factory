import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fc from 'fast-check';
import {
  RULES,
  buildIntent,
  countFindings,
  finding,
  glanceCard,
  intentPrompt,
  isComplete,
  parseIntent,
  rankHotspots,
  verifyIntent,
  type CardInput,
  type FactoryState,
  type Finding,
  type IntentPrompt,
  type StepStatus,
} from '../src/core/index.js';

/**
 * Rule 1 (from the captain's words "i should understand under 2 seconds what is
 * going on" and PIF-3 part 4): a glance card has four chunks in a fixed order,
 * and every chunk fits one terminal row, whatever state, findings and answer it
 * summarises.
 *
 * Method: property test. The inputs are values over wide spaces - any finding
 * path and message, any number of findings, any state - so no proof or spec
 * checker reads them and no bound lists every case. The expected answer is typed
 * from the rule itself: four chunks, each of 1 to 160 characters. The seed is
 * fixed, so the run is deterministic.
 */
const SEED = 20261208;
const CHUNK_IDS = ['status', 'intent', 'hotspots', 'next'];
const LINE_WIDTH = 160;

const statusArn: fc.Arbitrary<StepStatus> = fc.constantFrom('pending', 'active', 'passed', 'blocked');
const stateArn: fc.Arbitrary<FactoryState> = fc.record({
  step: fc.constantFrom('brief', 'build', 'clean', 'prove', 'ship'),
  statuses: fc.record({ brief: statusArn, build: statusArn, clean: statusArn, prove: statusArn, ship: statusArn }),
  revision: fc.nat(100),
});
const findingArn: fc.Arbitrary<Finding> = fc
  .record({
    rule: fc.constantFrom(...RULES.map((rule) => rule.id)),
    path: fc.string({ minLength: 1, maxLength: 80 }),
    line: fc.integer({ min: 1, max: 500 }),
    message: fc.string({ maxLength: 120 }),
  })
  .map((value) => finding(value.rule, value.path, value.line, value.message));
const promptArn: fc.Arbitrary<IntentPrompt> = fc
  .constantFrom('core-shell', 'clean-architecture')
  .map((kind) => intentPrompt(kind));
const cardArn: fc.Arbitrary<CardInput> = fc
  .tuple(
    stateArn,
    fc.array(findingArn, { maxLength: 20 }),
    fc.tuple(promptArn, fc.string({ minLength: 1, maxLength: 64 }), fc.string({ maxLength: 100 }), fc.constantFrom('yes', 'no')),
    fc.nat(30),
    fc.nat(30),
    fc.string({ maxLength: 16 }),
  )
  .map(([state, findings, [prompt, recordedSpec, currentSpec, answer], invariants, transitions, specDigest]) =>
    cardOf(state, findings, prompt, recordedSpec, currentSpec, answer, invariants, transitions, specDigest),
  );

function cardOf(
  state: FactoryState,
  findings: readonly Finding[],
  prompt: IntentPrompt,
  recordedSpec: string,
  currentSpec: string,
  answer: 'yes' | 'no',
  invariants: number,
  transitions: number,
  specDigest: string,
): CardInput {
  const record = buildIntent(recordedSpec, prompt, answer);
  return {
    state,
    counts: countFindings(findings),
    files: findings.length,
    findings,
    invariants,
    transitions,
    specDigest,
    intent: verifyIntent(parseIntent(record), currentSpec, prompt),
  };
}

describe('formal: the glance card is always four chunks', () => {
  it('keeps four chunks in one order, each within one terminal row', () => {
    fc.assert(
      fc.property(cardArn, (input) => {
        const card = glanceCard(input);
        assert.deepEqual(card.chunks.map((chunk) => chunk.id), CHUNK_IDS);
        for (const chunk of card.chunks) {
          assert.ok(chunk.text.length > 0, 'a chunk is empty');
          assert.ok(chunk.text.length <= LINE_WIDTH, `a chunk is ${chunk.text.length} characters: ${chunk.text}`);
        }
        const blocked = input.counts.blocking > 0 || input.state.statuses[input.state.step] === 'blocked';
        const expected = blocked ? 'blocked' : input.counts.verdict === 'needs a look' ? 'needs a look' : isComplete(input.state) ? 'done' : 'clean';
        assert.equal(card.verdict, expected);
      }),
      { seed: SEED, numRuns: 200 },
    );
  });
});

/**
 * Rule 2 (from PIF-3 part 4 and the approved plan's spec-tamper lock): an intent
 * answer counts only for the spec digest and question it was given for, a no
 * never counts, and reading an answer back gives exactly what was written.
 *
 * Method: property test. Digests and questions are strings over a wide space,
 * so no bound lists them; the expected answer is worked out from the rule - yes
 * and both identifiers equal - never from the checker.
 */
describe('formal: an intent answer is bound to its spec', () => {
  it('reads back what was written and confirms only a matching yes', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 64 }),
        promptArn,
        fc.constantFrom('yes', 'no'),
        fc.boolean(),
        fc.boolean(),
        (recordedSpec, prompt, answer, sameSpec, sameQuestion) => {
          // Both sides of each comparison are reached on purpose: a matching and a
          // changed digest, a matching and a changed question.
          const currentSpec = sameSpec ? recordedSpec : `${recordedSpec}x`;
          const currentQuestion = sameQuestion ? prompt.question : `${prompt.question} `;
          const record = buildIntent(recordedSpec, prompt, answer);
          assert.deepEqual(parseIntent(record), record);

          const verification = verifyIntent(parseIntent(record), currentSpec, {
            statement: prompt.statement,
            question: currentQuestion,
          });
          assert.equal(verification.confirmed, answer === 'yes' && sameSpec && sameQuestion);
        },
      ),
      { seed: SEED, numRuns: 200 },
    );
  });
});

/**
 * Rule 3 (from PIF-3 part 4 "top-3 ranked boundary/invariant hotspots"): a
 * ranking holds at most three places, never puts a warning ahead of a block,
 * names each place's reachable repair, and is a prefix of one stable order.
 *
 * Method: property test over generated finding lists. The expected properties
 * are typed from the rule - count, block-before-warning, rank numbers and prefix
 * - rather than read from the ranker.
 */
describe('formal: hotspot ranking puts blocks first and is one stable order', () => {
  it('keeps the count, the block order and the prefix', () => {
    fc.assert(
      fc.property(fc.array(findingArn, { maxLength: 20 }), (findings) => {
        const ranked = rankHotspots(findings);
        assert.equal(ranked.length, Math.min(3, findings.length));
        ranked.forEach((hotspot, index) => {
          assert.equal(hotspot.rank, index + 1);
          assert.ok(hotspot.fix.length > 0);
        });

        const firstWarning = ranked.findIndex((hotspot) => hotspot.finding.severity === 'warn');
        if (firstWarning !== -1) {
          for (const later of ranked.slice(firstWarning)) assert.equal(later.finding.severity, 'warn');
        }

        assert.deepEqual(rankHotspots(findings, 40).slice(0, ranked.length), ranked);
      }),
      { seed: SEED, numRuns: 200 },
    );
  });
});
