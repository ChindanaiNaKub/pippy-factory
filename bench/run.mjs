#!/usr/bin/env node
// pippy-factory: a timing benchmark for the gates a user waits on.
// It spawns the real CLI, counts every failure, and refuses to report a
// median for a run whose output does not prove the work happened.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus, loadavg, platform } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'dist', 'src', 'cli', 'main.js');
const SUBJECTS = {
  scan: { args: ['scan', '--agent'], marker: null },
  prove: { args: ['prove', '--no-mutants'], marker: 'invariants' },
};

function intInRange(flag, value, min, max) {
  if (!/^\d+$/.test(value)) throw new Error(`${flag} needs a whole number`);
  const number = Number(value);
  if (number < min || number > max) throw new Error(`${flag} must be between ${min} and ${max}`);
  return number;
}

function lacksValue(value) {
  return value === undefined || value.startsWith('--');
}

function options(argv) {
  const out = { runs: 5, warmup: 1, only: 'all', out: undefined, timeoutMs: 180_000 };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (VALUE_FLAGS.has(flag)) {
      const value = argv[i + 1];
      if (lacksValue(value)) throw new Error(`${flag} needs a value`);
      if (flag === '--out') out.out = value;
      else if (flag === '--runs') out.runs = intInRange(flag, value, 1, 25);
      else if (flag === '--warmup') out.warmup = intInRange(flag, value, 0, 3);
      else if (flag === '--timeout-ms') out.timeoutMs = intInRange(flag, value, 1, 3_600_000);
      else if (flag === '--only') {
        if (value !== 'all' && !(value in SUBJECTS)) throw new Error('--only must be scan, prove or all');
        out.only = value;
      }
      i += 1;
    } else throw new Error(`unknown option: ${flag}`);
  }
  return out;
}

const VALUE_FLAGS = new Set(['--out', '--runs', '--warmup', '--only', '--timeout-ms']);

function runSubject(name, timeoutMs) {
  const subject = SUBJECTS[name];
  const start = performance.now();
  const run = spawnSync(process.execPath, [CLI, ...subject.args], {
    cwd: ROOT, encoding: 'utf8', timeout: timeoutMs,
  });
  const wallMs = performance.now() - start;
  const text = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  const problems = [];
  if (run.error) problems.push(run.error.code === 'ETIMEDOUT' ? `timed out after ${timeoutMs} ms` : run.error.message);
  if (run.status !== 0) problems.push(`exit ${run.status ?? 'none'}${run.signal ? ` (${run.signal})` : ''}`);
  if (subject.marker !== null && !text.includes(subject.marker)) problems.push(`missing output "${subject.marker}"`);
  return { ms: Math.round(wallMs), ok: problems.length === 0, problems };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function summarize(runs) {
  const ms = runs.map((run) => run.ms);
  return {
    runs, medianMs: median(ms), minMs: Math.min(...ms), maxMs: Math.max(...ms),
    spreadMs: Math.max(...ms) - Math.min(...ms), errors: runs.filter((run) => !run.ok).length,
  };
}

function writeResults(path, report) {
  const target = resolve(path);
  if (existsSync(target) && statSync(target).isDirectory()) throw new Error('--out is a directory');
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.tmp-${process.pid}`;
  try {
    writeFileSync(tmp, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    renameSync(tmp, target);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function main() {
  let opts;
  try {
    opts = options(process.argv.slice(2));
    if (!existsSync(CLI)) throw new Error(`no built CLI at ${CLI}; run npm run build`);
  } catch (error) {
    process.stderr.write(`pippy bench · ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  const names = opts.only === 'all' ? Object.keys(SUBJECTS) : [opts.only];
  const collected = Object.fromEntries(names.map((name) => [name, []]));
  for (let round = 0; round < opts.warmup; round += 1) {
    for (const name of names) runSubject(name, opts.timeoutMs);
  }
  for (let round = 0; round < opts.runs; round += 1) {
    for (const name of names) collected[name].push(runSubject(name, opts.timeoutMs));
  }
  const subjects = Object.fromEntries(names.map((name) => [name, summarize(collected[name])]));
  const errors = names.reduce((sum, name) => sum + subjects[name].errors, 0);
  const report = {
    runs: opts.runs, warmup: opts.warmup, timeoutMs: opts.timeoutMs, errors,
    nativeCachePresent: existsSync(join(ROOT, '.pippy', 'native.json')),
    node: process.version, platform: platform(), cores: cpus().length,
    loadavg: loadavg().map((value) => Math.round(value * 100) / 100), subjects,
  };
  for (const name of names) {
    const s = subjects[name];
    const spreadNote = s.spreadMs > s.medianMs ? ' · SPREAD EXCEEDS MEDIAN: inconclusive' : '';
    process.stdout.write(
     (`${name} · median ${s.medianMs} ms · range ${s.minMs}-${s.maxMs} ms · ${s.runs.length} runs · ${s.errors} errors${spreadNote}\n`),
    );
    for (const run of s.runs.filter((entry) => !entry.ok)) {
      process.stderr.write(`${name} · failed at ${run.ms} ms · ${run.problems.join('; ')}\n`);
    }
  }
  if (opts.out !== undefined) {
    try {
      writeResults(opts.out, report);
      process.stdout.write(`results ${resolve(opts.out)}\n`);
    } catch (error) {
      process.stderr.write(`pippy bench · cannot write --out: ${error instanceof Error ? error.message : String(error)}\n`);
      return 1;
    }
  }
  return errors > 0 ? 1 : 0;
}

process.exit(main());
