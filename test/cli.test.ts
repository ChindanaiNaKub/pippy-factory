import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

const CLI = new URL('../src/cli/main.js', import.meta.url).pathname;

interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function run(cwd: string, ...args: string[]): Run {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('pippy cli end to end', () => {
  let root: string;

  before(() => {
    root = mkdtempSync(join(tmpdir(), 'pippy-cli-'));
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: 'fixture', scripts: { test: 'node --test', build: 'tsc' }, dependencies: { express: '^5.0.0' } }, null, 2),
    );
    mkdirSync(join(root, 'src', 'core'), { recursive: true });
    writeFileSync(join(root, 'src', 'core', 'state.ts'), "export const initial = 1;\n");
    writeFileSync(join(root, 'src', 'index.ts'), "import { initial } from './core/state.js';\nconsole.log(initial);\n");
  });

  after(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('runs through a pippy symlink like an installed bin', () => {
    const link = join(root, 'pippy');
    symlinkSync(CLI, link);
    const result = spawnSync(process.execPath, [link, 'version'], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^pippy \d+\.\d+\.\d+/);
  });

  it('briefs and locks the project on init', () => {
    const result = run(root, 'init');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Layers core-shell/);
    assert.ok(existsSync(join(root, '.pippy', 'spec.json')));
    assert.ok(existsSync(join(root, '.pippy', 'spec.lock.json')));
  });

  it('refuses to brief twice without --force', () => {
    const result = run(root, 'init');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /already briefed/);
  });

  it('shows and advances the five-step state', () => {
    const status = run(root, 'step', 'status');
    assert.equal(status.status, 0, status.stderr);
    assert.match(status.stdout, /Brief \(active\)/);

    const passed = run(root, 'step', 'pass');
    assert.equal(passed.status, 0, passed.stderr);
    assert.match(passed.stdout, /Build \(active\)/);
  });

  it('blocks progression when the spec is tampered with', () => {
    const specPath = join(root, '.pippy', 'spec.json');
    const spec = JSON.parse(readFileSync(specPath, 'utf8')) as { invariants: { rule: string }[] };
    spec.invariants[0]!.rule = 'Anything goes.';
    writeFileSync(specPath, JSON.stringify(spec, null, 2));

    const verify = run(root, 'spec', 'verify');
    assert.equal(verify.status, 2);
    assert.match(verify.stderr, /modified after locking/);

    const step = run(root, 'step', 'status');
    assert.equal(step.status, 2);
  });

  it('refuses to re-lock a weakened spec', () => {
    const result = run(root, 'spec', 'lock');
    assert.equal(result.status, 2);
    assert.match(result.stderr, /weakens the factory/);
  });

  it('reports context and layers as json', () => {
    const context = run(root, 'context', '--json');
    assert.equal(context.status, 0, context.stderr);
    const parsed = JSON.parse(context.stdout) as { commands: { id: string }[] };
    assert.ok(parsed.commands.some((command) => command.id === 'test'));

    const layers = run(root, 'layers', '--json');
    assert.equal(layers.status, 0, layers.stderr);
    assert.equal((JSON.parse(layers.stdout) as { kind: string }).kind, 'core-shell');
  });
});
