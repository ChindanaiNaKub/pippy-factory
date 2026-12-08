import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';
import { CLEAN_ENV } from './helpers/clean-path.js';

const CLI = fileURLToPath(new URL('../src/cli/main.js', import.meta.url));
const roots: string[] = [];
const STEPS = ['brief', 'build', 'clean', 'prove', 'ship'] as const;

/**
 * Formal rule, from the approved plan's part 4: a SessionStart hook never
 * blocks a session and, in every factory state, hands the model the real
 * four-chunk card. Method: bounded check over all five states plus an
 * unbriefed project, run against the real hook and the real CLI.
 */
describe('formal: session start context', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('every state gives four chunks and exit 0; an unbriefed project gives silence', () => {
    const root = repo();
    for (const step of STEPS) {
      const statePath = join(root, '.pippy', 'state.json');
      const state = existsSync(statePath)
        ? JSON.parse(readFileSync(statePath, 'utf8')) as { readonly step: string }
        : { step: 'brief' };
      assert.equal(state.step, step, `${step}: the fixture is in the expected state`);
      const reply = session(root);
      assert.equal(reply.status, 0, `${step}: ${reply.stderr}`);
      assert.equal(reply.stderr.trim(), '', `${step}: a session hook stays silent on stderr`);
      const context = JSON.parse(reply.stdout).hookSpecificOutput.additionalContext as string;
      const chunks = context.split('\n');
      assert.equal(chunks.length, 4, `${step}: four chunks, saw ${chunks.length}`);
      assert.match(chunks[0] ?? '', /^pippy · /);
      assert.match(chunks[1] ?? '', /^Intent /);
      assert.match(chunks[2] ?? '', /^Hotspots /);
      assert.match(chunks[3] ?? '', /^Next /);
      if (step !== 'ship') {
        const passed = cli(root, 'step', 'pass');
        assert.equal(passed.status, 0, passed.stderr);
      }
    }

    const bare = mkdtempSync(join(tmpdir(), 'pippy-session-bare-'));
    roots.push(bare);
    writeFileSync(join(bare, 'package.json'), '{"name":"bare","scripts":{}}\n', 'utf8');
    const reply = session(bare);
    assert.equal(reply.status, 0);
    assert.equal(reply.stdout.trim(), '');
  });
});

function repo(): string {
  const root = mkdtempSync(join(tmpdir(), 'pippy-session-'));
  roots.push(root);
  mkdirSync(join(root, 'src', 'core'), { recursive: true });
  writeFileSync(join(root, 'package.json'), '{"name":"session","scripts":{"test":"node --test"}}\n', 'utf8');
  writeFileSync(join(root, 'src', 'core', 'total.ts'), 'export const total = 1;\n', 'utf8');
  const git = spawnSync('git', ['init', '-q'], { cwd: root, encoding: 'utf8' });
  assert.equal(git.status, 0, git.stderr);
  const brief = cli(root, 'init', '--no-adapters');
  assert.equal(brief.status, 0, brief.stderr);
  return root;
}

function cli(root: string, ...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: root, env: CLEAN_ENV, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function session(root: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, 'hook', 'claude', 'SessionStart'], {
    cwd: root,
    env: CLEAN_ENV,
    encoding: 'utf8',
    input: `${JSON.stringify({ hook_event_name: 'SessionStart', cwd: root })}\n`,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
