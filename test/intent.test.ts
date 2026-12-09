import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildIntent,
  intentPrompt,
  parseIntent,
  verifyIntent,
  type IntentRecord,
} from '../src/core/index.js';

/**
 * Intent, from the captain's words ("the users is not 100% vibe coding but have
 * to understand at all") and PIF-3 part 4: before a change leaves the factory a
 * person confirms one plain-English sentence, and that answer is bound to the
 * locked spec so a re-locked spec has to be confirmed again.
 */
const DIGEST = 'a'.repeat(64);

describe('the plain-English intent check', () => {
  it('asks the rule of the layer depth the project uses', () => {
    assert.equal(
      intentPrompt('core-shell').question,
      'Core stays pure, and the Shell keeps every side effect. Is that still true of this change?',
    );
    assert.equal(
      intentPrompt('clean-architecture').question,
      'Inner layers import only inward, and entities keep the rules. Is that still true of this change?',
    );
  });

  it('reads back the answer it wrote', () => {
    for (const kind of ['core-shell', 'clean-architecture'] as const) {
      const prompt = intentPrompt(kind);
      const record = buildIntent(DIGEST, prompt, 'yes');
      assert.deepEqual(parseIntent(record), record);
    }
  });

  it('confirms only a yes about this spec and this question', () => {
    const prompt = intentPrompt('core-shell');
    const yes = buildIntent(DIGEST, prompt, 'yes');

    assert.equal(verifyIntent(yes, DIGEST, prompt).confirmed, true);
    assert.equal(verifyIntent(yes, 'b'.repeat(64), prompt).confirmed, false);
    assert.equal(verifyIntent(yes, DIGEST, intentPrompt('clean-architecture')).confirmed, false);
    assert.equal(verifyIntent(buildIntent(DIGEST, prompt, 'no'), DIGEST, prompt).confirmed, false);
    assert.equal(verifyIntent(undefined, DIGEST, prompt).confirmed, false);
  });

  it('binds a yes to the tree it was given for', () => {
    const prompt = intentPrompt('core-shell');
    const record = buildIntent(DIGEST, prompt, 'yes', 'tree-a');
    assert.deepEqual(parseIntent(record), record);
    assert.equal(verifyIntent(record, DIGEST, prompt, 'tree-a').confirmed, true);
    const stale = verifyIntent(record, DIGEST, prompt, 'tree-b');
    assert.equal(stale.confirmed, false);
    assert.match(stale.reason, /tree changed since the last answer/);
  });

  it('says why an answer does not count', () => {
    const prompt = intentPrompt('core-shell');
    assert.match(verifyIntent(undefined, DIGEST, prompt).reason, /no intent answer/);
    assert.match(verifyIntent(buildIntent(DIGEST, prompt, 'no'), DIGEST, prompt).reason, /does not match the intent/);
    assert.match(verifyIntent(buildIntent(DIGEST, prompt, 'yes'), 'c'.repeat(64), prompt).reason, /spec changed/);
  });

  it('refuses a record that is not a readable answer', () => {
    for (const value of [
      undefined,
      null,
      {},
      { schema: 'pippy.intent/v1' },
      { schema: 'pippy.intent/v1', spec: DIGEST, question: 'q', answer: 'maybe' },
      { schema: 'pippy.intent/v2', spec: DIGEST, question: 'q', answer: 'yes' },
    ]) {
      assert.equal(parseIntent(value), undefined);
    }
    const record: IntentRecord = { schema: 'pippy.intent/v1', spec: DIGEST, question: 'q', answer: 'yes' };
    assert.deepEqual(parseIntent(record), record);
  });
});
