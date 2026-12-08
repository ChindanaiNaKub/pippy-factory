import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { nextInt, rngOf, simulate } from '../src/core/index.js';
import { runFacts } from './helpers/simulation.js';
import { sampleSpec } from './helpers/spec.js';

/**
 * Intent, from the captain's words ("invariants rule it out") and PIF-3 part 3:
 * seeded simulation drives the Core and a simulated Shell, reports the seed of
 * the first failure, and the same seed replays the same run.
 */
describe('seeded deterministic simulation', () => {
  it('passes on the locked spec and says how much it covered', () => {
    const report = simulate(sampleSpec(), { seed: 'pippy', runs: 4, steps: 40 });
    assert.equal(report.verdict, 'pass');
    assert.deepEqual(report.violations, []);
    assert.equal(report.transitionsCovered, report.transitionsDeclared);
    assert.equal(report.invariants, 6);
    assert.ok(report.moves > 0, 'the runs made moves');
    assert.deepEqual(report.runSeeds, ['pippy', 'pippy#1', 'pippy#2', 'pippy#3']);
  });

  it('replays the same seed to the same report and a twin seed to another run', () => {
    const plan = { seed: 'alpha', runs: 3, steps: 32 };
    const first = simulate(sampleSpec(), plan);
    const again = simulate(sampleSpec(), plan);
    assert.deepEqual(again, first);

    const twin = simulate(sampleSpec(), { ...plan, seed: 'beta' });
    assert.notEqual(runFacts(twin), runFacts(first), 'the seed must reach the generator');
  });

  it('blocks a spec that allows a move the engine never takes', () => {
    const spec = { ...sampleSpec(), transitions: [...sampleSpec().transitions, { from: 'blocked' as const, action: 'pass' as const, to: 'passed' as const }] };
    const report = simulate(spec, { seed: 'pippy', runs: 2, steps: 10 });
    assert.equal(report.verdict, 'fail');
    assert.equal(report.violations[0]?.rule, 'proof/transition');
    assert.equal(report.failingSeed, undefined);
  });

  it('draws every action the engine knows, across enough steps', () => {
    let rng = rngOf('coverage');
    const seen = new Set<number>();
    for (let index = 0; index < 200; index += 1) {
      const draw = nextInt(rng, 4);
      rng = draw.rng;
      seen.add(draw.value);
    }
    assert.deepEqual([...seen].sort((left, right) => left - right), [0, 1, 2, 3]);
  });
});
