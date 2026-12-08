import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fc from 'fast-check';
import {
  canonicalJson,
  createSpecLock,
  verifySpecLock,
  type FactorySpec,
} from '../src/core/index.js';

/**
 * Rule: reading back what was written always verifies - a spec locked now
 * verifies now - and changing any part of a locked spec breaks the lock.
 *
 * Method: property test over generated JSON documents shaped like specs
 * (objects of strings, numbers, arrays and nested objects). No proof or spec
 * checker reads TypeScript, and the cases are values, not a small closed set,
 * so a bounded list would not cover them. The seed is fixed: the run is deterministic.
 */
const SEED = 20261208;

describe('formal: spec lock round-trips and detects tampering', () => {
  it('a locked spec always verifies back', () => {
    fc.assert(
      fc.property(fc.jsonValue().map((value) => value as unknown as FactorySpec), (spec) => {
        assert.deepEqual(verifySpecLock(spec, createSpecLock(spec)), { ok: true });
      }),
      { seed: SEED, numRuns: 200 },
    );
  });

  it('changing any field of a locked spec always breaks the lock', () => {
    const changedSpec = fc
      .tuple(fc.jsonValue(), fc.string(), fc.jsonValue())
      .filter(([spec, key, value]) => {
        if (typeof spec !== 'object' || spec === null || Array.isArray(spec)) return false;
        const before = canonicalJson(spec);
        const after = canonicalJson({ ...(spec as Record<string, unknown>), [key]: value });
        return before !== after;
      });

    fc.assert(
      fc.property(changedSpec, ([spec, key, value]) => {
        const original = spec as unknown as FactorySpec;
        const lock = createSpecLock(original);
        const tampered = { ...(spec as Record<string, unknown>), [key]: value } as unknown as FactorySpec;
        assert.equal(verifySpecLock(tampered, lock).ok, false, `changing ${key} kept the lock valid`);
      }),
      { seed: SEED, numRuns: 200 },
    );
  });
});
