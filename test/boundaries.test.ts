import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { scanOf, rulesOf } from './helpers/sensors.js';

/**
 * Intent, from the approved plan: AST Dependency Rule - an inner layer never
 * imports an outer one - for both the Core/Shell split and Clean Architecture.
 */
describe('dependency rule sensor', () => {
  it('flags a Core file that imports the Shell as needing a look', () => {
    const report = scanOf({
      'src/core/order.ts': ["import { saveOrder } from '../shell/store.js';", 'export function place(id: string) {', "  return saveOrder(`${id}-pending`);", '}'].join('\n'),
      'src/shell/store.ts': ['export function saveOrder(id: string) {', '  return id;', '}'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['boundary/import@src/core/order.ts:1']);
    assert.equal(report.counts.verdict, 'needs a look');
    assert.equal(report.counts.blocking, 0);
    assert.match(report.findings[0]?.message ?? '', /Core imports Shell \(\.\.\/shell\/store\.js\)/);
    // Intent: the finding names the exact edge the resolved profile forbids.
    assert.match(report.findings[0]?.message ?? '', /Core -> Shell is an edge the core-shell profile forbids/);
  });

  it('allows the Shell to import Core and a layer to import itself', () => {
    const report = scanOf({
      'src/core/order.ts': ['export function total(items: number[]) {', '  return items.length;', '}'].join('\n'),
      'src/core/money.ts': ["import { total } from './order.js';", 'export const sum = total;'].join('\n'),
      'src/shell/store.ts': ["import { total } from '../core/order.js';", 'export const save = total;'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), []);
  });

  it('blocks an entity that imports infrastructure in a Clean Architecture project', () => {
    const report = scanOf({
      'src/domain/entities/order.ts': ["import { pool } from '../../infrastructure/db.js';", 'export function total() {', '  return pool;', '}'].join('\n'),
      'src/application/use-cases/place-order.ts': ["import { total } from '../../domain/entities/order.js';", 'export const place = total;'].join('\n'),
      'src/infrastructure/db.ts': ['export const pool = 1;'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['boundary/import@src/domain/entities/order.ts:1']);
  });

  it('resolves a python package import to its file', () => {
    const report = scanOf({
      'app/domain/order.py': ['import app.infra.db', '', 'def total():', '    return 1'].join('\n'),
      'app/infra/db.py': ['POOL = 1'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['boundary/import@app/domain/order.py:1']);
  });

  it('blocks a formatter-split multiline import from Core to Shell', () => {
    const report = scanOf({
      'src/core/order.ts': ['import {', '  saveOrder,', "} from '../shell/store.js';", 'export const total = saveOrder;'].join('\n'),
      'src/shell/store.ts': 'export const saveOrder = 1;\n',
    });
    assert.deepEqual(rulesOf(report.findings), ['boundary/import@src/core/order.ts:1']);
  });

  it('blocks a multiline import whose from clause sits on the next line', () => {
    const report = scanOf({
      'src/core/order.ts': ["import { saveOrder } from", "  '../shell/store.js';", 'export const total = saveOrder;'].join('\n'),
      'src/shell/store.ts': 'export const saveOrder = 1;\n',
    });
    assert.deepEqual(rulesOf(report.findings), ['boundary/import@src/core/order.ts:1']);
  });

  it('blocks a multiline dynamic import from Core to Shell', () => {
    const report = scanOf({
      'src/core/order.ts': ['export const load = () => import(', "  '../shell/store.js'", ');'].join('\n'),
      'src/shell/store.ts': 'export const saveOrder = 1;\n',
    });
    assert.deepEqual(rulesOf(report.findings), ['boundary/import@src/core/order.ts:1']);
  });

  it('blocks a bare root-relative specifier from Core to Shell', () => {
    const report = scanOf({
      'src/core/order.ts': ["import { saveOrder } from 'src/shell/store.js';", 'export const total = saveOrder;'].join('\n'),
      'src/shell/store.ts': 'export const saveOrder = 1;\n',
    });
    assert.deepEqual(rulesOf(report.findings), ['boundary/import@src/core/order.ts:1']);
  });

  it('resolves a src-layout python import to its file', () => {
    const report = scanOf({
      'src/app/domain/order.py': ['import app.infra.db', '', 'def total():', '    return 1'].join('\n'),
      'src/app/infra/db.py': ['POOL = 1'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['boundary/import@src/app/domain/order.py:1']);
  });

  it('ignores a specifier it cannot resolve instead of guessing a layer', () => {
    const report = scanOf({
      'src/core/order.ts': ["import { z } from 'zod';", 'export const schema = z;'].join('\n'),
      'src/shell/store.ts': ['export const store = 1;'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), []);
  });
});
