import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RULES, finding, pippyProofs, scanVerdict, type GateEvidence } from '../src/core/index.js';

/**
 * Rule 1 (from PIF-32's "refuses when evidence is empty" and the goal's "REFUSE
 * verdict for empty evidence"): a scan refuses whenever it read no sources,
 * skipped an unreadable one or stopped at a cap, whatever it found; otherwise it
 * blocks only on a blocking finding.
 *
 * Method: bounded check. The evidence has three independent facts and the
 * findings have three relevant shapes, so every combination runs on the real
 * verdict function; the expected answer is typed from the rule, not computed
 * by the function under test.
 */
const EVIDENCE: readonly GateEvidence[] = [
  { count: 0, skipped: [], capped: false },
  { count: 0, skipped: ['src/core/hidden.ts'], capped: false },
  { count: 0, skipped: [], capped: true },
  { count: 1, skipped: [], capped: false },
  { count: 1, skipped: ['src/core/hidden.ts'], capped: false },
  { count: 1, skipped: [], capped: true },
  { count: 1, skipped: ['src/core/hidden.ts'], capped: true },
];
const FINDINGS = [
  [],
  [finding('cognition/nesting', 'src/core/a.ts', 3, 'nested too deep')],
  [finding('boundary/import', 'src/core/a.ts', 3, 'Core imports Shell')],
];

describe('formal: empty, skipped or capped evidence is refused', () => {
  it('holds for every evidence and finding combination in the bound', () => {
    for (const evidence of EVIDENCE) {
      const refuses = evidence.count === 0 || evidence.skipped.length > 0 || evidence.capped;
      for (const findings of FINDINGS) {
        const expected = refuses ? 'refuse' : findings.length === 0 || findings[0]?.severity === 'warn' ? 'clean' : findings[0]?.rule === 'integrity/secret' ? 'blocked' : 'needs a look';
        assert.equal(
          scanVerdict(findings, evidence),
          expected,
          `count ${evidence.count}, skipped ${evidence.skipped.length}, capped ${evidence.capped} with ${findings.length} finding(s)`,
        );
      }
    }
    assert.equal(EVIDENCE.length * FINDINGS.length, 21);
  });
});

/**
 * Rule 2 (from PIF-32's "for each of the 33 rule ids, plant a minimal
 * violation, run the real scan, and require exactly that rule at that line",
 * plus a GREEN proof): every rule in the one rule table has one RED proof that
 * its own gate's real check reports at the planted line.
 *
 * Method: bounded check over all 33 rule ids and the three gates that own
 * them. `proveGate` calls each gate's check on the fixtures; the expected set
 * is the rule table itself, which the gates never define.
 */
describe('formal: every rule proves RED and every gate proves GREEN', () => {
  it('covers each rule exactly once, at its planted line, with no gaps', () => {
    const reports = pippyProofs();
    const proven = reports.flatMap((report) => report.red.map((entry) => entry.rule));

    assert.deepEqual([...proven].sort(), RULES.map((rule) => rule.id).sort());
    for (const report of reports) {
      assert.deepEqual(report.missing, [], `${report.gate} has an unproven rule`);
      assert.equal(report.green.ok, true, `${report.gate} GREEN: ${report.green.detail}`);
      for (const entry of report.red) {
        assert.equal(entry.ok, true, `${report.gate} ${entry.rule}: ${entry.detail}`);
      }
    }
    assert.equal(proven.length, RULES.length);
    assert.equal(RULES.length, 33);
  });
});
