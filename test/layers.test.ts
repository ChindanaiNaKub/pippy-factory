import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  detectLayers,
  layerById,
  languageCounts,
  layersWithLocked,
  type SourceFile,
} from '../src/core/index.js';

function file(path: string, imports: string[] = [], lines = 10): SourceFile {
  const language = path.endsWith('.py') ? 'python' : path.endsWith('.go') ? 'go' : 'typescript';
  return { path, language, imports, lines };
}

describe('adaptive layer detector', () => {
  it('keeps a small single-language project at two layers', () => {
    const model = detectLayers([file('src/main.ts'), file('src/util.ts'), file('src/greet.ts')]);
    assert.equal(model.kind, 'core-shell');
    assert.deepEqual(model.layers.map((layer) => layer.id), ['core', 'shell']);
  });

  it('files core code into Core and everything else into Shell', () => {
    const model = detectLayers([
      file('src/core/state.ts'),
      file('src/domain/order.ts'),
      file('src/index.ts'),
      file('src/store.ts'),
    ]);
    assert.equal(model.kind, 'core-shell');
    const core = layerById(model, 'core');
    const shell = layerById(model, 'shell');
    assert.deepEqual(core?.files, ['src/core/state.ts', 'src/domain/order.ts']);
    assert.deepEqual(shell?.files, ['src/index.ts', 'src/store.ts']);
  });

  it('moves to four Clean Architecture layers when domain and infrastructure exist', () => {
    const model = detectLayers([
      file('src/domain/entities/order.ts'),
      file('src/domain/value-objects/money.ts'),
      file('src/application/use-cases/place-order.ts'),
      file('src/adapters/http/order-controller.ts'),
      file('src/infrastructure/db/order-repository.ts'),
      file('src/server.ts'),
    ]);
    assert.equal(model.kind, 'clean-architecture');
    assert.deepEqual(model.layers.map((layer) => layer.id), [
      'entities',
      'use-cases',
      'interface-adapters',
      'frameworks-drivers',
    ]);
    assert.ok(layerById(model, 'entities')?.files.includes('src/domain/entities/order.ts'));
    assert.ok(layerById(model, 'use-cases')?.files.includes('src/application/use-cases/place-order.ts'));
    assert.ok(layerById(model, 'interface-adapters')?.files.includes('src/adapters/http/order-controller.ts'));
    assert.ok(layerById(model, 'frameworks-drivers')?.files.includes('src/infrastructure/db/order-repository.ts'));
  });

  it('names the signals behind its choice', () => {
    const model = detectLayers([
      file('src/domain/order.ts'),
      file('src/infra/db.ts'),
    ]);
    assert.ok(model.signals.length > 0);
    assert.match(model.dependencyRule, /inner/i);
  });

  it('keeps test files out of every layer', () => {
    const model = detectLayers([
      file('src/domain/order.ts'),
      file('src/infra/db.ts'),
      file('tests/order.test.ts'),
      file('src/domain/order.spec.ts'),
    ]);
    const layered = model.layers.flatMap((layer) => layer.files);
    assert.equal(layered.includes('tests/order.test.ts'), false);
    assert.equal(layered.includes('src/domain/order.spec.ts'), false);
  });

  it('keeps locked assignments and kind when fresh detection would move', () => {
    const locked = detectLayers([file('src/lib/logic.ts'), file('src/shell/db.ts')]);
    // A person re-filed logic.ts into Core at Brief; the lock is the truth now.
    const relocked = {
      ...locked,
      layers: locked.layers.map((layer) =>
        layer.id === 'core' ? { ...layer, files: ['src/lib/logic.ts'] } : { ...layer, files: ['src/shell/db.ts'] },
      ),
    };
    const grown = [
      file('src/lib/logic.ts'),
      file('src/shell/db.ts'),
      file('src/core/new-core.ts'),
      file('src/lib/new-shell.ts'),
      ...Array.from({ length: 45 }, (_, index) => file(`src/domain/item-${index}.ts`)),
      file('src/infrastructure/db.ts'),
    ];
    const merged = layersWithLocked(relocked, grown);
    assert.equal(merged.kind, 'core-shell');
    assert.ok(layerById(merged, 'core')?.files.includes('src/lib/logic.ts'));
    assert.ok(layerById(merged, 'core')?.files.includes('src/core/new-core.ts'));
    assert.ok(layerById(merged, 'shell')?.files.includes('src/lib/new-shell.ts'));
    assert.deepEqual(layerById(merged, 'core')?.files.includes('src/infrastructure/db.ts'), false);
  });

  it('counts languages and lines', () => {
    const counts = languageCounts([file('a.ts', [], 3), file('b.ts', [], 4), file('c.py', [], 5)]);
    assert.deepEqual(counts, [
      { language: 'typescript', files: 2, lines: 7 },
      { language: 'python', files: 1, lines: 5 },
    ]);
  });
});
