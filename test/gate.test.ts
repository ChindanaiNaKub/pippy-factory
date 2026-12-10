import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import {
  RULES,
  createGate,
  finding,
  gateVerdict,
  proveGate,
  refusalReasons,
  scanVerdict,
  type GateEvidence,
} from '../src/core/index.js';
import { readSourceTexts } from '../src/shell/index.js';

const CLOCK = RULES.find((rule) => rule.id === 'purity/clock');
const RANDOM = RULES.find((rule) => rule.id === 'purity/random');

if (CLOCK === undefined || RANDOM === undefined) throw new Error('the rule table lost a rule this gate needs');

/**
 * Intent, from PIF-32's "rules, check and proofs plug in" and "empty, skipped or
 * capped evidence" must not pass: a gate is one value the caller composes, and a
 * check that saw no source refuses. The fixtures below are real inputs to the
 * gate's own check, not a stand-in for its answer.
 */
describe('composable gates', () => {
  const roots: string[] = [];
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('holds rules, check and proofs in one value and proves them through the check', () => {
    const gate = createGate({
      id: 'outside-tool',
      rules: [CLOCK, RANDOM],
      check: (text: string) => ({
        findings: [
          ...(/\bDate\.now\s*\(/.test(text) ? [finding('purity/clock', 'input.ts', 1, 'reads the clock')] : []),
          ...(/\bMath\.random\s*\(/.test(text) ? [finding('purity/random', 'input.ts', 1, 'unseeded randomness')] : []),
        ],
        evidence: { count: 1, skipped: [], capped: false },
      }),
      proofs: [
        { rule: 'purity/clock', label: 'clock', path: 'input.ts', line: 1, input: 'Date.now()' },
        { rule: 'purity/random', label: 'random', path: 'input.ts', line: 1, input: 'Math.random()' },
      ],
      green: 'plain(source)',
    });

    const report = gate.prove();
    assert.equal(report.ok, true);
    assert.deepEqual(report.red.map((entry) => entry.rule), ['purity/clock', 'purity/random']);
    assert.equal(report.green.ok, true);
    assert.equal(gate.run('Date.now()').verdict, 'needs a look');
    assert.equal(gate.run('plain(source)').verdict, 'pass');
  });

  it('names a rule that has no proof instead of calling the gate proven', () => {
    const report = proveGate({
      id: 'incomplete',
      rules: [CLOCK, RANDOM],
      check: () => ({ findings: [], evidence: { count: 1, skipped: [], capped: false } }),
      proofs: [{ rule: 'purity/clock', label: 'clock', path: 'input.ts', line: 1, input: 'x' }],
      green: 'x',
    });
    assert.equal(report.ok, false);
    assert.deepEqual(report.missing, ['purity/random']);
  });

  it('refuses a check that found no evidence, skipped a file or hit a cap', () => {
    const empty: GateEvidence = { count: 0, skipped: [], capped: false };
    const skipped: GateEvidence = { count: 1, skipped: ['src/core/hidden.ts'], capped: false };
    const capped: GateEvidence = { count: 1, skipped: [], capped: true };
    const enough: GateEvidence = { count: 1, skipped: [], capped: false };

    assert.deepEqual(refusalReasons(empty), ['no sources were read']);
    assert.match(refusalReasons(skipped)[0] ?? '', /1 unreadable source skipped/);
    assert.match(refusalReasons(capped)[0] ?? '', /file cap/);
    assert.deepEqual(refusalReasons(enough), []);
    assert.equal(gateVerdict({ findings: [], evidence: empty }), 'refuse');
    assert.equal(gateVerdict({ findings: [finding('boundary/import', 'a.ts', 1, 'leak')], evidence: skipped }), 'refuse');
    assert.equal(gateVerdict({ findings: [finding('boundary/import', 'a.ts', 1, 'leak')], evidence: enough }), 'needs a look');
    assert.equal(gateVerdict({ findings: [finding('integrity/secret', 'a.ts', 1, 'leak')], evidence: enough }), 'fail');
    assert.equal(scanVerdict([finding('cognition/nesting', 'a.ts', 1, 'deep')], enough), 'clean');
  });

  it('reports a file cap the real shell walk reached', () => {
    const root = mkdtempSync(join(tmpdir(), 'pippy-gate-'));
    roots.push(root);
    mkdirSync(join(root, 'src', 'core'), { recursive: true });
    writeFileSync(join(root, 'src', 'core', 'one.ts'), 'export const one = 1;\n');
    writeFileSync(join(root, 'src', 'core', 'two.ts'), 'export const two = 2;\n');

    const walk = readSourceTexts(root, { maxFiles: 1 });
    assert.equal(walk.sources.length, 1);
    assert.equal(walk.truncated, true);
    assert.equal(scanVerdict([], {
      count: walk.sources.length,
      skipped: walk.unreadable,
      capped: walk.truncated,
    }), 'refuse');
  });
});
