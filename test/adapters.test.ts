import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';
import { CLEAN_ENV, removeCleanPath } from './helpers/clean-path.js';
import { MARKER } from '../src/cli/launcher.js';

const CLI = fileURLToPath(new URL('../src/cli/main.js', import.meta.url));
const LAUNCHER = '.pippy/agent/pippy.mjs';
const RECORDED = '.pippy/agent/cli-path';
const BEGIN = `<!-- ${MARKER}: begin -->`;
const END = `<!-- ${MARKER}: end -->`;
const GENERATED = `<!-- ${MARKER}: generated from the same guidance as AGENTS.md -->`;
/** Detection must not depend on which agent CLIs happen to be installed on the test machine. */
const ENV = CLEAN_ENV;
const roots: string[] = [];

/**
 * Intent, from the approved plan (part 1, "Portable setup and a doctor") and the
 * captain's words ("our projects can work with agent seamlessly and give great
 * DX"): wiring pippy in never costs someone the configuration they already had,
 * asking twice changes nothing, and removal takes only what pippy wrote.
 */
describe('pippy adapters', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
    removeCleanPath();
  });

  it('adds pippy to existing configs and keeps every entry already there', () => {
    const root = repo({
      '.mcp.json': JSON.stringify({ mcpServers: { other: { command: 'other' } }, custom: true }, null, 2),
      '.claude/settings.json': JSON.stringify(
        { permissions: { allow: ['Bash(ls)'] }, hooks: { PostToolUse: [{ matcher: 'Read', hooks: [{ type: 'command', command: 'echo read' }] }] } },
        null,
        2,
      ),
      'opencode.json': JSON.stringify({ theme: 'dark', mcp: { servers: { other: { type: 'local', command: ['other'] } } } }, null, 2),
      '.cursor/mcp.json': JSON.stringify({ mcpServers: { other: { command: 'other' } } }, null, 2),
      'AGENTS.md': '# House rules\n\nKeep it small.\n',
    });

    const run = adapters(root);
    assert.equal(run.status, 0, run.stderr);

    const mcp = readJson(join(root, '.mcp.json'));
    assert.deepEqual(mcp['custom'], true);
    assert.equal((mcp['mcpServers'] as Record<string, unknown>)['other'] !== undefined, true);
    assert.deepEqual((mcp['mcpServers'] as Record<string, { args: string[] }>)['pippy']?.args, [LAUNCHER, 'mcp']);

    const settings = readJson(join(root, '.claude/settings.json'));
    assert.deepEqual(settings['permissions'], { allow: ['Bash(ls)'] });
    const posted = (settings['hooks'] as Record<string, { matcher?: string }[]>)['PostToolUse'] ?? [];
    assert.equal(posted.length, 2);
    assert.equal(posted[0]?.matcher, 'Read');
    assert.match(JSON.stringify(posted[1]), /hook claude/);
    assert.match(JSON.stringify((settings['hooks'] as Record<string, unknown>)['Stop']), /hook claude/);
    const preTool = (settings['hooks'] as Record<string, { matcher?: string }[]>)['PreToolUse'] ?? [];
    assert.equal(preTool.length, 1);
    assert.equal(preTool[0]?.matcher, 'Bash');
    assert.match(JSON.stringify(preTool[0]), /hook claude/);

    const opencode = readJson(join(root, 'opencode.json'));
    assert.equal(opencode['theme'], 'dark');
    const servers = (opencode['mcp'] as { servers: Record<string, { type: string; command: string[] }> })['servers'];
    assert.equal(servers['other']?.type, 'local');
    assert.deepEqual(servers['pippy']?.command, ['node', LAUNCHER, 'mcp']);

    assert.deepEqual((readJson(join(root, '.cursor/mcp.json'))['mcpServers'] as Record<string, unknown>)['other'] !== undefined, true);

    const agents = read(join(root, 'AGENTS.md'));
    assert.match(agents, /^# House rules\n\nKeep it small\.\n/);
    assert.match(agents, /pippy-factory: begin/);
    assert.ok(existsSync(join(root, '.opencode/plugins/pippy-factory.ts')));
    const rule = read(join(root, '.cursor/rules/pippy.mdc'));
    assert.match(rule, new RegExp(`node ${LAUNCHER} scan --agent`));
    assert.match(agents, new RegExp(`node ${LAUNCHER} prove`));
    assert.equal(read(join(root, RECORDED)).trim(), CLI, 'the launcher records the running CLI as its last fallback');
  });

  it('gives AGENTS.md and the Cursor rule one contract, word for word', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'contract', scripts: {} }) });
    assert.equal(adapters(root).status, 0);
    const agents = read(join(root, 'AGENTS.md'));
    const rule = read(join(root, '.cursor/rules/pippy.mdc'));
    const start = agents.indexOf(BEGIN);
    const end = agents.indexOf(END);
    const generated = rule.indexOf(GENERATED);
    assert.ok(start >= 0 && end > start && generated >= 0);
    const body = agents.slice(start + BEGIN.length, end).trim().split('\n');
    assert.deepEqual(rule.slice(generated + GENERATED.length).trim().split('\n'), body);
    for (const words of [
      'Brief, Build, Clean, Prove, Ship',
      'scan --agent',
      'pippy.mjs prove',
      'intent --yes',
      'factory_advance',
      'pippy_check',
      'Exit `0` means ready (advice included)',
      'A hook prints advice lines at exit `0`',
      'Stop when no stopping finding stands',
    ]) {
      assert.ok(body.join('\n').includes(words), `the contract is missing "${words}"`);
    }
  });

  it('writes a CLAUDE.md import only when none exists, and removes only that import', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'claude-import', scripts: {} }) });
    assert.equal(run(root, 'adapters', '--agent', 'claude').status, 0);
    assert.equal(read(join(root, 'CLAUDE.md')), '@AGENTS.md\n');

    const before = snapshot(root);
    assert.match(run(root, 'adapters', '--agent', 'claude').stdout, /already wired/);
    assert.deepEqual(snapshot(root), before);
    assert.equal(run(root, 'adapters', '--agent', 'claude', '--remove').status, 0);
    assert.equal(existsSync(join(root, 'CLAUDE.md')), false);

    const kept = repo({ 'CLAUDE.md': '# My instructions\n' });
    assert.equal(run(kept, 'adapters', '--agent', 'claude').status, 0);
    assert.equal(read(join(kept, 'CLAUDE.md')), '# My instructions\n');
    assert.match(run(kept, 'adapters', '--agent', 'claude').stdout, /existing CLAUDE\.md is left alone/);
    assert.equal(run(kept, 'adapters', '--agent', 'claude', '--remove').status, 0);
    assert.equal(read(join(kept, 'CLAUDE.md')), '# My instructions\n');
  });

  it('writes nothing on a second run', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'twice', scripts: {} }) });
    const first = adapters(root);
    assert.equal(first.status, 0, first.stderr);

    const before = snapshot(root);
    const second = adapters(root);
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /already wired/);
    assert.deepEqual(snapshot(root), before);
  });

  it('leaves a file it cannot merge exactly as it was', () => {
    const root = repo({ '.mcp.json': '{ this is not json', '.codex/config.toml': 'model = "gpt-6"\n' });
    const run = adapters(root);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(read(join(root, '.mcp.json')), '{ this is not json');
    assert.match(run.stdout, /\.mcp\.json · not JSON, so it is left alone/);

    const codex = read(join(root, '.codex/config.toml'));
    assert.match(codex, /^model = "gpt-6"\n/);
    assert.match(codex, /\[mcp_servers\.pippy\]\ncommand = "node"/);
  });

  it('writes codex hooks inline when config.toml already declares hooks', () => {
    const root = repo({ '.codex/config.toml': '[hooks]\n\n[[hooks.SessionStart]]\n' });
    const run = adapters(root);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(existsSync(join(root, '.codex/hooks.json')), false, 'one layer, one representation');
    const config = read(join(root, '.codex/config.toml'));
    assert.match(config, /\[\[hooks\.PreToolUse\]\]/);
    assert.match(config, /matcher = "Bash"/);
    assert.match(config, /\[\[hooks\.PostToolUse\]\]/);
    assert.match(config, /hook codex/);
    assert.match(config, /node \.pippy\/agent\/pippy\.mjs hook codex/);
  });

  it('adds its inline PreToolUse group beside a foreign one in config.toml', () => {
    const foreign = [
      '[[hooks.PreToolUse]]',
      'matcher = "Bash"',
      '',
      '[[hooks.PreToolUse.hooks]]',
      'type = "command"',
      'command = "echo mine"',
      '',
    ].join('\n');
    const root = repo({ '.codex/config.toml': foreign });
    assert.equal(adapters(root).status, 0);
    const config = read(join(root, '.codex/config.toml'));
    assert.match(config, /echo mine/, 'the foreign group stays');
    assert.equal(config.split('[[hooks.PreToolUse]]').length - 1, 2, 'pippy group stands beside it');
    assert.match(config, /hook codex/);
    const before = read(join(root, '.codex/config.toml'));
    assert.equal(adapters(root).status, 0);
    assert.equal(read(join(root, '.codex/config.toml')), before, 'a second run writes nothing');

    assert.equal(run(root, 'adapters', '--agent', 'codex', '--remove').status, 0);
    const removed = read(join(root, '.codex/config.toml'));
    assert.match(removed, /echo mine/, 'removal keeps the foreign group');
    assert.equal(removed.includes('hook codex'), false, 'removal takes only pippy groups');
    assert.equal(removed.includes('[[hooks.PostToolUse]]'), false, 'no empty pippy group heading is left behind');
    assert.equal(removed.includes('[[hooks.Stop]]'), false, 'no empty pippy group heading is left behind');
    assert.equal(removed.split('[[hooks.PreToolUse]]').length - 1, 1, 'only the foreign PreToolUse heading remains');
  });

  it('keeps a hook that was already there and runs it before the factory gate', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'git', scripts: {} }) });
    mkdirSync(join(root, '.git/hooks'), { recursive: true });
    const previous = join(root, '.git/hooks/pre-commit');
    writeFileSync(previous, '#!/bin/sh\ntouch ran-before-pippy\n');
    chmodSync(previous, 0o755);

    const run = adapters(root);
    assert.equal(run.status, 0, run.stderr);
    assert.ok(existsSync(join(root, '.git/hooks/pre-commit.pippy-local')), 'the old hook is kept');
    assert.match(read(join(root, '.git/hooks/pre-commit')), /hook git pre-commit/);

    const hook = spawnSync('sh', [join(root, '.git/hooks/pre-commit')], { cwd: root, encoding: 'utf8' });
    assert.equal(hook.status, 0, hook.stderr);
    assert.ok(existsSync(join(root, 'ran-before-pippy')), 'the hook that was there still ran');
    assert.match(hook.stderr, /run pippy init to brief this project/);
  });

  it('installs an executable git hook in a repository that had none', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'no-hooks', scripts: {} }) });
    adapters(root);
    const hook = join(root, '.git/hooks/pre-push');
    assert.ok(existsSync(hook));
    assert.ok((statSync(hook).mode & 0o111) !== 0, 'git will run it');
  });

  it('keeps a foreign hook that already has a pippy-local neighbour', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'taken', scripts: {} }) });
    mkdirSync(join(root, '.git/hooks'), { recursive: true });
    writeFileSync(join(root, '.git/hooks/pre-commit'), '#!/bin/sh\necho foreign\n');
    writeFileSync(join(root, '.git/hooks/pre-commit.pippy-local'), '#!/bin/sh\necho neighbour\n');

    const run = adapters(root);
    assert.equal(run.status, 0, run.stderr);
    assert.match(read(join(root, '.git/hooks/pre-commit')), /echo foreign/, 'the hook is not overwritten');
    assert.match(read(join(root, '.git/hooks/pre-commit.pippy-local')), /echo neighbour/);
    assert.match(run.stdout, /pre-commit · a hook that is not pippy/);
    assert.ok(existsSync(join(root, '.git/hooks/pre-push')), 'the other hook is still wired');
  });

  it('writes no git hooks outside a repository', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'plain', scripts: {} }) });
    rmSync(join(root, '.git'), { recursive: true, force: true });

    const run = adapters(root);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(existsSync(join(root, '.git')), false, 'no stray folder is created');
    assert.match(run.stdout, /no git repository here/);
  });

  it('writes a linked worktree hook where git runs it', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'main', scripts: {} }) });
    git(root, 'add', '-A');
    git(root, '-c', 'user.name=pippy', '-c', 'user.email=pippy@example.com', 'commit', '-qm', 'init');
    const worktree = mkdtempSync(join(tmpdir(), 'pippy-worktree-'));
    roots.push(worktree);
    git(root, 'worktree', 'add', '-q', '-b', 'linked', worktree);

    const linked = spawnSync(process.execPath, [CLI, 'adapters'], { cwd: worktree, env: ENV, encoding: 'utf8' });
    assert.equal(linked.status, 0, linked.stderr);
    assert.ok(existsSync(join(root, '.git/hooks/pre-commit')), 'the common hooks folder holds the shim');
    assert.equal(existsSync(join(worktree, '.git/hooks/pre-commit')), false, 'the private gitdir holds no shim');
  });

  it('wires only the agents installed here unless --all is given', () => {
    const bare = repo({ 'package.json': JSON.stringify({ name: 'bare', scripts: {} }) });
    const none = run(bare, 'adapters');
    assert.equal(none.status, 0, none.stderr);
    assert.match(none.stdout, /2 agents/, 'only git and the guide');
    assert.equal(existsSync(join(bare, '.mcp.json')), false);
    assert.equal(existsSync(join(bare, '.claude')), false);
    assert.ok(existsSync(join(bare, LAUNCHER)));
    assert.ok(existsSync(join(bare, 'AGENTS.md')));

    const one = repo({ 'package.json': JSON.stringify({ name: 'one', scripts: {} }) });
    mkdirSync(join(one, '.claude'), { recursive: true });
    const found = run(one, 'adapters');
    assert.equal(found.status, 0, found.stderr);
    assert.match(found.stdout, /3 agents/, 'claude, git and the guide');
    assert.ok(existsSync(join(one, '.mcp.json')));
    assert.ok(existsSync(join(one, '.claude/settings.json')));
    assert.equal(existsSync(join(one, 'opencode.json')), false);

    const all = run(bare, 'adapters', '--all');
    assert.equal(all.status, 0, all.stderr);
    assert.match(all.stdout, /8 agents/);
    assert.ok(existsSync(join(bare, '.mcp.json')));
    assert.ok(existsSync(join(bare, 'opencode.json')));
  });

  it('wires just one agent with --agent and upgrades an old absolute path', () => {
    const root = repo({
      'package.json': JSON.stringify({ name: 'one', scripts: {} }),
      '.mcp.json': JSON.stringify({ mcpServers: { pippy: { type: 'stdio', command: 'node', args: [CLI, 'mcp'] } } }, null, 2),
    });
    const out = run(root, 'adapters', '--agent', 'claude');
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual((readJson(join(root, '.mcp.json'))['mcpServers'] as { pippy: { args: string[] } }).pippy.args, [LAUNCHER, 'mcp']);
    assert.equal(existsSync(join(root, 'AGENTS.md')), false, 'the other agents were not wired');
    assert.ok(existsSync(join(root, LAUNCHER)), 'the launcher is always written');

    const removed = run(root, 'adapters', '--agent', 'claude', '--remove');
    assert.equal(removed.status, 0, removed.stderr);
    assert.equal((readJson(join(root, '.mcp.json'))['mcpServers'] as Record<string, unknown>)['pippy'], undefined);
    assert.ok(existsSync(join(root, LAUNCHER)), 'one agent leaving does not break another');
  });

  it('removes nothing on a removal dry run', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'remove-dry', scripts: {} }) });
    assert.equal(adapters(root).status, 0);
    const before = snapshot(root);
    const out = run(root, 'adapters', '--remove', '--dry-run');
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /dry run/);
    assert.deepEqual(snapshot(root), before);
  });

  it('prints dry-run outcomes without touching the disk', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'dry', scripts: {} }) });
    const out = run(root, 'adapters', '--all', '--dry-run');
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /dry run/);
    assert.match(out.stdout, /would change/);
    assert.equal(existsSync(join(root, LAUNCHER)), false);
    assert.equal(existsSync(join(root, 'AGENTS.md')), false);
    assert.equal(existsSync(join(root, '.mcp.json')), false);
  });

  it('removes only its own entries and restores a hook that was there', () => {
    const root = repo({ '.mcp.json': JSON.stringify({ mcpServers: { other: { command: 'other' } }, custom: true }, null, 2) });
    mkdirSync(join(root, '.git/hooks'), { recursive: true });
    writeFileSync(join(root, '.git/hooks/pre-commit'), '#!/bin/sh\ntouch foreign-hook-ran\n');
    chmodSync(join(root, '.git/hooks/pre-commit'), 0o755);
    assert.equal(adapters(root).status, 0);

    const out = run(root, 'adapters', '--remove');
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /removed/);

    const mcp = readJson(join(root, '.mcp.json'));
    assert.deepEqual(mcp['custom'], true, 'a foreign key survives');
    assert.ok((mcp['mcpServers'] as Record<string, unknown>)['other'] !== undefined);
    assert.equal((mcp['mcpServers'] as Record<string, unknown>)['pippy'], undefined);
    assert.equal(existsSync(join(root, LAUNCHER)), false);
    assert.equal(existsSync(join(root, RECORDED)), false);
    assert.equal(existsSync(join(root, '.opencode/plugins/pippy-factory.ts')), false);
    assert.equal(existsSync(join(root, '.cursor/rules/pippy.mdc')), false);

    const hook = read(join(root, '.git/hooks/pre-commit'));
    assert.match(hook, /touch foreign-hook-ran/, 'the original hook is back');
    assert.equal(existsSync(join(root, '.git/hooks/pre-commit.pippy-local')), false);
    const executed = spawnSync('sh', [join(root, '.git/hooks/pre-commit')], { cwd: root, encoding: 'utf8' });
    assert.equal(executed.status, 0, executed.stderr);
    assert.ok(existsSync(join(root, 'foreign-hook-ran')), 'and still runs');

    const second = run(root, 'adapters', '--remove');
    assert.match(second.stdout, /already wired/, 'removal is idempotent');
  });

  it('the launcher finds the recorded CLI and forwards args', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'launch', scripts: {} }) });
    assert.equal(adapters(root).status, 0);
    const result = spawnSync(process.execPath, [join(root, LAUNCHER), 'version'], { cwd: root, env: ENV, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^pippy \d+/);
  });

  it('the launcher reports a missing CLI instead of guessing', () => {
    const root = repo({ 'package.json': JSON.stringify({ name: 'missing', scripts: {} }) });
    assert.equal(adapters(root).status, 0);
    rmSync(join(root, RECORDED), { force: true });
    const result = spawnSync(process.execPath, [join(root, LAUNCHER), 'version'], { cwd: root, env: ENV, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /no pippy CLI found/);
  });
});

