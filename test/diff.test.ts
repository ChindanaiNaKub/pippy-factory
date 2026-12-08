import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergeScopes, parseUnifiedDiff, wholeFiles, withinScope } from '../src/core/index.js';

/**
 * Intent, from the approved plan: diff-scoped sensors report what the change
 * introduced. Reading git's diff is what makes that possible, so its line
 * numbering is stated here once for every rule.
 */
describe('diff scope parser', () => {
  const text = [
    'diff --git a/src/core/order.ts b/src/core/order.ts',
    'index 1111111..2222222 100644',
    '--- a/src/core/order.ts',
    '+++ b/src/core/order.ts',
    '@@ -2,0 +3,2 @@',
    '+  return Date.now();',
    '+}',
    '@@ -10 +12 @@',
    '-const old = 1;',
    '+const current = 1;',
  ].join('\n');

  it('numbers only the added lines of each hunk', () => {
    const scope = parseUnifiedDiff(text);
    assert.deepEqual([...(scope.changed.get('src/core/order.ts') ?? [])].sort((a, b) => a - b), [3, 4, 12]);
  });

  it('keeps findings whose line the change touched and drops the rest', () => {
    const scope = parseUnifiedDiff(text);
    const findings = [
      { path: 'src/core/order.ts', line: 2 },
      { path: 'src/core/order.ts', line: 3 },
      { path: 'src/shell/store.ts', line: 3 },
    ];
    assert.deepEqual(
      withinScope(findings, scope).map((entry) => `${entry.path}:${entry.line}`),
      ['src/core/order.ts:3'],
    );
  });

  it('treats every line of an untracked file as new and merges scopes', () => {
    const untracked = wholeFiles([{ path: 'src/core/new.ts', lines: 3 }]);
    const merged = mergeScopes(parseUnifiedDiff(text), untracked);
    assert.deepEqual([...(merged.changed.get('src/core/new.ts') ?? [])], [1, 2, 3]);
    assert.equal(merged.changed.get('src/core/order.ts')?.has(12), true);
  });
});
