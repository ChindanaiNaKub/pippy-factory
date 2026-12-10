import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';
import { projectCommandEnvironment } from '../src/shell/git.js';

const CLI = fileURLToPath(new URL('../src/cli/main.js', import.meta.url));
const roots: string[] = [];

/**
 * Intent, from the goal behind the pre-push fix: a push runs the factory's
 * pre-push hook, a push from a linked worktree hands that hook GIT_DIR, and the
 * hook proves the project by running its locked test command. A test that makes
 * its own repository must keep it: 159 and then 117 fixture commits once landed
 * in the worktree being pushed and rewrote its HEAD.
 */
describe('a project command the pre-push hook runs keeps its scratch repository', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('drops every git variable that moves the repository, and keeps the person\'s own', () => {
    // The environment git hands a hook, beside the values a person's shell sets.
    const environment: NodeJS.ProcessEnv = {
      GIT_DIR: '/elsewhere/.git',
      GIT_WORK_TREE: '/elsewhere',
      GIT_INDEX_FILE: '/elsewhere/.git/index',
      GIT_OBJECT_DIRECTORY: '/elsewhere/.git/objects',
      GIT_ALTERNATE_OBJECT_DIRECTORIES: '/other/objects',
      GIT_COMMON_DIR: '/elsewhere/.git',
      GIT_NAMESPACE: 'review',
      GIT_PREFIX: '',
      GIT_QUARANTINE_PATH: '/elsewhere/.git/objects/incoming',
      GIT_SHALLOW_FILE: '/elsewhere/.git/shallow',
      GIT_CEILING_DIRECTORIES: '/elsewhere',
      GIT_AUTHOR_NAME: 'pippy',
      PATH: '/usr/bin',
      HOME: '/home/pippy',
    };

    const clean = projectCommandEnvironment(environment);

    for (const name of Object.keys(environment)) {
      if (!name.startsWith('GIT_') || name === 'GIT_AUTHOR_NAME') continue;
      assert.equal(clean[name], undefined, `${name} still reaches the command`);
    }
    // A commit a fixture makes keeps the identity the person runs as; only the
    // repository pointers are what must not travel into the scratch repository.
    assert.equal(clean['GIT_AUTHOR_NAME'], 'pippy');
    assert.equal(clean['PATH'], '/usr/bin');
  });

  it('commits the fixture into its own repository, not the one git handed the hook', () => {
    // The worktree a linked-worktree push would hand the hook, and the scratch
    // repository the project's own test script makes while it runs.
    const pushed = committed('pushed');
    const scratch = join(mkdtempSync(join(tmpdir(), 'pippy-hook-scratch-')), 'repo');
    roots.push(dirname(scratch));
    const project = briefed(scratch);
    const pushedHead = head(pushed);

    const result = run(project, { ...process.env, GIT_DIR: join(pushed, '.git'), SCRATCH_REPO: scratch }, 'prove');

    assert.match(result.stdout, /^pippy prove · pass/m, result.stderr);
    assert.equal(head(pushed), pushedHead, 'a fixture commit landed in the repository git handed the hook');
    assert.equal(tree(scratch), 'fixture.txt\n', 'the scratch repository holds the fixture commit');
  });
});

/**
 * A project whose locked test command makes a repository of its own, as this
 * project's own suite does, and one mutant the suite catches so the mutant copy
 * runs the command a second time.
 */
function briefed(scratch: string): string {
  const root = mkdtempSync(join(tmpdir(), 'pippy-hook-env-'));
  roots.push(root);
  for (const [path, content] of Object.entries({
    'package.json': JSON.stringify({ name: 'hook-env', scripts: { test: 'node test/order.mjs' } }),
    'src/core/order.mjs': 'export const total = (items) => items.length;\n',
    'test/order.mjs': [
      "import assert from 'node:assert/strict';",
      "import { execFileSync } from 'node:child_process';",
      "import { mkdirSync, writeFileSync } from 'node:fs';",
      "import { join } from 'node:path';",
      "import { total } from '../src/core/order.mjs';",
      '',
      "const scratch = process.env['SCRATCH_REPO'] ?? '';",
      'mkdirSync(scratch, { recursive: true });',
      "execFileSync('git', ['init', '-q'], { cwd: scratch });",
      "writeFileSync(join(scratch, 'fixture.txt'), `fixture ${process.pid}\\n`);",
      "execFileSync('git', ['add', '-A'], { cwd: scratch });",
      "execFileSync('git', ['-c', 'user.name=pippy', '-c', 'user.email=pippy@example.com', 'commit', '-qm', 'fixture'], { cwd: scratch });",
      '',
      'assert.equal(total([1, 2]), 2);',
      '',
    ].join('\n'),
    '.pippy/mutants.json': JSON.stringify([
      { id: 'order/length', file: 'src/core/order.mjs', find: 'items.length', replace: 'items.length + 1' },
    ]),
  })) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  commit(root);
  const init = run(root, process.env, 'init');
  assert.equal(init.status, 0, init.stderr);
  return root;
}

/** A repository with one commit, standing for a worktree a hook would run in. */
function committed(name: string): string {
  const root = mkdtempSync(join(tmpdir(), `pippy-hook-${name}-`));
  roots.push(root);
  writeFileSync(join(root, 'README.md'), '# pushed\n');
  commit(root);
  return root;
}

function commit(root: string): void {
  const steps = [
    ['init', '-q'],
    ['add', '-A'],
    ['-c', 'user.name=pippy', '-c', 'user.email=pippy@example.com', 'commit', '-qm', 'fixture'],
  ] as const;
  for (const step of steps) {
    const result = git(root, ...step);
    if (result.status !== 0) throw new Error(`git ${step.join(' ')} failed: ${result.stderr}`);
  }
}

function head(root: string): string {
  return git(root, 'rev-parse', 'HEAD').stdout.trim();
}

function tree(root: string): string {
  return git(root, 'ls-tree', '--name-only', 'HEAD').stdout;
}

function git(cwd: string, ...args: string[]): { status: number | null; stdout: string; stderr: string } {
  return spawnSync('git', args, { cwd, encoding: 'utf8' });
}

function run(cwd: string, env: NodeJS.ProcessEnv, ...args: string[]): { status: number | null; stdout: string; stderr: string } {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env });
}
