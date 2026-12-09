import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CANONICAL_TRANSITIONS,
  STATE_INVARIANTS,
  buildSpec,
  canonicalJson,
  createSpecLock,
  detectLayers,
  hashSpec,
  inferContext,
  parseSpec,
  parseSpecLock,
  validateSpec,
  verifySpecLock,
  type FactorySpec,
} from '../src/core/index.js';

function sampleSpec(): FactorySpec {
  const layers = detectLayers([{ path: 'src/core/state.ts', language: 'typescript', imports: [], lines: 10 }]);
  const context = inferContext('fixture', [{ path: 'src/core/state.ts', language: 'typescript', imports: [], lines: 10 }], {
    packageJson: { name: 'fixture', scripts: { test: 'node --test' } },
  });
  return buildSpec('fixture', context, layers);
}

describe('spec and lock', () => {
  it('hashes the same spec the same whatever the key order', () => {
    const spec = sampleSpec();
    const reordered = JSON.parse(canonicalJson(spec)) as FactorySpec;
    assert.equal(hashSpec(reordered), hashSpec(spec));
    assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 } }), '{"a":{"c":3,"d":2},"b":1}');
  });

  it('verifies a spec against its own lock', () => {
    const spec = sampleSpec();
    assert.deepEqual(verifySpecLock(spec, createSpecLock(spec)), { ok: true });
  });

  it('rejects a spec whose invariants were edited', () => {
    const spec = sampleSpec();
    const lock = createSpecLock(spec);
    const tampered: FactorySpec = {
      ...spec,
      invariants: spec.invariants.map((invariant, index) =>
        index === 0 ? { ...invariant, rule: 'Anything goes.' } : invariant,
      ),
    };
    assert.equal(verifySpecLock(tampered, lock).ok, false);
  });

  it('rejects a spec whose transitions were widened', () => {
    const spec = sampleSpec();
    const lock = createSpecLock(spec);
    const tampered: FactorySpec = {
      ...spec,
      transitions: [...spec.transitions, { from: 'any', action: 'pass', to: 'passed' }],
    };
    assert.equal(verifySpecLock(tampered, lock).ok, false);
  });

  it('rejects a malformed or missing lock', () => {
    const spec = sampleSpec();
    assert.equal(verifySpecLock(spec, undefined).ok, false);
    assert.equal(verifySpecLock(spec, { schema: 'pippy.lock/v1', algorithm: 'sha256', digest: 'nope' }).ok, false);
  });

  it('refuses to validate a spec that weakens the factory', () => {
    const spec = sampleSpec();
    assert.deepEqual(validateSpec(spec), []);
    const weakened: FactorySpec = {
      ...spec,
      transitions: CANONICAL_TRANSITIONS.filter((rule) => rule.action !== 'fail'),
      invariants: STATE_INVARIANTS.slice(0, 1),
    };
    const problems = validateSpec(weakened);
    assert.ok(problems.some((problem) => problem.includes('transitions')));
    assert.ok(problems.some((problem) => problem.includes('invariants')));
  });

  it('refuses a spec whose layers were rewritten by hand', () => {
    const spec = sampleSpec();
    const rewritten: FactorySpec = {
      ...spec,
      layers: { ...spec.layers, dependencyRule: 'no rule at all' },
    };
    assert.ok(validateSpec(rewritten).some((problem) => problem.includes('layers')));

    const duplicated: FactorySpec = {
      ...spec,
      layers: {
        ...spec.layers,
        layers: spec.layers.layers.map((layer, index) => (index === 0 ? layer : { ...layer, files: [...layer.files, 'src/core/state.ts'] })),
      },
    };
    assert.ok(validateSpec(duplicated).some((problem) => problem.includes('layers')));
  });

  it('reports a malformed step instead of throwing', () => {
    const spec = sampleSpec();
    const malformed = { ...spec, steps: [null, ...spec.steps.slice(1)] } as unknown as FactorySpec;
    const problems = validateSpec(malformed);
    assert.ok(problems.length > 0);
  });

  it('reads back only well-formed spec and lock documents', () => {
    const spec = sampleSpec();
    assert.equal(parseSpec(JSON.parse(JSON.stringify(spec)))?.project, 'fixture');
    assert.equal(parseSpec({ schema: 'pippy.spec/v1' }), undefined);
    assert.equal(parseSpecLock(JSON.parse(JSON.stringify(createSpecLock(spec))))?.algorithm, 'sha256');
    assert.equal(parseSpecLock({ schema: 'pippy.lock/v1' }), undefined);
  });
});
