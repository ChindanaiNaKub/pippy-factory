import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fc from 'fast-check';
import { posix } from 'node:path';
import { checkBoundaries, lexSource, withinScope, type Layer, type LayerModel } from '../src/core/index.js';

/**
 * Rule 1 (the Dependency Rule, from the approved plan): a file in a layer may
 * import only files in its own layer or an inner one, so the boundary check
 * reports exactly the imports that point outward and nothing else.
 *
 * Method: property test. No proof or spec checker reads TypeScript import graphs,
 * and the shapes (any layer assignment over any small file set with any edges)
 * are values rather than a closed list. The seed is fixed, so the run is
 * deterministic. The expected answer is worked out from the rule alone - the
 * imported layer is outer when its rank is greater - never from the checker.
 *
 * Rule 2 (diff scope): a diff-scoped scan reports a finding if and only if the
 * finding sits on a line the change added.
 *
 * Method: bounded check over every subset of the four changed lines, the whole
 * finite domain of the question.
 */
const SEED = 20261208;
const LAYER_IDS = ['entities', 'use-cases', 'interface-adapters', 'frameworks-drivers'] as const;

interface Shape {
  readonly ranks: readonly number[];
  readonly edges: readonly (readonly [number, number])[];
}

const shape: fc.Arbitrary<Shape> = fc.record({
  ranks: fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 2, maxLength: 5 }),
  edges: fc.array(fc.tuple(fc.nat(19), fc.nat(19)), { maxLength: 6 }),
});

interface Case {
  readonly sources: readonly { path: string; content: string }[];
  readonly model: LayerModel;
  readonly expected: string[];
}

function buildCase(input: Shape): Case {
  const files = input.ranks.map((rank, index) => ({ path: `src/l${rank}/file${index}.ts`, rank }));
  const edges = [...new Set(input.edges.map(([from, to]) => `${from}:${to}`))]
    .map((key) => key.split(':').map(Number) as [number, number])
    .filter(([from, to]) => from < files.length && to < files.length && from !== to);

  const targetsOf = new Map<number, number[]>();
  for (const [from, to] of edges) targetsOf.set(from, [...(targetsOf.get(from) ?? []), to]);

  const sources = files.map((file, index) => {
    const lines = (targetsOf.get(index) ?? []).map((targetIndex) => {
      const target = files[targetIndex]!;
      const relative = posix.relative(posix.dirname(file.path), target.path).replace(/\.ts$/, '');
      return `import { value as v${targetIndex} } from '${relative.startsWith('.') ? relative : `./${relative}`}';`;
    });
    return { path: file.path, content: lines.join('\n') };
  });

  const layers: Layer[] = LAYER_IDS.map((id, rank) => ({
    id,
    name: id,
    rank,
    responsibility: '',
    files: files.filter((file) => file.rank === rank).map((file) => file.path),
  }));

  const expected: string[] = [];
  for (const [from, to] of edges) {
    const source = files[from]!;
    const target = files[to]!;
    if (target.rank <= source.rank) continue;
    const line = (targetsOf.get(from) ?? []).indexOf(to) + 1;
    expected.push(`boundary/import@${source.path}:${line}`);
  }

  return {
    sources,
    model: { kind: 'clean-architecture', layers, signals: [], dependencyRule: '' },
    expected: expected.sort(),
  };
}

describe('formal: dependency rule reports exactly the outward imports', () => {
  it('matches the rule on every generated graph', () => {
    fc.assert(
      fc.property(shape, (input) => {
        const built = buildCase(input);
        const actual = checkBoundaries(
          built.sources.map((source) => lexSource(source.path, source.content)),
          built.model,
        )
          .map((entry) => `boundary/import@${entry.path}:${entry.line}`)
          .sort();
        assert.deepEqual(actual, built.expected);
      }),
      { seed: SEED, numRuns: 200 },
    );
  });
});

describe('formal: a diff-scoped scan reports exactly the added lines', () => {
  const findings = [1, 2, 3, 4].map((line) => ({ path: 'src/core/order.ts', line, rule: 'purity/clock' }));

  it('agrees with set membership for every subset of changed lines', () => {
    for (let mask = 0; mask < 16; mask += 1) {
      const changed = new Set(findings.filter((_entry, index) => (mask & (1 << index)) !== 0).map((entry) => entry.line));
      const scope = { changed: new Map([['src/core/order.ts', changed]]) };
      const expected = findings.filter((entry) => changed.has(entry.line)).map((entry) => entry.line);
      assert.deepEqual(withinScope(findings, scope).map((entry) => entry.line), expected);
    }
  });
});
