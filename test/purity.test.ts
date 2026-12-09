import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { scanOf, rulesOf } from './helpers/sensors.js';

/**
 * Intent, from the approved plan: Deterministic Core purity - no clock, unseeded
 * randomness, I/O, environment or database inside Core, while the Shell stays free.
 */
describe('deterministic core purity sensor', () => {
  it('blocks the clock and unseeded randomness in Core', () => {
    const report = scanOf({
      'src/core/order.ts': ['export function stamp() {', '  return { at: Date.now(), id: Math.random() };', '}'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['purity/clock@src/core/order.ts:2', 'purity/random@src/core/order.ts:2']);
    assert.match(report.findings[0]?.message ?? '', /pass the time in from the shell/);
  });

  it('blocks the network and the environment in Core', () => {
    const report = scanOf({
      'src/core/fetch-order.ts': ['export async function load(id: string) {', "  const base = process.env.BASE;", "  return fetch(`${base}/${id}`);", '}'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['purity/io@src/core/fetch-order.ts:2', 'purity/io@src/core/fetch-order.ts:3']);
  });

  it('blocks a filesystem or database import from Core', () => {
    const report = scanOf({
      'src/core/read.ts': ["import { readFileSync } from 'node:fs';", 'export const read = readFileSync;'].join('\n'),
      'src/core/orders.ts': ["import { Pool } from 'pg';", 'export const pool = Pool;'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['purity/db@src/core/orders.ts:1', 'purity/io@src/core/read.ts:1']);
  });

  it('allows a deterministic hash in Core and the same calls in the Shell', () => {
    const report = scanOf({
      'src/core/digest.ts': ["import { createHash } from 'node:crypto';", 'export const digest = createHash;'].join('\n'),
      'src/shell/clock.ts': ['export function now() {', '  return { at: Date.now(), id: Math.random() };', '}'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), []);
  });

  it('ignores a clock read written inside a multi-line template', () => {
    const report = scanOf({
      'src/core/message.ts': ['const message = `built', 'at Date.now()', '`;', 'export const at = Date.now();'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['purity/clock@src/core/message.ts:4']);
  });

  it('blocks dynamic execution in Core', () => {
    const report = scanOf({
      'src/core/run.ts': ['export const run = (code: string) => eval(code);', "export const build = (body: string) => new Function(body);"].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['purity/io@src/core/run.ts:1', 'purity/io@src/core/run.ts:2']);
  });

  it('blocks a run-time module import in a Python core', () => {
    const report = scanOf({
      'src/core/load.py': ["import importlib", "mod = importlib.import_module('os')", "other = __import__('sys')"].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), ['purity/io@src/core/load.py:2', 'purity/io@src/core/load.py:3']);
  });

  it('blocks the clock in a Clean Architecture entity and use case', () => {
    const report = scanOf({
      'src/domain/entities/order.ts': ['export function placedAt() {', '  return new Date();', '}'].join('\n'),
      'src/application/use-cases/place-order.ts': ['export function place() {', '  return Date.now();', '}'].join('\n'),
      'src/infrastructure/db.ts': ['export const pool = 1;'].join('\n'),
    });
    assert.deepEqual(rulesOf(report.findings), [
      'purity/clock@src/application/use-cases/place-order.ts:2',
      'purity/clock@src/domain/entities/order.ts:2',
    ]);
  });
});
