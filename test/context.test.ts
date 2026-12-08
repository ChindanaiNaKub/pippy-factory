import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inferContext, type SourceFile } from '../src/core/index.js';

function file(path: string): SourceFile {
  const language = path.endsWith('.py') ? 'python' : path.endsWith('.go') ? 'go' : 'typescript';
  return { path, language, imports: [], lines: 5 };
}

describe('repository context inference', () => {
  it('reads commands from package.json scripts', () => {
    const context = inferContext('fixture', [file('src/index.ts')], {
      packageJson: {
        name: 'fixture',
        scripts: { test: 'node --test', build: 'tsc', typecheck: 'tsc --noEmit' },
        dependencies: ['typescript'],
        devDependencies: ['fast-check'],
      },
    });
    assert.equal(context.projectName, 'fixture');
    assert.deepEqual(context.commands.map((command) => command.command), [
      'npm run typecheck',
      'npm run build',
      'npm test',
    ]);
    assert.deepEqual(context.frameworks, ['TypeScript', 'fast-check']);
    assert.deepEqual(context.manifests, ['package.json']);
  });

  it('finds python test and lint commands', () => {
    const context = inferContext('pyfixture', [file('tests/test_order.py'), file('src/order.py')], {
      pyproject: { name: 'pyfixture', dependencies: ['pytest', 'fastapi'] },
    });
    assert.deepEqual(context.commands.map((command) => command.command), ['pytest']);
    assert.ok(context.frameworks.includes('pytest'));
    assert.ok(context.frameworks.includes('FastAPI'));
  });

  it('finds go commands from go.mod', () => {
    const context = inferContext('gofix', [file('main.go')], { goMod: { module: 'example.com/gofix' } });
    assert.deepEqual(context.commands.map((command) => command.command), ['go test ./...', 'go build ./...']);
  });

  it('keeps entrypoints from the package manifest and known paths', () => {
    const context = inferContext('fixture', [file('src/cli/main.ts'), file('src/index.ts')], {
      packageJson: { bin: { pippy: './dist/cli/main.js' }, main: './dist/index.js' },
    });
    assert.deepEqual(context.entrypoints, ['dist/cli/main.js', 'dist/index.js', 'src/cli/main.ts', 'src/index.ts']);
  });
});
