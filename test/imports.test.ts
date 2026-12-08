import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { extractImports, isCodeFile, languageOf } from '../src/core/index.js';

describe('import index', () => {
  it('reads TypeScript static, re-export and require specifiers once', () => {
    const content = [
      "import { readFile } from 'node:fs';",
      "import type { Order } from './domain/order.js';",
      "export * from './core/index.js';",
      "const legacy = require('./legacy');",
      "const lazy = import('./lazy.js');",
    ].join('\n');
    assert.deepEqual(extractImports('src/a.ts', content).sort(), [
      './core/index.js',
      './domain/order.js',
      './lazy.js',
      './legacy',
      'node:fs',
    ]);
  });

  it('reads python imports', () => {
    const content = ['import os', 'from pathlib import Path', 'from .domain import order'].join('\n');
    assert.deepEqual(extractImports('app/main.py', content).sort(), ['.domain', 'os', 'pathlib']);
  });

  it('reads go imports inside a block', () => {
    const content = ['package main', '', 'import (', '\t"fmt"', '\t"example.com/factory/core"', ')'].join('\n');
    assert.deepEqual(extractImports('cmd/main.go', content).sort(), ['example.com/factory/core', 'fmt']);
  });

  it('names languages by extension and ignores non-code', () => {
    assert.equal(languageOf('a.tsx'), 'typescript');
    assert.equal(languageOf('a.py'), 'python');
    assert.equal(languageOf('README.md'), 'other');
    assert.equal(isCodeFile('README.md'), false);
  });
});
