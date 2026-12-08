import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

const CLI = fileURLToPath(new URL('../src/cli/main.js', import.meta.url));
const roots: string[] = [];

/**
 * Intent, from the approved plan (part agent-adapters, "Modifies agent hook and
 * MCP configs across .claude, .codex, .opencode, .cursor, and .git/hooks") and
 * the captain's words ("it will be used with existing coding agents"): wiring
 * pippy in never costs someone the configuration they already had, and asking
 * twice changes nothing.
 */
describe('pippy adapters', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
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
    assert.deepEqual((mcp['mcpServers'] as Record<string, { args: string[] }>)['pippy']?.args, [CLI, 'mcp']);

    const settings = readJson(join(root, '.claude/settings.json'));
    assert.deepEqual(settings['permissions'], { allow: ['Bash(ls)'] });
    const posted = (settings['hooks'] as Record<string, { matcher?: string }[]>)['PostToolUse'] ?? [];
    assert.equal(posted.length, 2);
    assert.equal(posted[0]?.matcher, 'Read');
    assert.match(JSON.stringify(posted[1]), /hook claude/);
    assert.match(JSON.stringify((settings['hooks'] as Record<string, unknown>)['Stop']), /hook claude/);

    const opencode = readJson(join(root, 'opencode.json'));
    assert.equal(opencode['theme'], 'dark');
    const servers = (opencode['mcp'] as { servers: Record<string, { type: string; command: string[] }> })['servers'];
    assert.equal(servers['other']?.type, 'local');
    assert.deepEqual(servers['pippy']?.command, ['node', CLI, 'mcp']);

    assert.deepEqual((readJson(join(root, '.cursor/mcp.json'))['mcpServers'] as Record<string, unknown>)['other'] !== undefined, true);

    const agents = read(join(root, 'AGENTS.md'));
    assert.match(agents, /^# House rules\n\nKeep it small\.\n/);
    assert.match(agents, /pippy-factory: begin/);
    assert.ok(existsSync(join(root, '.opencode/plugins/pippy-factory.ts')));
    const rule = read(join(root, '.cursor/rules/pippy.mdc'));
    assert.match(rule, new RegExp(`node ${CLI} scan --agent`));
    assert.match(agents, new RegExp(`node ${CLI} prove`));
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
    assert.match(config, /\[\[hooks\.PostToolUse\]\]/);
    assert.match(config, /hook codex/);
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

    const linked = spawnSync(process.execPath, [CLI, 'adapters'], { cwd: worktree, encoding: 'utf8' });
    assert.equal(linked.status, 0, linked.stderr);
    assert.ok(existsSync(join(root, '.git/hooks/pre-commit')), 'the common hooks folder holds the shim');
    assert.equal(existsSync(join(worktree, '.git/hooks/pre-commit')), false, 'the private gitdir holds no shim');
  });
});

function adapters(root: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, 'adapters'], { cwd: root, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Every file the adapters own, so a second run can be compared byte for byte. */
function snapshot(root: string): Record<string, string> {
  const paths = [
    '.mcp.json',
    '.claude/settings.json',
    '.codex/config.toml',
    '.codex/hooks.json',
    'opencode.json',
    '.opencode/plugins/pippy-factory.ts',
    '.cursor/mcp.json',
    '.cursor/rules/pippy.mdc',
    'AGENTS.md',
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
