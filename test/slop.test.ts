import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { scanOf, rulesOf } from './helpers/sensors.js';

/**
 * Intent, from the approved plan: diff-scoped AI-slop sensors block changes that
 * look finished when they are not - an import of nothing, a swallowed error, a
 * stub, a secret, or a test that asserts nothing.
 */
describe('slop sensor', () => {
  it('blocks an import of a file that is not there', () => {
    const report = scanOf({
      'src/shell/load.ts': ["import { store } from './missing.js';", 'export const load = store;'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['integrity/phantom-import@src/shell/load.ts:1']);
    assert.match(report.findings[0]?.message ?? '', /not a file in this project/);
  });

  it('blocks an empty catch and a python except that passes', () => {
    const report = scanOf({
      'src/shell/load.ts': ['export function load() {', '  try {', '    return read();', '  } catch {', '  }', '}'].join('\n'),
      'app/shell/load.py': ['def load():', '    try:', '        return read()', '    except Exception:', '        pass'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), [
      'integrity/swallowed-error@app/shell/load.py:4',
      'integrity/swallowed-error@src/shell/load.ts:4',
    ]);
  });

  it('blocks a stub marker and a real credential in source', () => {
    const report = scanOf({
      'src/shell/orders.ts': ['export function save(order) {', '  // TODO: persist this', '  return order;', '}'].join('\n'),
      'src/shell/client.ts': ["const apiKey = 'sk-live-abcdefghijklmnop';", 'export default apiKey;'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), [
      'integrity/secret@src/shell/client.ts:1',
      'integrity/stub@src/shell/orders.ts:2',
    ]);
  });

  it('blocks a test that asserts nothing and a skipped test', () => {
    const report = scanOf({
      'test/order.test.ts': [
        "it('saves an order', () => {",
        '  save({ id: 1 });',
        '});',
        "test.skip('cancels an order', () => {",
        '  assert.equal(cancel(), true);',
        '});',
      ].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), [
      'test/focused@test/order.test.ts:4',
      'test/hollow@test/order.test.ts:1',
    ]);
  });

  it('judges a parameterized test by its test body, not its table', () => {
    const report = scanOf({
      'test/order.test.ts': [
        'it.each([',
        '  [1, 2],',
        '  [3, 4],',
        "])('adds %i and %i', (left, right) => {",
        '  assert.equal(add(left, right), left + right);',
        '});',
      ].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), []);
  });

  it('still reports a parameterized test that asserts nothing', () => {
    const report = scanOf({
      'test/order.test.ts': ["it.each([[1, 2]])('adds', (left, right) => {", '  add(left, right);', '});'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['test/hollow@test/order.test.ts:1']);
  });

  it('reports only or skip behind a modifier chain', () => {
    const report = scanOf({
      'test/order.test.ts': [
        "it.skip.each([[1]])('skips', (value) => {",
        '  assert.equal(value, 1);',
        '});',
        "describe.only.each([[2]])('suite', (value) => {",
        '  assert.equal(value, 2);',
        '});',
      ].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), [
      'test/focused@test/order.test.ts:1',
      'test/focused@test/order.test.ts:4',
    ]);
  });

  it('blocks a hollow test whose body holds a blank line', () => {
    const report = scanOf({
      'test/order.test.ts': ["it('saves an order', () => {", '  const order = make();', '', '  save(order);', '});'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['test/hollow@test/order.test.ts:1']);
  });

  it('does not read a regex test call as a test declaration', () => {
    const source = [
      "import { it } from 'node:test';",
      "it('names the reason', () => {",
      "  assert.ok(/cannot lower revision/.test(reason));",
      '});',
    ].join('\n');
    assert.deepEqual(rulesOf(scanOf({ 'test/reason.test.ts': source }).findings), []);
  });

  it('leaves finished code quiet', () => {
    const report = scanOf({
      'src/shell/load.ts': ['export function load(id: string) {', '  try {', '    return read(id);', '  } catch (error) {', '    throw new Error(`load failed: ${String(error)}`);', '  }', '}'].join('\n'),
      'test/load.test.ts': ["it('loads an order', () => {", '  assert.equal(load("1"), undefined);', '});'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), []);
  });
});
