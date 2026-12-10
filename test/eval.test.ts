import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const RUNNER = join(ROOT, 'eval', 'run.mjs');
const TASKS = join(ROOT, 'eval', 'tasks');
const roots: string[] = [];

/**
 * Intent, from the approved plan's part 4: an agent eval measures whether an
 * agent reaches green faster with pippy, but it calls a model and may only run
 * with the operator's consent. The offline path still plants each real defect
 * and asks the real CLI whether the fixture reads as expected.
 */
describe('agent eval', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('plants a real defect and reads a real gate in every task and arm, without a model', () => {
    const result = evalRun('--dry-run');
    assert.equal(result.status, 0, result.stderr);
    for (const name of readdirSync(TASKS).filter((entry) => entry.endsWith('.json'))) {
      const task = JSON.parse(readFileSync(join(TASKS, name), 'utf8'));
      for (const arm of ['with-pippy', 'without-pippy']) {
        assert.match(result.stdout, new RegExp(`${task.id} · ${arm} · ${task.expected.command} ${task.expected.code}`));
      }
    }
    assert.match(result.stdout, /6 fixtures · 0 model calls/);
    assert.equal(result.stdout.includes('MISMATCH'), false);
  });

  it('refuses a measured run without consent and starts no agent', () => {
    const out = mkdtempSync(join(tmpdir(), 'pippy-eval-out-'));
    roots.push(out);
    const result = evalRun('--run', '--out', join(out, 'results'));
    assert.equal(result.status, 2);
    assert.match(result.stderr, /consent/);
    assert.equal(existsSync(join(out, 'results')), false);
  });

  it('each task names its prompt, its planted files and the gate it expects', () => {
    for (const name of readdirSync(TASKS).filter((entry) => entry.endsWith('.json'))) {
      const task = JSON.parse(readFileSync(join(TASKS, name), 'utf8'));
      assert.equal(task.id, name.replace('.json', ''));
      assert.ok(task.prompt.length > 40, `${name} has a task prompt`);
      assert.ok(Object.keys(task.files).length > 0, `${name} has real files`);
      assert.ok(['scan', 'prove', 'step-pass', 'intent'].includes(task.expected.command));
      assert.ok(task.expected.contains.length > 0);
    }
  });
});

function evalRun(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [RUNNER, ...args], { cwd: ROOT, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
