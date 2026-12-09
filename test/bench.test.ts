import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const BENCH = join(ROOT, 'bench', 'run.mjs');
const roots: string[] = [];

/**
 * Intent: the benchmark times the real gates, counts failures instead of
 * hiding them, and refuses bad input before it spawns anything. A timed-out
 * run is an error exit, never a fast median.
 */
describe('benchmark', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('times scan, verifies its exit, and writes parseable results', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pippy-bench-'));
    roots.push(dir);
    const out = join(dir, 'nested', 'results.json');
    const result = bench('--only', 'scan', '--runs', '1', '--warmup', '0', '--out', out);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /scan · median \d+ ms · range \d+-\d+ ms · 1 runs · 0 errors/);
    const report = JSON.parse(readFileSync(out, 'utf8')) as {
      errors: number;
      nativeCachePresent: boolean;
      subjects: { scan: { medianMs: number; runs: { ok: boolean }[] } };
    };
    assert.equal(report.errors, 0);
    assert.equal(typeof report.nativeCachePresent, 'boolean');
    assert.equal(report.subjects.scan.runs[0]?.ok, true);
    assert.ok(report.subjects.scan.medianMs > 0);
  });

  it('counts a spawn timeout as an error, not as a result', () => {
    const result = bench('--only', 'scan', '--runs', '1', '--warmup', '0', '--timeout-ms', '1');
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stdout, /1 runs · 1 errors/);
    assert.match(result.stderr, /timed out/);
  });

  it('refuses invalid runs, subjects and flags before any subject runs', () => {
    for (const [args, pattern] of [
      [['--runs', '0'], /--runs must be between/],
      [['--runs', '2.5'], /--runs needs a whole number/],
      [['--runs', '-1'], /--runs needs a whole number/],
      [['--only', 'bogus'], /--only must be/],
      [['--bogus'], /unknown option/],
      [['--runs', '--only'], /--runs needs a value/],
    ] as const) {
      const result = bench(...args);
      assert.equal(result.status, 2, args.join(' '));
      assert.match(result.stderr, pattern, args.join(' '));
    }
  });
});

function bench(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [BENCH, ...args], { cwd: ROOT, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
