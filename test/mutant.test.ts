import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { applyMutant, BUILTIN_MUTANTS, parseMutantConfig, type Mutant } from '../src/core/index.js';
import { runMutants } from '../src/shell/index.js';

const roots: string[] = [];
const LE: Mutant = { id: 'test/le', file: 'src/core/item.mjs', find: 'a <= b', replace: 'a < b' };

/**
 * Intent: a test that tells the truth must fail when the behavior breaks.
 * The mutant check proves the suite watches the behavior, not just that
 * the suite exits 0. An unapplied mutant is a skip, never a kill.
 */
describe('mutant gate', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('applies a swap only when the text occurs exactly once', () => {
    assert.equal(applyMutant('const f = (a, b) => a <= b;', LE), 'const f = (a, b) => a < b;');
    assert.equal(applyMutant('const f = (a, b) => a >= b;', LE), undefined);
    assert.equal(applyMutant('a <= b && a <= b', LE), undefined);
  });

  it('parses a project mutant config and rejects wrong shapes', () => {
    assert.deepEqual(parseMutantConfig([LE, LE]), [LE]);
    assert.equal(parseMutantConfig({ id: 'x' }), undefined);
    assert.equal(parseMutantConfig([{ id: 'x' }]), undefined);
    assert.equal(parseMutantConfig([{ ...LE, find: '' }]), undefined);
    assert.equal(parseMutantConfig('nope'), undefined);
  });

  it('ships built-in mutants for the factory core rules', () => {
    assert.deepEqual(
      BUILTIN_MUTANTS.map((mutant) => mutant.id),
      ['boundary/same-layer', 'purity/clock-pattern', 'state/revision-floor'],
    );
  });

  it('kills a mutant a truthful test watches, and leaves the tree untouched', () => {
    const root = fixture(
      "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { atMost } from '../src/core/item.mjs';\ntest('at most', () => { assert.equal(atMost(1, 1), true); assert.equal(atMost(2, 1), false); });\n",
    );
    const [outcome] = runMutants(root, 'node --test', [LE]);
    assert.deepEqual(outcome, { id: 'test/le', applied: true, killed: true });
    assert.match(readFileSync(join(root, 'src/core/item.mjs'), 'utf8'), /a <= b/);
  });

  it('reports a survivor when no test watches the broken behavior', () => {
    const root = fixture(
      "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { atMost } from '../src/core/item.mjs';\ntest('only the far case', () => { assert.equal(atMost(2, 1), false); });\n",
    );
    const [outcome] = runMutants(root, 'node --test', [LE]);
    assert.deepEqual(outcome, { id: 'test/le', applied: true, killed: false });
  });

  it('skips a mutant whose text is absent', () => {
    const root = fixture("import test from 'node:test';\ntest('nothing', () => {});\n");
    const [outcome] = runMutants(root, 'node --test', [{ ...LE, find: 'not present here' }]);
    assert.deepEqual(outcome, { id: 'test/le', applied: false, killed: false });
  });
});

function fixture(testText: string): string {
  const root = mkdtempSync(join(tmpdir(), 'pippy-mutant-'));
  roots.push(root);
  mkdirSync(join(root, 'src/core'), { recursive: true });
  mkdirSync(join(root, 'test'), { recursive: true });
  writeFileSync(join(root, 'src/core/item.mjs'), 'export const atMost = (a, b) => a <= b;\n');
  writeFileSync(join(root, 'test/check.test.mjs'), testText);
  return root;
}
