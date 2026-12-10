import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { scanOf, rulesOf } from './helpers/sensors.js';

/**
 * Intent, from the approved plan: compiler-escape blockers - a silenced type
 * error is a claim the compiler was never allowed to check.
 */
describe('compiler escape sensor', () => {
  it('flags a cast to any and a suppressed TypeScript error as needing a look', () => {
    const report = scanOf({
      'src/shell/read.ts': [
        'export function count(value: unknown): number {',
        '  return (value as any).count;',
        '}',
        '// @ts-ignore',
        'export const missing = 1;',
      ].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['escape/as-any@src/shell/read.ts:2', 'escape/ts-ignore@src/shell/read.ts:4']);
    assert.equal(report.counts.verdict, 'needs a look');
  });

  it('blocks a python type ignore comment', () => {
    const report = scanOf({
      'app/shell/read.py': ['value = unknown  # type: ignore', 'print(value)'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['escape/type-ignore@app/shell/read.py:1']);
  });

  it('blocks a whole-file TypeScript suppression', () => {
    const report = scanOf({
      'src/shell/read.ts': ['// @ts-nocheck', 'export const missing = 1;'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['escape/ts-ignore@src/shell/read.ts:1']);
  });

  it('blocks a pyright suppression in Python', () => {
    const report = scanOf({
      'app/shell/read.py': ['value = unknown  # pyright: ignore', 'print(value)'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['escape/type-ignore@app/shell/read.py:1']);
  });

  it('warns on a switch with no default and no never check', () => {
    const report = scanOf({
      'src/shell/label.ts': [
        'export function label(status: string): string {',
        '  switch (status) {',
        "    case 'paid':",
        "      return 'paid';",
        '  }',
        "  return 'unknown';",
        '}',
      ].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['escape/non-exhaustive-switch@src/shell/label.ts:2']);
    assert.equal(report.counts.verdict, 'clean');
  });

  it('leaves an exhausted switch and a test file alone', () => {
    const report = scanOf({
      'src/shell/label.ts': [
        'export function label(status: string): string {',
        '  switch (status) {',
        "    case 'paid':",
        "      return 'paid';",
        '    default:',
        '      throw new Error(`unexpected ${status}`);',
        '  }',
        '}',
      ].join('\n'),
      'test/label.test.ts': ['const value = (input as any).id;', 'export const kept = value;'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), []);
  });
});
