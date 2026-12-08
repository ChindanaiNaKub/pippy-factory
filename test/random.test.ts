import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { nextInt, nextUint32, rngOf, seedOf } from '../src/core/index.js';

/**
 * Intent, from PIF-3 part 3 ("seeded deterministic simulation", "reports one
 * reproducible failing seed"): a seed names a run, so the same seed always draws
 * the same numbers and a reported seed replays.
 */
describe('seeded randomness', () => {
  it('draws the same sequence from the same seed and a different one otherwise', () => {
    const draw = (seed: string): number[] => {
      let rng = rngOf(seed);
      const values: number[] = [];
      for (let index = 0; index < 8; index += 1) {
        const next = nextUint32(rng);
        rng = next.rng;
        values.push(next.value);
      }
      return values;
    };

    assert.deepEqual(draw('pippy'), draw('pippy'));
    assert.notDeepEqual(draw('pippy'), draw('pippy-factory'));
  });

  it('names a run by its text, so a word and a number both work', () => {
    assert.equal(seedOf('pippy'), seedOf('pippy'));
    assert.notEqual(seedOf('pippy'), seedOf('factory'));
    assert.equal(seedOf(42), seedOf('42'));
  });

  it('keeps every draw inside the bound it was given', () => {
    let rng = rngOf('bounds');
    for (let index = 0; index < 500; index += 1) {
      const draw = nextInt(rng, 4);
      rng = draw.rng;
      assert.ok(draw.value >= 0 && draw.value < 4, `draw ${draw.value} out of range`);
    }
  });

  it('yields zero rather than a broken draw for a bound of zero', () => {
    assert.equal(nextInt(rngOf('zero'), 0).value, 0);
  });
});
