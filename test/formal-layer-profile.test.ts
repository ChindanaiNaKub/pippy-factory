import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fc from 'fast-check';
import {
  forbiddenLayerEdges,
  parseLayerProfile,
  resolveLayers,
  type LayerModelKind,
  type SourceFile,
} from '../src/core/index.js';

/**
 * Rule (from the approved plan for PIF-39, question 4, "recommend a profile;
 * enforce only if declared"): for any file set and any declaration value,
 * resolving layers twice gives the same model, and when the declaration names
 * a valid profile that profile is the resolved kind, whatever the brief
 * facts would have recommended.
 *
 * Method: property test. No proof or spec checker reads this TypeScript
 * resolution function, and the file sets are open-ended values rather than a
 * closed list, so no earlier method in the formal-verification order applies.
 * The seed is fixed, so the run is deterministic. The expected kind for a
 * declared case is the declaration itself, worked out from the rule alone,
 * never from the resolver under test.
 */
const SEED = 20261210;

const PATHS = [
  'src/core/state.ts',
  'src/domain/order.ts',
  'src/domain/entities/money.ts',
  'src/application/use-cases/place.ts',
  'src/adapters/http/controller.ts',
  'src/infrastructure/db.ts',
  'src/infra/queue.ts',
  'src/shell/store.ts',
  'src/main.ts',
  'src/lib/logic.py',
  'src/server.go',
  'tests/order.test.ts',
] as const;

const fileShape: fc.Arbitrary<SourceFile> = fc.record({
  path: fc.constantFrom(...PATHS),
  language: fc.constantFrom('typescript', 'python', 'go') as fc.Arbitrary<SourceFile['language']>,
  imports: fc.constant([] as readonly string[]),
  lines: fc.nat(500),
});

interface DeclaredCase {
  readonly value: unknown;
  readonly kind: LayerModelKind | undefined;
}

const declaredShape: fc.Arbitrary<DeclaredCase> = fc.oneof(
  fc.constant({ value: undefined, kind: undefined }),
  fc.constantFrom('core-shell', 'clean-architecture').map((kind) => ({ value: { profile: kind }, kind })),
  fc.constantFrom('core-shell', 'clean-architecture').map((kind) => ({ value: { kind }, kind })),
  fc.constantFrom('core-shell', 'clean-architecture').map((kind) => ({ value: kind, kind })),
  fc.constantFrom('', 'clean', 'CORE-SHELL', 'layered', 'core_shell').map((value) => ({ value, kind: undefined })),
  fc.constantFrom(7, null, true, ['core-shell'], { profile: 7 }, { other: 'core-shell' }).map((value) => ({ value, kind: undefined })),
);

const caseShape = fc.record({
  files: fc.array(fileShape, { maxLength: 14 }),
  declared: declaredShape,
});

const LAYER_IDS: Readonly<Record<LayerModelKind, readonly string[]>> = {
  'core-shell': ['core', 'shell'],
  'clean-architecture': ['entities', 'use-cases', 'interface-adapters', 'frameworks-drivers'],
};

describe('formal: a declared layer profile always wins, and resolution is deterministic', () => {
  it('matches the rule on every generated declaration and file set', () => {
    fc.assert(
      fc.property(caseShape, ({ files, declared }) => {
        const first = resolveLayers(declared.value, files);
        const second = resolveLayers(declared.value, files);
        assert.deepEqual(second, first);
        assert.deepEqual(first.model.layers.map((layer) => layer.id), [...LAYER_IDS[first.kind]]);
        assert.equal(first.model.kind, first.kind);
        if (declared.kind !== undefined) {
          assert.equal(first.kind, declared.kind);
          assert.equal(first.source, 'declared');
        } else {
          assert.equal(first.source, 'recommended');
        }
        assert.equal(parseLayerProfile(declared.value), declared.kind);
      }),
      { seed: SEED, numRuns: 300 },
    );
  });

  it('pins the shapes a malformed declaration must not be trusted as', () => {
    assert.equal(parseLayerProfile({ profile: 'core-shell' }), 'core-shell');
    assert.equal(parseLayerProfile({ kind: 'clean-architecture' }), 'clean-architecture');
    assert.equal(parseLayerProfile('core-shell'), 'core-shell');
    assert.equal(parseLayerProfile({ profile: 'nope' }), undefined);
    assert.equal(parseLayerProfile(undefined), undefined);
  });

  it('names exactly the edges each profile forbids', () => {
    const small = resolveLayers({ profile: 'core-shell' }, [
      { path: 'src/core/a.ts', language: 'typescript', imports: [], lines: 1 },
      { path: 'src/shell/b.ts', language: 'typescript', imports: [], lines: 1 },
    ]);
    assert.deepEqual([...forbiddenLayerEdges(small.model)], ['Core -> Shell']);
    const clean = resolveLayers({ profile: 'clean-architecture' }, [
      { path: 'src/domain/entities/a.ts', language: 'typescript', imports: [], lines: 1 },
    ]);
    assert.deepEqual([...forbiddenLayerEdges(clean.model)], [
      'Entities -> Use cases',
      'Entities -> Interface adapters',
      'Entities -> Frameworks and drivers',
      'Use cases -> Interface adapters',
      'Use cases -> Frameworks and drivers',
      'Interface adapters -> Frameworks and drivers',
    ]);
  });
});
