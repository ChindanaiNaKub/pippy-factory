import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';
import { CLEAN_ENV, removeCleanPath } from './helpers/clean-path.js';

const CLI = fileURLToPath(new URL('../src/cli/main.js', import.meta.url));
const LAUNCHER = '.pippy/agent/pippy.mjs';
const RECORDED = '.pippy/agent/cli-path';
const ENV = CLEAN_ENV;
const roots: string[] = [];

/**
 * Intent, from the approved plan (part 1, "pippy doctor"): a doctor line says
 * what each agent has wired and the command that fixes it, and it checks the
 * handshake instead of trusting a config that merely looks right.
 */
describe('pippy doctor', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
    removeCleanPath();
  });

  it('reports a fully wired project as ready', () => {
    const root = wired();
    const out = run(root, 'doctor');
    assert.equal(out.status, 0, out.stderr + out.stdout);
    assert.match(out.stdout, /guide ok · 6 agents · 0 need attention/);
    assert.match(out.stdout, /claude · mcp ok · hooks ok · bypass guard ok: PreToolUse Bash hook wired · canary ok: handler answers · guide ok · import ok/);
    assert.match(out.stdout, /opencode · mcp ok · plugin ok · hooks warn: plugin injects context only; no blocking hook · bypass guard warn: no pre-tool hook; a Bash bypass is never seen before it runs · guide ok/);
    assert.equal(out.stdout.split('\n').filter((line) => line.startsWith('  ')).length, 6, 'one line per agent');
  });

  it('carries the same facts in --json', () => {
    const root = wired();
    const out = run(root, 'doctor', '--json');
    assert.equal(out.status, 0, out.stderr);
    const report = JSON.parse(out.stdout) as {
      launcher: string;
      handshake: boolean;
      guide: string;
      ok: boolean;
      agents: { id: string; checks: { name: string; state: string; detail?: string }[] }[];
    };
    assert.equal(report.launcher, 'ok');
    assert.equal(report.handshake, true, 'a real initialize answer came back');
    assert.equal(report.guide, 'ok');
    assert.equal(report.ok, true);
    assert.deepEqual(report.agents.map((agent) => agent.id), ['claude', 'codex', 'opencode', 'cursor', 'git', 'agents']);
    assert.ok(
      report.agents.every((agent) =>
        agent.checks.every((check) => check.state === 'ok' || (check.state === 'warn' && (check.name === 'hooks' || check.name === 'bypass guard'))),
      ),
    );
    const claude = report.agents.find((agent) => agent.id === 'claude');
    assert.equal(claude?.checks.find((check) => check.name === 'canary')?.state, 'ok', 'the claude hook handler answers a canary');
    for (const carrier of ['claude', 'codex']) {
      const guard = report.agents.find((agent) => agent.id === carrier)?.checks.find((check) => check.name === 'bypass guard');
      assert.equal(guard?.state, 'ok', `${carrier} carries the bypass guard`);
    }
    const cursor = report.agents.find((agent) => agent.id === 'cursor');
    assert.equal(cursor?.checks.find((check) => check.name === 'bypass guard')?.state, 'warn', 'cursor cannot refuse a Bash call before it runs');
    const cursorHooks = cursor?.checks.find((check) => check.name === 'hooks');
    assert.equal(cursorHooks?.state, 'warn', 'cursor has no blocking hook and doctor says so');
    assert.match(cursorHooks?.detail ?? '', /no lifecycle hook/);
  });

  it('names the fix for a config that points at an old absolute path', () => {
    const root = wired();
    writeFileSync(
      join(root, '.mcp.json'),
      JSON.stringify({ mcpServers: { pippy: { command: 'node', args: ['/old/checkout/dist/src/cli/main.js', 'mcp'] } } }, null, 2),
    );
    const out = run(root, 'doctor');
    assert.equal(out.status, 2);
    assert.match(out.stdout, /claude · mcp stale: the config points at a fixed CLI path · hooks ok · bypass guard ok: PreToolUse Bash hook wired · canary ok: handler answers · guide ok · import ok · run pippy adapters --agent claude/);
    const json = run(root, 'doctor', '--json');
    const report = JSON.parse(json.stdout) as { ok: boolean; agents: { id: string; fix?: string }[] };
    assert.equal(report.ok, false);
    assert.equal(report.agents.find((agent) => agent.id === 'claude')?.fix, 'pippy adapters --agent claude');
  });

  it('does not certify a bypass guard from a foreign PreToolUse group', () => {
    const root = wired();
    const hooksPath = join(root, '.codex', 'hooks.json');
    const hooks = JSON.parse(readFileSync(hooksPath, 'utf8')) as { hooks: Record<string, unknown> };
    hooks.hooks['PreToolUse'] = [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }];
    hooks.hooks['PostToolUse'] = [{ hooks: [{ type: 'command', command: 'node .pippy/agent/pippy.mjs hook codex' }] }];
    writeFileSync(hooksPath, `${JSON.stringify(hooks, null, 2)}\n`);
    const out = run(root, 'doctor', '--json');
    assert.equal(out.status, 2, out.stderr + out.stdout);
    const report = JSON.parse(out.stdout) as { agents: { id: string; checks: { name: string; state: string }[] }[] };
    const guard = report.agents.find((agent) => agent.id === 'codex')?.checks.find((check) => check.name === 'bypass guard');
    assert.equal(guard?.state, 'missing', 'a foreign PreToolUse group is not the guard');
  });

  it('reads the inline guard from config.toml, not from a foreign heading beside a pippy hook', () => {
    const inline = [
      '[[hooks.PreToolUse]]',
      'matcher = "Bash"',
      '',
      '[[hooks.PreToolUse.hooks]]',
      'type = "command"',
      'command = "echo mine"',
      '',
      '[[hooks.PostToolUse]]',
      'matcher = "Edit|Write|apply_patch"',
      '',
      '[[hooks.PostToolUse.hooks]]',
      'type = "command"',
      'command = "node .pippy/agent/pippy.mjs hook codex"',
      'timeout = 30',
      '',
    ].join('\n');
    const root = repo({ '.codex/config.toml': inline });
    const out = run(root, 'doctor', '--json');
    const report = JSON.parse(out.stdout) as { agents: { id: string; checks: { name: string; state: string }[] }[] };
    const guard = report.agents.find((agent) => agent.id === 'codex')?.checks.find((check) => check.name === 'bypass guard');
    assert.equal(guard?.state, 'missing', 'a foreign inline PreToolUse heading beside pippy hooks is not the guard');
  });

  it('checks the handshake instead of trusting a file that looks right', () => {
    const root = wired();
    writeFileSync(join(root, RECORDED), `${join(root, 'gone', 'main.js')}\n`);
    const out = run(root, 'doctor');
    assert.equal(out.status, 2);
    assert.match(out.stdout, /handshake failed · run pippy adapters/);
    assert.match(out.stdout, /mcp stale: the launcher could not start pippy mcp/);
  });

  it('reports only the agents installed here', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'bare', scripts: {} }) });
    assert.equal(run(root, 'adapters').status, 0);
    const out = run(root, 'doctor');
    assert.equal(out.status, 0, out.stderr + out.stdout);
    assert.match(out.stdout, /guide ok · 2 agents · 0 need attention/);
    assert.match(out.stdout, /git · hooks ok/);
    assert.match(out.stdout, /agents · guide ok/);
    assert.equal(out.stdout.includes('claude'), false);
  });

  it('leaves a CLAUDE.md without the import to its owner, not to the adapter', () => {
    const root = wired();
    writeFileSync(join(root, 'CLAUDE.md'), '# My instructions\n');
    const out = run(root, 'doctor');
    assert.equal(out.status, 2);
    assert.match(out.stdout, /claude · mcp ok · hooks ok · bypass guard ok: PreToolUse Bash hook wired · canary ok: handler answers · guide ok · import stale: add @AGENTS\.md to your CLAUDE\.md yourself/);
    assert.equal(out.stdout.includes('run pippy adapters --agent claude'), false, 'no adapter fix is promised for a file we did not write');
  });

  it('says what to do before anything is wired', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'fresh', scripts: {} }) });
    const out = run(root, 'doctor');
    assert.equal(out.status, 2);
    assert.match(out.stdout, /launcher missing · handshake failed · run pippy adapters/);
    assert.match(out.stdout, /guide missing/);
    assert.equal(existsSync(join(root, LAUNCHER)), false, 'the doctor only reads');
  });
});

function run(root: string, ...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: root, env: ENV, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function wired(): string {
  const root = repo({ 'package.json': JSON.stringify({ name: 'wired', scripts: {} }) });
  for (const dir of ['.claude', '.codex', '.cursor', 'opencode.json']) {
    const path = join(root, dir);
    if (dir.endsWith('.json')) writeFileSync(path, '{}\n');
    else mkdirSync(path, { recursive: true });
  }
  const out = run(root, 'adapters');
  if (out.status !== 0) throw new Error(`adapters failed: ${out.stderr}`);
  return root;
}

function repo(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'pippy-doctor-'));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  git(root, 'init', '-q');
  return root;
}

function git(cwd: string, ...args: string[]): void {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
}
