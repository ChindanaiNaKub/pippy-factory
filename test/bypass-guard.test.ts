import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';
import { COMMAND_GATE, findHookBypass, type HookBypass } from '../src/core/index.js';

const CLI = fileURLToPath(new URL('../src/cli/main.js', import.meta.url));
const roots: string[] = [];

/**
 * Intent, from the approved bypass-guard plan ("a bypass the project has not
 * named advises; a named one refuses"): a plain spelling that skips a git hook
 * is named before the command runs, the matcher reads word boundaries, and
 * only a stopping policy naming hook/bypass turns the advice into a refusal.
 *
 * Rule and method: every command whose spelling names a bypass, and every
 * command that only resembles one, crosses both policies. The expected
 * bypass and exit code are typed per spelling below, worked out from the
 * spelling itself, never computed by the matcher or the hook under test.
 *
 * Bound: 17 spellings x 2 policies = 34 hook cases, plus one non-Bash
 * control. The advice rows assert the exit-0 JSON on stdout, because both
 * harnesses ignore exit-0 stderr: the advice reaching the agent is the
 * contract, not anything printed to stderr. Break check: removing the
 * commit -n spelling from the matcher must fail rows 3-5 here.
 */
interface Spelling {
  readonly command: string;
  readonly bypass: HookBypass | undefined;
  /** Exit under the default policy (only integrity/secret stops). */
  readonly defaultExit: 0;
  /** Exit when .pippy/review.json names hook/bypass. */
  readonly namedExit: 0 | 2;
}

const SPELLINGS: readonly Spelling[] = [
  { command: 'git commit -m "plain change"', bypass: undefined, defaultExit: 0, namedExit: 0 },
  { command: 'git commit --no-verify -m "x"', bypass: '--no-verify', defaultExit: 0, namedExit: 2 },
  { command: 'git commit -n -m "x"', bypass: 'commit -n', defaultExit: 0, namedExit: 2 },
  { command: 'git commit -m "x" -n', bypass: 'commit -n', defaultExit: 0, namedExit: 2 },
  { command: 'git commit -nm "x"', bypass: 'commit -n', defaultExit: 0, namedExit: 2 },
  { command: 'git commit -mn "x"', bypass: undefined, defaultExit: 0, namedExit: 0 },
  { command: 'LEFTHOOK=0 git commit -m "x"', bypass: 'LEFTHOOK=0', defaultExit: 0, namedExit: 2 },
  { command: 'git config core.hooksPath .githooks', bypass: 'core.hooksPath', defaultExit: 0, namedExit: 2 },
  { command: 'git -c core.hooksPath=/tmp/hooks commit -m "x"', bypass: 'core.hooksPath', defaultExit: 0, namedExit: 2 },
  { command: 'git push --no-verify', bypass: '--no-verify', defaultExit: 0, namedExit: 2 },
  { command: 'git commit --no-verified -m "x"', bypass: undefined, defaultExit: 0, namedExit: 0 },
  { command: 'git commit -m "never skip -n flags"', bypass: undefined, defaultExit: 0, namedExit: 0 },
  { command: 'git config --get core.hooksPath', bypass: undefined, defaultExit: 0, namedExit: 0 },
  { command: 'git config --unset core.hooksPath', bypass: undefined, defaultExit: 0, namedExit: 0 },
  { command: 'git commit -am --no-verify', bypass: undefined, defaultExit: 0, namedExit: 0 },
  { command: 'cd repo&&git commit -n', bypass: 'commit -n', defaultExit: 0, namedExit: 2 },
  { command: 'cd repo&&LEFTHOOK=0 git commit -m "x"', bypass: 'LEFTHOOK=0', defaultExit: 0, namedExit: 2 },
];

describe('hook/bypass guard', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('names the typed bypass for each of the 17 spellings', () => {
    assert.equal(SPELLINGS.length, 17);
    for (const spelling of SPELLINGS) {
      assert.equal(findHookBypass(spelling.command), spelling.bypass, spelling.command);
    }
  });

  it('advises at exit 0 by default and refuses at exit 2 when hook/bypass is named, for every spelling', () => {
    const root = briefed('bypass-bound');
    let cases = 0;
    for (const spelling of SPELLINGS) {
      const advised = preTool(root, spelling.command);
      cases += 1;
      assert.equal(advised.status, spelling.defaultExit, `default ${spelling.command}: ${advised.stderr}`);
      assert.equal(advised.stderr.includes('hook/bypass'), false, `advice is never stderr for ${spelling.command}`);
      if (spelling.bypass === undefined) {
        assert.equal(advised.stdout.trim(), '', `no advice for ${spelling.command}`);
      } else {
        const payload = JSON.parse(advised.stdout) as { hookSpecificOutput?: { additionalContext?: string }; systemMessage?: string };
        assert.match(payload.hookSpecificOutput?.additionalContext ?? '', /hook\/bypass/, `JSON advice for ${spelling.command}`);
        assert.match(payload.systemMessage ?? '', /hook\/bypass/, `system message for ${spelling.command}`);
      }

      nameBypass(root);
      const refused = preTool(root, spelling.command);
      cases += 1;
      assert.equal(refused.status, spelling.namedExit, `named ${spelling.command}: ${refused.stderr}`);
      assert.equal(refused.stderr.includes('hook/bypass'), spelling.bypass !== undefined, `named line for ${spelling.command}`);
      assert.equal(refused.stdout.includes('additionalContext'), false, `a refusal carries no advice JSON for ${spelling.command}`);
      unnameBypass(root);
    }
    assert.equal(cases, 34);
  });

  it('looks only when the tool is Bash', () => {
    const root = briefed('bypass-tool');
    nameBypass(root);
    const result = spawnSync(process.execPath, [CLI, 'hook', 'claude', 'PreToolUse'], {
      cwd: root,
      input: JSON.stringify({ cwd: root, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { command: 'git commit --no-verify -m "x"' } }),
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr.includes('hook/bypass'), false);
    assert.equal(result.stdout.trim(), '');
  });

  it('proves RED at the planted bypass command and GREEN for a plain commit', () => {
    const report = COMMAND_GATE.prove();
    assert.equal(report.ok, true, report.red.map((entry) => entry.detail).join('; '));
    assert.deepEqual(report.missing, []);
    assert.equal(report.red.length, 1);
    assert.equal(report.red[0]?.rule, 'hook/bypass');
    assert.equal(report.green.ok, true, report.green.detail);
  });
});

function nameBypass(root: string): void {
  writeFileSync(join(root, '.pippy', 'review.json'), `${JSON.stringify({ stops: ['hook/bypass'] })}\n`);
}

function unnameBypass(root: string): void {
  rmSync(join(root, '.pippy', 'review.json'), { force: true });
}

function preTool(root: string, command: string): { readonly status: number | null; readonly stdout: string; readonly stderr: string } {
  const result = spawnSync(process.execPath, [CLI, 'hook', 'claude', 'PreToolUse'], {
    cwd: root,
    input: JSON.stringify({ cwd: root, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }),
    encoding: 'utf8',
  });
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
  const init = spawnSync(process.execPath, [CLI, 'init', '--no-adapters'], { cwd: root, encoding: 'utf8' });
  if (init.status !== 0) throw new Error(`pippy init failed: ${init.stderr}`);
  return root;
}

function repo(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'pippy-bypass-'));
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
