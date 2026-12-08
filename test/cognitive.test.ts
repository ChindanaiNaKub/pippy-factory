import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { scanOf, rulesOf } from './helpers/sensors.js';

/**
 * Intent, from the approved plan and Q3 ("warn on style"): cognitive-load
 * detectors report shapes that are expensive to read, and never block a change.
 */
describe('cognitive load sensor', () => {
  it('warns when conditions and loops nest more than three deep', () => {
    const report = scanOf({
      'src/shell/route.ts': [
        'export function route(a: boolean, b: string[], c: boolean, d: boolean) {',
        '  if (a) {',
        '    for (const item of b) {',
        '      while (c) {',
        '        if (d) {',
        '          return item;',
        '        }',
        '      }',
        '    }',
        '  }',
        '  return undefined;',
        '}',
      ].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['cognition/nesting@src/shell/route.ts:6']);
    assert.equal(report.counts.verdict, 'clean');
  });

  it('leaves the early-return version alone', () => {
    const report = scanOf({
      'src/shell/route.ts': [
        'export function route(a: boolean, b: string[], c: boolean, d: boolean) {',
        '  if (!a) return undefined;',
        '  for (const item of b) {',
        '    if (c && d) return item;',
        '  }',
        '  return undefined;',
        '}',
      ].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), []);
  });

  it('warns when a function only forwards its arguments', () => {
    const report = scanOf({
      'src/shell/orders.ts': [
        'export function findOrder(id: string) {',
        '  return load(id);',
        '}',
        'export function load(id: string) {',
        "  return { id };",
        '}',
      ].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['structure/shallow-wrapper@src/shell/orders.ts:1']);
  });

  it('warns on a condition joining four tests and on a deep hierarchy', () => {
    const report = scanOf({
      'src/shell/decide.ts': ['export function decide(a: boolean, b: boolean, c: boolean, d: boolean) {', '  if (a && b && c && d) {', '    return 1;', '  }', '  return 0;', '}'].join('\n'),
      'src/shell/shapes.ts': [
        'class Base {',
        '  readonly kind = 1;',
        '}',
        'class Middle extends Base {',
        '  readonly size = 2;',
        '}',
        'class Leaf extends Middle {',
        '  readonly leaf = 3;',
        '}',
      ].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), [
      'cognition/compound-condition@src/shell/decide.ts:2',
      'cognition/deep-inheritance@src/shell/shapes.ts:7',
    ]);
  });

  it('stops at a cyclic hierarchy instead of recursing', () => {
    const report = scanOf({
      'src/shell/a.ts': ['class A extends C {', '  readonly a = 1;', '}'].join('\n'),
      'src/shell/b.ts': ['class B extends A {', '  readonly b = 2;', '}'].join('\n'),
      'src/shell/c.ts': ['class C extends B {', '  readonly c = 3;', '}'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), [
      'cognition/deep-inheritance@src/shell/a.ts:1',
      'cognition/deep-inheritance@src/shell/b.ts:1',
      'cognition/deep-inheritance@src/shell/c.ts:1',
    ]);
  });

  it('keeps two joined tests and a forwarding call that adds a decision quiet', () => {
    const report = scanOf({
      'src/shell/decide.ts': ['export function decide(a: boolean, b: boolean) {', '  if (a && b) {', '    return 1;', '  }', '  return 0;', '}'].join('\n'),
      'src/shell/orders.ts': [
        'export function findOrder(id: string) {',
        '  if (id.length === 0) return undefined;',
        '  return load(id);',
        '}',
        'export function load(id: string) {',
        "  return { id };",
        '}',
      ].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), []);
  });
});
