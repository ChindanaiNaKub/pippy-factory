import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';
import { createSpecLock, type FactorySpec } from '../src/core/spec.js';

const CLI = fileURLToPath(new URL('../src/cli/main.js', import.meta.url));
const roots: string[] = [];

/**
 * Intent, from the captain's words ("understand under 2 seconds", "invariants
 * rule it out") and PIF-3 part 3: the real command proves a project in at most
 * four lines, names one seed to replay a failure, and refuses a spec or a trace
 * that was edited to skip a gate.
 */
describe('pippy prove end to end', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('keeps a fixture in its own repository whatever repository git is handed', () => {
    const elsewhere = mkdtempSync(join(tmpdir(), 'pippy-hook-'));
    const objects = mkdtempSync(join(tmpdir(), 'pippy-hook-objects-'));
    roots.push(elsewhere, objects);
    git(elsewhere, 'init', '-q', '--bare');

    for (const handed of [
      { name: 'GIT_DIR', value: elsewhere },
      { name: 'GIT_WORK_TREE', value: elsewhere },
      { name: 'GIT_OBJECT_DIRECTORY', value: join(objects, 'objects') },
    ]) {
      const saved = process.env[handed.name];
      process.env[handed.name] = handed.value;
      try {
        const root = repo({ 'package.json': JSON.stringify({ name: 'hook-env', scripts: {} }) });
        assert.match(fixtureTree(root), /^package\.json$/m, `${handed.name} moved the fixture's commit`);
      } finally {
        if (saved === undefined) delete process.env[handed.name];
        else process.env[handed.name] = saved;
      }
    }
    assert.equal(gitSucceeds(elsewhere, 'rev-parse', '--verify', 'HEAD'), false, 'the repository git was handed received no fixture commit');

    const saved = process.env['GIT_DIR'];
    process.env['GIT_DIR'] = elsewhere;
    try {
      assert.equal(run(briefed('hook-env'), 'prove').status, 0, 'a briefed fixture proves while git is pointed elsewhere');
    } finally {
      if (saved === undefined) delete process.env['GIT_DIR'];
      else process.env['GIT_DIR'] = saved;
    }
  });

  it('proves a briefed project in two lines and names its replay command', () => {
    const root = briefed('clean');

    const result = run(root, 'prove');
    assert.equal(result.status, 0, result.stderr);
    const lines = result.stdout.trim().split('\n');
    assert.equal(lines.length, 3);
    assert.match(lines[0] ?? '', /^pippy prove · pass · 6 invariants · 4\/4 transitions · 8 seeds · \d+ moves · spec sha256 [0-9a-f]{12}$/);
    assert.equal(lines[1], '  rules proven · 34/34 RED · 4/4 GREEN · 0 gaps');
    assert.match(lines[2] ?? '', /replay with pippy prove --seed pippy/);
  });

  it('replays the same seed to the same report', () => {
    const root = briefed('replay');

    const first = run(root, 'prove', '--json');
    const again = run(root, 'prove', '--json');
    assert.equal(first.status, 0, first.stderr);
    assert.equal(again.stdout, first.stdout);
  });

  it('blocks prove when the project test command fails, and caches by tree', () => {
    const root = repo({
      'package.json': JSON.stringify({ name: 'native', scripts: { test: 'node -e "process.exit(3)"' } }),
      'src/core/order.ts': 'export const total = (items: number[]) => items.length;\n',
      'test/order.test.ts': 'import assert from "node:assert/strict";\nassert.equal(1, 1);\n',
    });
    assert.equal(run(root, 'init').status, 0);

    const proved = run(root, 'prove');
    assert.equal(proved.status, 2, proved.stdout);
    assert.match(proved.stdout, /native · npm test failed/);

    const again = run(root, 'prove');
    assert.equal(again.status, 2, again.stdout);
    assert.match(again.stdout, /native · npm test failed/);
  });

  it('runs a passing native command once per tree', () => {
    const root = repo({
      'package.json': JSON.stringify({
        name: 'native-once',
        scripts: { test: "node -e \"require('node:fs').appendFileSync('runs.txt', 'x\\n')\"" },
      }),
      'src/core/order.ts': 'export const total = (items: number[]) => items.length;\n',
      'test/order.test.ts': 'import assert from "node:assert/strict";\nassert.equal(1, 1);\n',
    });
    assert.equal(run(root, 'init').status, 0);

    assert.equal(run(root, 'prove').status, 0);
    assert.equal(run(root, 'prove').status, 0);
    assert.equal(readFileSync(join(root, 'runs.txt'), 'utf8'), 'x\n');
  });

  it('re-runs the native command when its script body changes', () => {
    const root = repo({
      'package.json': JSON.stringify({ name: 'native-body', scripts: { test: 'node -e "process.exit(3)"' } }),
      'src/core/order.ts': 'export const total = (items: number[]) => items.length;\n',
      'test/order.test.ts': 'import assert from "node:assert/strict";\nassert.equal(1, 1);\n',
    });
    assert.equal(run(root, 'init').status, 0);
    assert.equal(run(root, 'prove').status, 2);

    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'native-body', scripts: { test: 'node -e ""' } }));
    assert.equal(run(root, 'prove').status, 0);
  });

  it('blocks prove when a project mutant survives its test suite', () => {
    const root = repo({
      'package.json': JSON.stringify({ name: 'mutant-proj', scripts: { test: 'node --test' } }),
      'src/core/item.mjs': 'export const atMost = (a, b) => a <= b;\n',
      'test/check.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { atMost } from '../src/core/item.mjs';\ntest('far case only', () => { assert.equal(atMost(2, 1), false); });\n",
    });
    assert.equal(run(root, 'init').status, 0);
    writeFileSync(
      join(root, '.pippy', 'mutants.json'),
      JSON.stringify([{ id: 'mine/le', file: 'src/core/item.mjs', find: 'a <= b', replace: 'a < b' }]),
    );

    const proved = run(root, 'prove');
    assert.equal(proved.status, 2, proved.stdout);
    assert.match(proved.stdout, /mutant survived · mine\/le/);
  });

  it('refuses a seed, run count or step count it cannot mean', () => {
    const root = briefed('arguments');

    for (const [args, message] of [
      [['--runs', '0'], /--runs must be a whole number above zero, not '0'/],
      [['--steps', 'abc'], /--steps must be a whole number above zero, not 'abc'/],
      [['--seed'], /--seed needs a value/],
      [['--steps'], /--steps needs a number/],
      [['--runs', ''], /--runs must be a whole number above zero/],
      [['--steps', '  '], /--steps must be a whole number above zero/],
    ] as const) {
      const result = run(root, 'prove', ...args);
      assert.equal(result.status, 1, `pippy prove ${args.join(' ')} should be refused`);
      assert.match(result.stderr, message);
    }

    const fine = run(root, 'prove', '--runs', '2', '--steps', '8');
    assert.equal(fine.status, 0, fine.stderr);
    assert.match(fine.stdout, /2 seeds · \d+ moves/);
  });

  it('lets prove pass while the scan only advises, so advice cannot hide behind a refusal', () => {
    const root = repo({
      'package.json': JSON.stringify({ name: 'dirty', scripts: { test: 'node --test' } }),
      'src/core/order.ts': 'import { save } from "../shell/save.js";\nexport const total = save;\n',
      'src/shell/save.ts': 'export const save = 1;\n',
      'test/order.test.ts': 'import assert from "node:assert/strict";\nassert.equal(1, 1);\n',
    });
    assert.equal(run(root, 'init').status, 0);

    const scanned = run(root, 'scan');
    assert.equal(scanned.status, 0, scanned.stderr);
    assert.match(scanned.stdout, /pippy scan · needs a look/);
    assert.match(scanned.stdout, /boundary\/import/);

    const proved = run(root, 'prove');
    assert.equal(proved.status, 0, proved.stdout);
    assert.match(proved.stdout, /pippy prove · pass/);
  });

  it('lets a step pass while the scan only advises', () => {
    const root = repo({
      'package.json': JSON.stringify({ name: 'dirty-step', scripts: { test: 'node --test' } }),
      'src/core/order.ts': 'import { save } from "../shell/save.js";\nexport const total = save;\n',
      'src/shell/save.ts': 'export const save = 1;\n',
      'test/order.test.ts': 'import assert from "node:assert/strict";\nassert.equal(1, 1);\n',
    });
    assert.equal(run(root, 'init').status, 0);

    const passed = run(root, 'step', 'pass');
    assert.equal(passed.status, 0, passed.stderr);
    assert.match(passed.stdout, /Build \(active\)/);
    assert.match(run(root, 'step', 'status').stdout, /Build \(active\)/);
  });

  it('refuses a hand-relocked spec that weakens the steps, at every surface', () => {
    const root = briefed('relock');
    const specPath = join(root, '.pippy', 'spec.json');
    const parsed = JSON.parse(readFileSync(specPath, 'utf8')) as FactorySpec;
    const spec: FactorySpec = { ...parsed, transitions: parsed.transitions.filter((rule) => rule.action !== 'fail') };
    writeFileSync(specPath, `${JSON.stringify(spec, null, 2)}\n`);
    writeFileSync(join(root, '.pippy', 'spec.lock.json'), `${JSON.stringify(createSpecLock(spec), null, 2)}\n`);

    const verified = run(root, 'spec', 'verify');
    assert.equal(verified.status, 2, verified.stderr);
    assert.match(verified.stderr, /weakens the factory/);

    const advanced = run(root, 'step', 'pass');
    assert.equal(advanced.status, 2, advanced.stderr);
    assert.match(advanced.stderr, /weakens the factory/);
  });

  it('voids an intent yes when the tree changes after the answer', () => {
    const root = briefed('intent-tree');
    for (let index = 0; index < 4; index += 1) assert.equal(run(root, 'step', 'pass').status, 0);
    assert.equal(run(root, 'intent', '--yes').status, 0);

    writeFileSync(join(root, 'src', 'core', 'order.ts'), 'export const total = (items: number[]) => items.length;\n// tweak after the answer\n');
    const shipped = run(root, 'step', 'pass');
    assert.equal(shipped.status, 2, shipped.stderr);
    assert.match(shipped.stderr, /tree changed since the last answer/);

    assert.equal(run(root, 'intent', '--yes').status, 0);
    assert.equal(run(root, 'step', 'pass').status, 0);
  });

  it('heals a state file left behind by a crash between trace and state', () => {
    const root = briefed('heal');
    run(root, 'step', 'pass');
    const statePath = join(root, '.pippy', 'state.json');
    const afterFirst = readFileSync(statePath, 'utf8');
    run(root, 'step', 'pass');
    // As if the process died after appending the trace, before writing state.
    writeFileSync(statePath, afterFirst);

    const proved = run(root, 'prove');
    assert.equal(proved.status, 0, proved.stdout);

    const advanced = run(root, 'step', 'pass');
    assert.equal(advanced.status, 0, advanced.stderr);
    assert.match(advanced.stdout, /revision 3/);
    assert.match(run(root, 'step', 'status').stdout, /Prove \(active\)/);
  });

  it('refuses a move while another move holds the lock, and steals a stale one', () => {
    const root = briefed('locked');
    const lockPath = join(root, '.pippy', 'advance.lock');
    writeFileSync(lockPath, 'other-process');

    const blocked = run(root, 'step', 'pass');
    assert.equal(blocked.status, 2, blocked.stderr);
    assert.match(blocked.stderr, /another pippy move is in progress/);

    const past = new Date(Date.now() - 60_000);
    utimesSync(lockPath, past, past);
    const advanced = run(root, 'step', 'pass');
    assert.equal(advanced.status, 0, advanced.stderr);
  });

  it('refuses a project that was never briefed', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'unbriefed', scripts: {} }) });
    const result = run(root, 'prove');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /no readable \.pippy\/spec\.json; run pippy init/);
  });

  it('blocks a spec edited after it was locked', () => {
    const root = briefed('spec-edit');
    const path = join(root, '.pippy', 'spec.json');
    const spec = JSON.parse(readFileSync(path, 'utf8')) as { invariants: unknown[] };
    spec.invariants = spec.invariants.slice(0, 2);
    writeFileSync(path, `${JSON.stringify(spec, null, 2)}\n`);

    const result = run(root, 'prove');
    assert.equal(result.status, 2);
    assert.match(result.stderr, /spec was modified after locking/);
  });

  it('blocks a state file the recorded trace never reached', () => {
    const root = briefed('forged');
    run(root, 'step', 'pass');

    const path = join(root, '.pippy', 'state.json');
    const state = JSON.parse(readFileSync(path, 'utf8')) as { step: string; statuses: Record<string, string>; revision: number };
    state.step = 'ship';
    state.statuses['build'] = 'passed';
    state.statuses['clean'] = 'passed';
    state.statuses['prove'] = 'passed';
    state.statuses['ship'] = 'active';
    state.revision = 4;
    writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`);

    const result = run(root, 'prove');
    assert.equal(result.status, 2);
    assert.match(result.stdout, /proof\/trace/);
    assert.match(result.stdout, /saved state is at revision 4 but the trace ends at revision 1/);
  });

  it('advises a deleted test at the Prove step until the policy names it', () => {
    const root = briefed('gate');
    run(root, 'step', 'pass');
    run(root, 'step', 'pass');
    run(root, 'step', 'pass');

    const testPath = join(root, 'test', 'order.test.ts');
    rmSync(testPath);

    // By default test/deleted is advice: the step passes and prove prints it as such.
    const advised = run(root, 'prove');
    assert.equal(advised.status, 0, advised.stdout + advised.stderr);
    assert.match(advised.stdout, /advice · test\/deleted/);
    const advanced = run(root, 'step', 'pass');
    assert.equal(advanced.status, 0, advanced.stderr);
    assert.match(advanced.stdout, /Ship \(active\)/);

    // Naming the rule makes the same tamper stop the proof and the step.
    writeFileSync(join(root, '.pippy', 'review.json'), JSON.stringify({ stops: ['test/deleted'] }));
    const blocked = run(root, 'step', 'pass');
    assert.equal(blocked.status, 2);
    assert.match(blocked.stderr, /prove did not pass, so the step stays at Ship/);
    assert.match(blocked.stderr, /test\/deleted/);
    assert.match(run(root, 'step', 'status').stdout, /Ship \(active\)/);

    writeFileSync(testPath, 'import assert from "node:assert/strict";\nassert.equal(1, 1);\n');
    const intentStop = run(root, 'step', 'pass');
    assert.equal(intentStop.status, 2);
    assert.match(intentStop.stderr, /ship needs the intent check/);
  });

  it('blocks an edited state whose recorded trace was deleted', () => {
    const root = briefed('trace-gone');
    run(root, 'step', 'pass');

    rmSync(join(root, '.pippy', 'trace.jsonl'));
    const path = join(root, '.pippy', 'state.json');
    const state = JSON.parse(readFileSync(path, 'utf8')) as { step: string; statuses: Record<string, string>; revision: number };
    state.step = 'ship';
    state.statuses['build'] = 'passed';
    state.statuses['clean'] = 'passed';
    state.statuses['prove'] = 'passed';
    state.statuses['ship'] = 'active';
    state.revision = 4;
    writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`);

    const proof = run(root, 'prove');
    assert.equal(proof.status, 2);
    assert.match(proof.stdout, /no \.pippy\/trace\.jsonl/);

    const advanced = run(root, 'step', 'pass');
    assert.equal(advanced.status, 2);
    assert.match(advanced.stderr, /no \.pippy\/trace\.jsonl/);
  });

  it('keeps Ship shut when the state claims a gate the trace never reached', () => {
    const root = briefed('ship-forge');
    run(root, 'step', 'pass');
    run(root, 'step', 'pass');
    run(root, 'step', 'pass');

    const path = join(root, '.pippy', 'state.json');
    const state = JSON.parse(readFileSync(path, 'utf8')) as { step: string; statuses: Record<string, string>; revision: number };
    state.step = 'ship';
    state.statuses['prove'] = 'passed';
    state.statuses['ship'] = 'active';
    state.revision = 4;
    writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`);

    const result = run(root, 'step', 'pass');
    assert.equal(result.status, 2);
    assert.match(result.stderr, /the recorded trace does not reach the saved state/);

    const reset = run(root, 'step', 'restart');
    assert.equal(reset.status, 0, reset.stderr);
    const trace = readFileSync(join(root, '.pippy', 'trace.jsonl'), 'utf8').trim().split('\n');
    assert.equal(trace.length, 1);
    assert.match(run(root, 'step', 'status').stdout, /Brief \(active\)/);
  });

  it('passes the Prove step once the trace agrees, and writes its move down', () => {
    const root = briefed('advance');
    run(root, 'step', 'pass');
    run(root, 'step', 'pass');
    run(root, 'step', 'pass');

    const advanced = run(root, 'step', 'pass');
    assert.equal(advanced.status, 0, advanced.stderr);
    assert.match(advanced.stdout, /Ship \(active\)/);

    const trace = readFileSync(join(root, '.pippy', 'trace.jsonl'), 'utf8').trim().split('\n');
    assert.equal(trace.length, 4);
    assert.deepEqual(JSON.parse(trace[3] ?? '{}'), {
      revision: 4,
      step: 'prove',
      from: 'active',
      action: 'pass',
      to: 'passed',
      active: 'ship',
    });
  });
});

/**
 * Intent, from PIF-3 sensor catalog item 4 as revised by PIF-39: a change that
 * deletes a test or strips its assertions is named by the scan a hook runs on
 * every edit, as advice by default; it stops the proof and the step only when
 * the project's stopping policy names the rule, as the Prove test above shows.
 */
describe('pippy scan --diff flags tampering with tests', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('flags a deleted test file and names it', () => {
    const root = repo({
      'package.json': JSON.stringify({ name: 'tests', scripts: { test: 'node --test' } }),
      'src/core/order.ts': 'export const total = (items: number[]) => items.length;\n',
      'test/order.test.ts': 'import assert from "node:assert/strict";\nassert.equal(1, 1);\n',
    });
    rmSync(join(root, 'test', 'order.test.ts'));

    const result = run(root, 'scan', '--diff');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /pippy scan · needs a look/);
    assert.match(result.stdout, /test\/order\.test\.ts:1 test\/deleted/);
  });

  it('flags a test with an assertion removed', () => {
    const root = repo({
      'package.json': JSON.stringify({ name: 'tests', scripts: { test: 'node --test' } }),
      'src/core/order.ts': 'export const total = (items: number[]) => items.length;\n',
      'test/order.test.ts': ['import assert from "node:assert/strict";', '', 'assert.equal(1, 1);', 'assert.equal(2, 2);'].join('\n'),
    });
    writeFileSync(join(root, 'test', 'order.test.ts'), ['import assert from "node:assert/strict";', '', 'assert.equal(1, 1);'].join('\n'));

    const result = run(root, 'scan', '--diff');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /test\/order\.test\.ts:3 test\/weakened/);
  });
});

/**
 * The variables git hands everything it runs. A pre-push hook starts the suite
 * with GIT_DIR and its neighbours set, so a fixture that inherits them makes
 * `git init`, `add` and `commit` act on the worktree that pushed instead of the
 * scratch project, and pippy reads the pushing repository instead of the fixture.
 */
const GIT_ENVIRONMENT = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
  'GIT_PREFIX',
  'GIT_QUARANTINE_PATH',
  'GIT_SHALLOW_FILE',
  'GIT_CEILING_DIRECTORIES',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_CONFIG_GLOBAL',
  'GIT_CONFIG_SYSTEM',
] as const;

function fixtureEnvironment(): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { ...process.env };
  for (const name of GIT_ENVIRONMENT) delete environment[name];
  return environment;
}

function run(cwd: string, ...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: fixtureEnvironment() });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** The files the fixture's own repository holds in its commit. */
function fixtureTree(root: string): string {
  return spawnSync('git', ['ls-tree', '--name-only', 'HEAD'], { cwd: root, encoding: 'utf8', env: fixtureEnvironment() }).stdout;
}

function gitSucceeds(cwd: string, ...args: string[]): boolean {
  return spawnSync('git', args, { cwd, encoding: 'utf8', env: fixtureEnvironment() }).status === 0;
}

/** A committed project that has been through `pippy init`, ready to prove. */
function briefed(name: string): string {
  const root = repo({
    'package.json': JSON.stringify({ name, scripts: { test: 'node --test' } }),
    'src/core/order.ts': 'export const total = (items: number[]) => items.length;\n',
    'src/shell/save.ts': 'import { total } from "../core/order.js";\nexport const save = total;\n',
    'test/order.test.ts': 'import assert from "node:assert/strict";\nassert.equal(1, 1);\n',
  });
  const init = run(root, 'init');
  if (init.status !== 0) throw new Error(`pippy init failed: ${init.stderr}`);
  return root;
}

function repo(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'pippy-prove-'));
  roots.push(root);
  writeFileSync(join(root, '.gitignore'), '.pippy/state.json\n.pippy/trace.jsonl\n');
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, '-c', 'user.name=pippy', '-c', 'user.email=pippy@example.com', 'commit', '-qm', 'fixture');
  return root;
}

function git(cwd: string, ...args: string[]): void {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: fixtureEnvironment() });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
}