function run(root: string, ...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: root, env: ENV, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function adapters(root: string, ...flags: string[]): { status: number | null; stdout: string; stderr: string } {
  return run(root, 'adapters', '--all', ...flags);
}

/** Every file the adapters own, so a second run can be compared byte for byte. */
function snapshot(root: string): Record<string, string> {
  const paths = [
    LAUNCHER,
    RECORDED,
    '.mcp.json',
    '.claude/settings.json',
    '.codex/config.toml',
    '.codex/hooks.json',
    'opencode.json',
    '.opencode/plugins/pippy-factory.ts',
    '.cursor/mcp.json',
    '.cursor/rules/pippy.mdc',
    '.cursor/commands/pippy.md',
    '.claude/skills/pippy-factory/.claude-plugin/plugin.json',
    '.claude/skills/pippy-factory/hooks/hooks.json',
    '.claude/skills/pippy-factory/.mcp.json',
    '.claude/skills/pippy-factory/skills/pippy/SKILL.md',
    '.agents/skills/pippy/SKILL.md',
    '.opencode/commands/pippy.md',
    '.gemini/settings.json',
    '.github/copilot-instructions.md',
    'AGENTS.md',
    'CLAUDE.md',
    '.git/hooks/pre-commit',
    '.git/hooks/pre-push',
  ];
  return Object.fromEntries(paths.map((path) => [path, read(join(root, path))]));
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(read(path)) as Record<string, unknown>;
}

function read(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

function repo(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'pippy-adapters-'));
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
