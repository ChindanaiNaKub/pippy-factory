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

  it('blocks a hollow test whose body holds a blank line', () => {
    const report = scanOf({
      'test/order.test.ts': ["it('saves an order', () => {", '  const order = make();', '', '  save(order);', '});'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['test/hollow@test/order.test.ts:1']);
  });

  it('leaves finished code quiet', () => {
    const report = scanOf({
      'src/shell/load.ts': ['export function load(id: string) {', '  try {', '    return read(id);', '  } catch (error) {', '    throw new Error(`load failed: ${String(error)}`);', '  }', '}'].join('\n'),
      'test/load.test.ts': ["it('loads an order', () => {", '  assert.equal(load("1"), undefined);', '});'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), []);
  });
});
