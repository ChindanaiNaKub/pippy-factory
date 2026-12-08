import { buildSpec, detectLayers, inferContext, type FactorySpec } from '../../src/core/index.js';

const FILES = [
  { path: 'src/core/state.ts', language: 'typescript' as const, imports: [], lines: 10 },
  { path: 'src/shell/store.ts', language: 'typescript' as const, imports: [], lines: 10 },
];

/** A spec built the way `pippy init` builds one, without touching a disk. */
export function sampleSpec(): FactorySpec {
  return buildSpec(
    'fixture',
    inferContext('fixture', FILES, { packageJson: { name: 'fixture', scripts: { test: 'node --test' }, dependencies: [], devDependencies: [] } }),
    detectLayers(FILES),
  );
}
