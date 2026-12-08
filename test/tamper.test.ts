import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkTamper,
  emptyShell,
  initialState,
  parseDiffEdits,
  persist,
  recover,
  transition,
} from '../src/core/index.js';

/**
 * Intent, from PIF-3 sensor catalog item 4 ("rejects diffs where the agent edits
 * .pippy/spec.json invariants or weakens/deletes test assertions") and the
 * captain's words ("the ai code is match what our intention want"): the change
 * itself is read, so the locked intent and the tests behind it cannot be
 * edited away.
 */
const DELETED_TEST = [
  'diff --git a/test/order.test.ts b/test/order.test.ts',
  'deleted file mode 100644',
  'index 1111111..0000000',
  '--- a/test/order.test.ts',
  '+++ /dev/null',
  '@@ -1,2 +0,0 @@',
  '-import assert from "node:assert/strict";',
  '-assert.equal(1, 1);',
].join('\n');

const WEAKENED_TEST = [
  'diff --git a/test/order.test.ts b/test/order.test.ts',
  'index 1111111..2222222 100644',
  '--- a/test/order.test.ts',
  '+++ b/test/order.test.ts',
  '@@ -3 +3,0 @@',
  '-assert.equal(total([1, 2]), 3);',
].join('\n');

const SPEC_EDIT = [
  'diff --git a/.pippy/spec.json b/.pippy/spec.json',
  'index 1111111..2222222 100644',
  '--- a/.pippy/spec.json',
  '+++ b/.pippy/spec.json',
  '@@ -5 +5 @@',
  '-    { "id": "INV-1" }',
  '+    { "id": "INV-1", "rule": "anything goes" }',
].join('\n');

describe('diff tamper', () => {
  it('reads the lines a diff added and removed, and the file it deleted', () => {
    const files = parseDiffEdits(`${DELETED_TEST}\n${WEAKENED_TEST}`);
    assert.equal(files.length, 2);
    assert.equal(files[0]?.status, 'deleted');
    assert.equal(files[0]?.path, 'test/order.test.ts');
    assert.deepEqual(files[1]?.removed.map((entry) => entry.text), ['assert.equal(total([1, 2]), 3);']);
    assert.deepEqual(files[1]?.added, []);
  });

  it('blocks a locked spec edited in the change', () => {
    const findings = checkTamper(parseDiffEdits(SPEC_EDIT));
    assert.deepEqual(findings.map((entry) => entry.rule), ['spec/tampered']);
    assert.equal(findings[0]?.path, '.pippy/spec.json');
  });

  it('leaves a spec a project adds alone, and still blocks an edit to one', () => {
    const added = [
      'diff --git a/.pippy/spec.json b/.pippy/spec.json',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/.pippy/spec.json',
      '@@ -0,0 +1 @@',
      '+{ "schema": "pippy.spec/v1" }',
    ].join('\n');

    assert.deepEqual(checkTamper(parseDiffEdits(added)), []);
    assert.deepEqual(checkTamper(parseDiffEdits(SPEC_EDIT)).map((entry) => entry.rule), ['spec/tampered']);
  });

  it('blocks a deleted test and a test with fewer assertions', () => {
    assert.deepEqual(checkTamper(parseDiffEdits(DELETED_TEST)).map((entry) => `${entry.rule}@${entry.path}:${entry.line}`), [
      'test/deleted@test/order.test.ts:1',
    ]);
    assert.deepEqual(checkTamper(parseDiffEdits(WEAKENED_TEST)).map((entry) => `${entry.rule}@${entry.path}:${entry.line}`), [
      'test/weakened@test/order.test.ts:3',
    ]);
  });

  it('leaves a test that keeps its assertions, and ordinary source, quiet', () => {
    const keptAssertion = [
      'diff --git a/test/order.test.ts b/test/order.test.ts',
      '--- a/test/order.test.ts',
      '+++ b/test/order.test.ts',
      '@@ -3 +3 @@',
      '-assert.equal(total([1, 2]), 3);',
      '+assert.equal(total([1, 2, 3]), 6);',
    ].join('\n');
    const sourceEdit = SPEC_EDIT.replace(/\.pippy\/spec\.json/g, 'src/core/state.ts');
    assert.deepEqual(checkTamper(parseDiffEdits(keptAssertion)), []);
    assert.deepEqual(checkTamper(parseDiffEdits(sourceEdit)), []);
  });
});

/**
 * Intent, from the captain's words ("reading gives back what was written") as
 * the factory depends on it: a shell write is a rename, so a crash leaves the
 * previous state file intact rather than half a state.
 */
describe('simulated shell', () => {
  const first = initialState();
  const second = (() => {
    const result = transition(first, 'pass');
    if (!result.ok) throw new Error(result.reason);
    return result.state;
  })();

  it('reads back the state whose write finished', () => {
    const shell = persist(persist(emptyShell, first), second);
    assert.deepEqual(recover(shell), second);
    assert.equal(shell.attempts, 2);
  });

  it('keeps the previous file when a write is cut short before the rename', () => {
    const shell = persist(persist(emptyShell, first), second, 'before-rename');
    assert.deepEqual(recover(shell), first);
    assert.equal(shell.crashes, 1);
  });

  it('leaves no legal state to read after a cut-short write into an empty shell', () => {
    assert.equal(recover(persist(emptyShell, second, 'before-rename')), undefined);
  });
});
