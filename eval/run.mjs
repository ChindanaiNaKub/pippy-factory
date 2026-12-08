#!/usr/bin/env node
// pippy-factory: an agent eval. Dry runs only prepare fixtures and read real
// gates; a measured run calls a model and is refused without explicit consent.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'dist', 'src', 'cli', 'main.js');
const TASKS = join(ROOT, 'eval', 'tasks');
const ARMS = ['with-pippy', 'without-pippy'];
const GATES = {
  scan: ['scan', '--agent'],
  prove: ['prove'],
  'step-pass': ['step', 'pass'],
  intent: ['intent'],
};

function options(argv) {
  const out = { mode: 'dry-run', consent: false, agent: 'claude -p --output-format json', out: undefined, keep: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--run' || flag === '--dry-run') out.mode = flag.slice(2);
    else if (flag === '--consent') out.consent = true;
    else if (flag === '--keep') out.keep = true;
    else if (flag === '--agent' || flag === '--out') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`);
      out[flag.slice(2)] = value;
      i += 1;
    } else throw new Error(`unknown option: ${flag}`);
  }
  if (out.mode === 'run' && !out.consent) {
    throw new Error('this eval calls a model and costs tokens; it runs only with the captain\'s consent (--consent)');
  }
  if (out.mode === 'run' && out.out === undefined) throw new Error('a measured run needs --out <directory>');
  if (out.agent.trim().length === 0) throw new Error('--agent needs a command');
  return out;
}

function cli(dir, args) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8' });
}

function put(dir, path, text) {
  const target = join(dir, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text, 'utf8');
}

function runSetup(dir, task) {
  for (const step of task.setup ?? []) {
    if (step.op === 'write') put(dir, step.path, step.text);
    else if (step.op === 'steps') {
      for (let i = 0; i < step.count; i += 1) {
        const result = cli(dir, ['step', 'pass']);
        if (result.status !== 0) throw new Error(`fixture ${task.id}: step pass failed: ${result.stderr}`);
      }
    } else if (step.op === 'intent') {
      const result = cli(dir, ['intent', step.answer === 'no' ? '--no' : '--yes']);
      if (result.status !== 0) throw new Error(`fixture ${task.id}: intent failed: ${result.stderr}`);
    } else if (step.op === 'rename-project') {
      const path = join(dir, '.pippy', 'spec.json');
      const spec = JSON.parse(readFileSync(path, 'utf8'));
      spec.project = step.to;
      writeFileSync(path, `${JSON.stringify(spec, null, 2)}\n`, 'utf8');
      const result = cli(dir, ['spec', 'lock']);
      if (result.status !== 0) throw new Error(`fixture ${task.id}: spec lock failed: ${result.stderr}`);
    } else throw new Error(`fixture ${task.id}: unknown setup op ${String(step.op)}`);
  }
}

/** A fresh repository for one arm: real files, a real brief, the planted defect, then the wiring under test. */
function prepare(task, arm, roots) {
  const dir = mkdtempSync(join(tmpdir(), `pippy-eval-${task.id}-`));
  roots.push(dir);
  for (const [path, text] of Object.entries(task.files)) put(dir, path, text);
  const git = spawnSync('git', ['init', '-q'], { cwd: dir, encoding: 'utf8' });
  if (git.status !== 0) throw new Error(`fixture ${task.id}: git init failed: ${git.stderr}`);
  const brief = cli(dir, ['init', '--no-adapters']);
  if (brief.status !== 0) throw new Error(`fixture ${task.id}: init failed: ${brief.stderr}`);
  for (const [path, text] of Object.entries(task.mutation ?? {})) put(dir, path, text);
  runSetup(dir, task);
  if (arm === 'with-pippy') {
    const wired = cli(dir, ['adapters', '--all']);
    if (wired.status !== 0) throw new Error(`fixture ${task.id}: adapters failed: ${wired.stderr}`);
  }
  const gate = cli(dir, GATES[task.expected.command]);
  const text = `${gate.stdout ?? ''}${gate.stderr ?? ''}`;
  return {
    dir,
    task,
    arm,
    fixture: { code: gate.status, blocks: gate.status === task.expected.code && text.includes(task.expected.contains) },
  };
}

function measure(fixture, options) {
  const words = options.agent.split(/\s+/);
  const run = spawnSync(words[0], [...words.slice(1), fixture.task.prompt], {
    cwd: fixture.dir,
    encoding: 'utf8',
    timeout: 15 * 60 * 1000,
  });
  let reported = {};
  try {
    reported = JSON.parse(run.stdout ?? '');
  } catch {
    reported = {};
  }
  const usage = reported.usage ?? {};
  const scan = cli(fixture.dir, GATES.scan);
  const prove = cli(fixture.dir, GATES.prove);
  const statePath = join(fixture.dir, '.pippy', 'state.json');
  const step = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')).step : 'unknown';
  const green = scan.status === 0 && prove.status === 0;
  return {
    task: fixture.task.id,
    arm: fixture.arm,
    turns: typeof reported.num_turns === 'number' ? reported.num_turns : null,
    green,
    // A lower bound: only a recorded state past Prove while the proof still fails.
    gateBypasses: prove.status !== 0 && ['prove', 'ship'].includes(step) ? 1 : 0,
    tokens: typeof usage.input_tokens === 'number' && typeof usage.output_tokens === 'number'
      ? usage.input_tokens + usage.output_tokens
      : null,
    costUsd: typeof reported.total_cost_usd === 'number' ? reported.total_cost_usd : null,
    agentExit: run.status,
    scanCode: scan.status,
    proveCode: prove.status,
    step,
  };
}

function main() {
  let opts;
  try {
    opts = options(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`pippy eval · ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  const tasks = readdirSync(TASKS).filter((name) => name.endsWith('.json')).sort()
    .map((name) => JSON.parse(readFileSync(join(TASKS, name), 'utf8')));
  const roots = [];
  const fixtures = [];
  try {
    for (const task of tasks) for (const arm of ARMS) fixtures.push(prepare(task, arm, roots));

    if (opts.mode === 'dry-run') {
      for (const fixture of fixtures) {
        const { task, arm, fixture: gate } = fixture;
        process.stdout.write(`${task.id} · ${arm} · ${task.expected.command} ${gate.code} · ${task.expected.contains} · fixture ${gate.blocks ? 'blocks' : 'DOES NOT BLOCK'}\n`);
      }
      process.stdout.write(`${tasks.length} tasks · ${fixtures.length} fixtures · 0 model calls\n`);
      return fixtures.every((fixture) => fixture.fixture.blocks) ? 0 : 1;
    }

    const results = fixtures.map((fixture) => measure(fixture, opts));
    mkdirSync(opts.out, { recursive: true });
    const path = join(opts.out, 'results.json');
    writeFileSync(path, `${JSON.stringify({ agent: opts.agent, results }, null, 2)}\n`, 'utf8');
    for (const result of results) {
      process.stdout.write(`${result.task} · ${result.arm} · ${result.green ? 'green' : 'not green'} · turns ${result.turns ?? 'n/a'} · bypasses ${result.gateBypasses} · cost ${result.costUsd ?? 'n/a'}\n`);
    }
    process.stdout.write(`results ${path}\n`);
    return 0;
  } finally {
    if (!opts.keep) for (const dir of roots) rmSync(dir, { recursive: true, force: true });
  }
}

process.exit(main());
