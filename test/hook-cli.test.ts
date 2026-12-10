import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

const CLI = fileURLToPath(new URL('../src/cli/main.js', import.meta.url));
const roots: string[] = [];

/**
 * Intent, from the approved plan as revised by PIF-39 ("suggested but not
 * forced") and the captain's words ("it should acts like a sensor ... i should
 * understand under 2 seconds"): every edit is checked, advice comes back as at
 * most four repair lines at the default exit 0, only a stopping rule or a
 * failed proof exits 2, and a broken hook never stops the agent from working.
 */
describe('pippy hook end to end', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('says nothing when the edit is clean', () => {
    const root = briefed('clean');
    const result = hook(root, 'PostToolUse', 'claude');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr.trim(), '');
  });

  it('advises the edit with terse repair lines at exit 0 when a boundary leaks', () => {
    const root = briefed('leak');
    writeFileSync(join(root, 'src', 'core', 'leak.ts'), ['import { save } from "../shell/save.js";', 'export const leak = save;'].join('\n'));

    const result = hook(root, 'PostToolUse', 'claude');
    assert.equal(result.status, 0, result.stderr);
    const lines = result.stderr.trimEnd().split('\n');
    assert.ok(lines.length <= 4, `at most four lines, saw ${lines.length}`);
    assert.match(lines[0] ?? '', /^src\/core\/leak\.ts:1 boundary\/import · /);
  });

  it('blocks a stop the proof does not clear', () => {
    const root = briefed('stop');
    // A state past Brief with no trace cannot be shown to have reached its steps.
    writeFileSync(
      join(root, '.pippy', 'state.json'),
      JSON.stringify(
        { step: 'build', statuses: { brief: 'passed', build: 'active', clean: 'pending', prove: 'pending', ship: 'pending' }, revision: 1 },
        null,
        2,
      ),
    );

    const result = hook(root, 'Stop', 'claude');
    assert.equal(result.status, 2);
    assert.match(result.stderr, /no \.pippy\/trace\.jsonl|recorded trace/);
  });

  it('lets a clean stop through', () => {
    const root = briefed('ship');
    const result = hook(root, 'Stop', 'claude');
    assert.equal(result.status, 0, result.stderr);
  });

  it('reads the event from the agent payload when the command names none', () => {
    const root = briefed('payload');
    const result = hook(root, undefined, 'codex', { hook_event_name: 'PostToolUse', cwd: root, tool_name: 'Edit' });
    assert.equal(result.status, 0, result.stderr);
  });

  it('never fails the agent on a payload it cannot read', () => {
    const root = briefed('garbage');
    const result = spawnSync(process.execPath, [CLI, 'hook', 'claude'], { cwd: root, input: 'not json', encoding: 'utf8' });
    assert.equal(result.status, 0);
    assert.equal(result.stderr.trim(), '');
  });

  it('tells a person to brief the project instead of blocking them', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'unbriefed', scripts: {} }) });
    const result = hook(root, 'PostToolUse', 'claude');
    assert.equal(result.status, 0);
    assert.match(result.stderr, /run pippy init to brief this project/);
  });

  it('gates what is staged for a commit, not what is only in the working tree', () => {
    const root = briefed('index');
    writeFileSync(join(root, 'src', 'core', 'hidden.ts'), 'import { save } from "../shell/save.js";\nexport const leak = save;\n');

    const unstaged = run(root, 'hook', 'git', 'pre-commit');
    assert.equal(unstaged.status, 0, 'an unstaged leak is not what this commit would carry');

    const add = spawnSync('git', ['add', 'src/core/hidden.ts'], { cwd: root, encoding: 'utf8' });
    assert.equal(add.status, 0, add.stderr);
    const staged = run(root, 'hook', 'git', 'pre-commit');
    assert.equal(staged.status, 0, staged.stderr);
    assert.match(staged.stderr, /boundary\/import/);
  });

  it('runs the proof on a push, not just a diff scan', () => {
    const root = briefed('push');
    // A state past Brief with no trace cannot be shown to have reached its steps.
    writeFileSync(
      join(root, '.pippy', 'state.json'),
      JSON.stringify(
        { step: 'build', statuses: { brief: 'passed', build: 'active', clean: 'pending', prove: 'pending', ship: 'pending' }, revision: 1 },
        null,
        2,
      ),
    );

    const result = run(root, 'hook', 'git', 'pre-push');
    assert.equal(result.status, 2);
    assert.match(result.stderr, /no \.pippy\/trace\.jsonl|recorded trace/);
  });

  it('advises a git commit that stages a leak instead of blocking it', () => {
    const root = briefed('commit');
    writeFileSync(join(root, 'src', 'core', 'leak.ts'), 'import { save } from "../shell/save.js";\nexport const leak = save;\n');
    const add = spawnSync('git', ['add', 'src/core/leak.ts'], { cwd: root, encoding: 'utf8' });
    assert.equal(add.status, 0, add.stderr);

    const result = run(root, 'hook', 'git', 'pre-commit');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /boundary\/import/);
  });
});

interface HookRun {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function hook(root: string, event: string | undefined, agent: string, payload: Record<string, unknown> = {}): HookRun {
  const input = JSON.stringify({ cwd: root, tool_name: 'Edit', ...payload });
  return spawnSync(process.execPath, [CLI, 'hook', agent, ...(event === undefined ? [] : [event])], {
    cwd: root,
    input,
    encoding: 'utf8',
  });
}

function run(cwd: string, ...args: string[]): HookRun {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** A committed core/shell project that has been through `pippy init`. */
function briefed(name: string): string {
  const root = repo({
    'package.json': JSON.stringify({ name, scripts: { test: 'node --test' } }),
    'src/core/order.ts': 'export const total = (items: number[]) => items.length;\n',
    'src/shell/save.ts': 'import { total } from "../core/order.js";\nexport const save = total;\n',
    'test/order.test.ts': 'import assert from "node:assert/strict";\nassert.equal(1, 1);\n',
  });
  const init = run(root, 'init', '--no-adapters');
  if (init.status !== 0) throw new Error(`pippy init failed: ${init.stderr}`);
  return root;
}

function repo(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'pippy-hook-'));
  roots.push(root);
  writeFileSync(join(root, '.gitignore'), '.pippy/state.json\n.pippy/trace.jsonl\n.pippy/intent.json\n');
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
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
}
