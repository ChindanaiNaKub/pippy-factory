import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';
import { CLEAN_ENV } from './helpers/clean-path.js';
import { MCP_TOOLS } from '../src/core/index.js';
import { CLAUDE_PLUGIN_DIR, claudePluginFiles } from '../src/cli/plugin.js';
import { LAUNCHER_PATH } from '../src/cli/launcher.js';

const CLI = fileURLToPath(new URL('../src/cli/main.js', import.meta.url));
const ENV = CLEAN_ENV;
const roots: string[] = [];
const CODEX_SKILL = '.agents/skills/pippy/SKILL.md';
const OPENCODE_COMMAND = '.opencode/commands/pippy.md';
const CURSOR_COMMAND = '.cursor/commands/pippy.md';
const COPILOT_INSTRUCTIONS = '.github/copilot-instructions.md';
const GEMINI_SETTINGS = '.gemini/settings.json';

/**
 * Intent, from the approved plan's part 4: native depth sits on top of the one
 * universal contract, and adding an adapter still costs a person nothing they
 * already had. A SessionStart hook hands the model the same card the terminal
 * reads, and every generated command names the tools the server really serves.
 */
describe('native agent depth', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('keeps the shipped plugin skill copy byte for byte generated', () => {
    const repoCopy = resolve(dirname(fileURLToPath(import.meta.url)), '../../plugins/claude-code/skills/pippy/SKILL.md');
    const generated = claudePluginFiles().find((file) => file.path.endsWith('skills/pippy/SKILL.md'));
    assert.ok(generated !== undefined, 'the plugin generator writes a skill');
    assert.equal(readFileSync(repoCopy, 'utf8'), generated.text);
  });

  it('wires a Claude plugin with a skill, a SessionStart hook and a portable server', () => {
    const root = repo({ 'package.json': packageJson('plugin') });
    assert.equal(run(root, 'adapters', '--agent', 'claude').status, 0);

    const files = claudePluginFiles();
    assert.equal(files.length, 4);
    for (const file of files) assert.equal(read(join(root, file.path)), file.text, `${file.path} is byte for byte generated`);

    const hooks = JSON.parse(read(join(root, CLAUDE_PLUGIN_DIR, 'hooks', 'hooks.json')));
    const command = hooks.hooks.SessionStart[0].hooks[0].command;
    assert.match(command, new RegExp(`hook claude SessionStart`));
    assert.match(command, new RegExp(LAUNCHER_PATH.replaceAll('.', '\\.')));
    assert.match(command, /\$\{CLAUDE_PROJECT_DIR\}/);

    const server = JSON.parse(read(join(root, CLAUDE_PLUGIN_DIR, '.mcp.json'))).mcpServers.pippy;
    assert.equal(server.command, 'node');
    assert.deepEqual(server.args, [`\${CLAUDE_PROJECT_DIR}/${LAUNCHER_PATH}`, 'mcp']);

    const manifest = JSON.parse(read(join(root, CLAUDE_PLUGIN_DIR, '.claude-plugin', 'plugin.json')));
    assert.equal(manifest.name, 'pippy-factory');
    assert.match(manifest.description, /pippy-factory/);

    const skill = read(join(root, CLAUDE_PLUGIN_DIR, 'skills', 'pippy', 'SKILL.md'));
    assert.match(skill, /^---\nname: pippy\n/);
    assert.match(skill, /scan_diff/);
    assert.match(skill, /pippy intent --yes|person/);
  });

  it('leaves a plugin a person edited and removes only the generated files', () => {
    const root = repo({ 'package.json': packageJson('plugin-remove') });
    assert.equal(run(root, 'adapters', '--agent', 'claude').status, 0);
    const before = Object.fromEntries(claudePluginFiles().map((file) => [file.path, read(join(root, file.path))]));
    assert.match(run(root, 'adapters', '--agent', 'claude').stdout, /already wired/);
    assert.deepEqual(Object.fromEntries(claudePluginFiles().map((file) => [file.path, read(join(root, file.path))])), before);

    const skillPath = join(root, CLAUDE_PLUGIN_DIR, 'skills', 'pippy', 'SKILL.md');
    writeFileSync(skillPath, '# My own skill\n', 'utf8');
    assert.equal(run(root, 'adapters', '--agent', 'claude').status, 0);
    assert.equal(read(skillPath), '# My own skill\n', 'a second install does not overwrite an edited skill');

    assert.equal(run(root, 'adapters', '--agent', 'claude', '--remove').status, 0);
    for (const file of claudePluginFiles()) {
      if (file.path.endsWith('SKILL.md')) assert.equal(read(join(root, file.path)), '# My own skill\n');
      else assert.equal(existsSync(join(root, file.path)), false, `${file.path} was removed`);
    }
  });

  it('puts the real four-chunk card into a SessionStart reply', () => {
    const root = briefed('session');
    const result = spawnSync(process.execPath, [CLI, 'hook', 'claude', 'SessionStart'], {
      cwd: root,
      env: ENV,
      encoding: 'utf8',
      input: `${JSON.stringify({ hook_event_name: 'SessionStart', cwd: root })}\n`,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr.trim(), '');
    const reply = JSON.parse(result.stdout);
    assert.equal(reply.hookSpecificOutput.hookEventName, 'SessionStart');
    const card = reply.hookSpecificOutput.additionalContext;
    assert.match(card, /^pippy · /);
    assert.match(card, /Intent \?/);
    assert.match(card, /Hotspots /);
    assert.match(card, /Next /);
  });

  it('keeps a session quiet when the project was never briefed', () => {
    const root = repo({ 'package.json': packageJson('unbriefed') });
    const result = spawnSync(process.execPath, [CLI, 'hook', 'claude', 'SessionStart'], { cwd: root, env: ENV, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '');
  });

  it('gives Codex, OpenCode and Cursor a command that names the real MCP tools', () => {
    const root = briefed('commands');
    assert.equal(run(root, 'adapters', '--all').status, 0);

    for (const path of [CODEX_SKILL, OPENCODE_COMMAND, CURSOR_COMMAND]) {
      const text = read(join(root, path));
      assert.match(text, /Brief, Build, Clean, Prove, Ship/);
      for (const tool of MCP_TOOLS) assert.ok(text.includes(tool.name), `${path} names ${tool.name}`);
      assert.match(text, /pippy-factory: generated from the same guidance/);
    }
    assert.match(read(join(root, CODEX_SKILL)), /^---\nname: pippy\n/);
    assert.match(read(join(root, OPENCODE_COMMAND)), /^---\ndescription: /);

    const before = [CODEX_SKILL, OPENCODE_COMMAND, CURSOR_COMMAND].map((path) => read(join(root, path)));
    assert.equal(run(root, 'adapters', '--all').status, 0);
    assert.deepEqual([CODEX_SKILL, OPENCODE_COMMAND, CURSOR_COMMAND].map((path) => read(join(root, path))), before);

    writeFileSync(join(root, OPENCODE_COMMAND), '# Mine\n', 'utf8');
    assert.equal(run(root, 'adapters', '--remove').status, 0);
    assert.equal(read(join(root, OPENCODE_COMMAND)), '# Mine\n', 'an edited command is left alone');
    assert.equal(existsSync(join(root, CODEX_SKILL)), false);
    assert.equal(existsSync(join(root, CURSOR_COMMAND)), false);
  });

  it('wires Gemini CLI through settings without losing its context files or keys', () => {
    const root = repo({
      [GEMINI_SETTINGS]: JSON.stringify({ context: { fileName: ['CONTEXT.md'] }, theme: 'GitHub' }),
    });
    assert.equal(run(root, 'adapters', '--agent', 'gemini').status, 0);
    let settings = JSON.parse(read(join(root, GEMINI_SETTINGS)));
    assert.deepEqual(settings.mcpServers.pippy.args, [LAUNCHER_PATH, 'mcp']);
    assert.deepEqual(settings.context.fileName, ['CONTEXT.md', 'AGENTS.md']);
    assert.equal(settings.theme, 'GitHub');

    assert.match(run(root, 'adapters', '--agent', 'gemini').stdout, /already wired/);
    assert.equal(run(root, 'adapters', '--agent', 'gemini', '--remove').status, 0);
    settings = JSON.parse(read(join(root, GEMINI_SETTINGS)));
    assert.equal(settings.mcpServers.pippy, undefined);
    assert.deepEqual(settings.context.fileName, ['CONTEXT.md']);
    assert.equal(settings.theme, 'GitHub');
  });

  it('leaves a Gemini context list that already names AGENTS.md to its owner', () => {
    const root = repo({ [GEMINI_SETTINGS]: JSON.stringify({ context: { fileName: ['AGENTS.md'] } }) });
    assert.equal(run(root, 'adapters', '--agent', 'gemini').status, 0);
    assert.equal(existsSync(join(root, '.pippy/agent/gemini-context')), false);
    assert.equal(run(root, 'adapters', '--agent', 'gemini', '--remove').status, 0);
    assert.deepEqual(JSON.parse(read(join(root, GEMINI_SETTINGS))).context.fileName, ['AGENTS.md']);
  });

  it('wires Copilot through the shared MCP config and keeps instructions it did not write', () => {
    const root = repo({ [COPILOT_INSTRUCTIONS]: '# My rules\n' });
    const installed = run(root, 'adapters', '--agent', 'copilot');
    assert.equal(installed.status, 0);
    assert.deepEqual(JSON.parse(read(join(root, '.mcp.json'))).mcpServers.pippy.args, [LAUNCHER_PATH, 'mcp']);
    assert.equal(read(join(root, COPILOT_INSTRUCTIONS)), '# My rules\n', "a person's instructions are not rewritten");

    assert.equal(run(root, 'adapters', '--agent', 'copilot', '--remove').status, 0);
    assert.equal(read(join(root, COPILOT_INSTRUCTIONS)), '# My rules\n');
    assert.equal(JSON.parse(read(join(root, '.mcp.json'))).mcpServers.pippy, undefined);

    const fresh = repo({ 'package.json': packageJson('copilot-fresh') });
    assert.equal(run(fresh, 'adapters', '--agent', 'copilot').status, 0);
    const generated = read(join(fresh, COPILOT_INSTRUCTIONS));
    assert.match(generated, /Brief, Build, Clean, Prove, Ship/);
    assert.match(generated, /factory_advance/);
    assert.equal(run(fresh, 'adapters', '--agent', 'copilot', '--remove').status, 0);
    assert.equal(existsSync(join(fresh, COPILOT_INSTRUCTIONS)), false, 'the file pippy wrote is removed');
  });

  it('reports all eight agents and the command that fixes each one', () => {
    const root = briefed('doctor');
    assert.equal(run(root, 'adapters', '--all').status, 0);
    const healthy = run(root, 'doctor', '--json');
    assert.equal(healthy.status, 0, healthy.stderr);
    const report = JSON.parse(healthy.stdout) as {
      readonly agents: readonly { readonly id: string; readonly checks: readonly { readonly state: string }[] }[];
    };
    assert.deepEqual(report.agents.map((agent) => agent.id), [
      'claude', 'codex', 'opencode', 'cursor', 'gemini', 'copilot', 'git', 'agents',
    ]);
    assert.ok(
      report.agents.every((agent) => agent.checks.every((check) => check.state === 'ok' || check.state === 'warn')),
      'every check is ok, or a warn where the agent has no blocking hook',
    );
    for (const id of ['opencode', 'cursor', 'gemini', 'copilot']) {
      const agent = report.agents.find((candidate) => candidate.id === id);
      assert.ok(agent?.checks.some((check) => check.state === 'warn'), `${id} warns that it has no blocking hook`);
    }

    rmSync(join(root, '.gemini', 'settings.json'), { force: true });
    // The files stay present so both agents are still detected, but their wiring is gone.
    writeFileSync(join(root, COPILOT_INSTRUCTIONS), '');
    writeFileSync(join(root, '.mcp.json'), '{}\n');
    const broken = run(root, 'doctor');
    assert.equal(broken.status, 2);
    assert.match(broken.stdout, /gemini · mcp missing/);
    assert.match(broken.stdout, /copilot · mcp missing/);
    assert.match(broken.stdout, /copilot · .*instructions missing/);
    assert.match(broken.stdout, /run pippy adapters --agent gemini/);
  });
});

function packageJson(name: string): string {
  return `${JSON.stringify({ name, scripts: { test: 'node --test' } }, null, 2)}\n`;
}

function run(root: string, ...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: root, env: ENV, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function briefed(name: string): string {
  const root = repo({ 'package.json': packageJson(name), 'src/core/total.ts': 'export const total = 1;\n' });
  const result = run(root, 'init', '--no-adapters');
  assert.equal(result.status, 0, result.stderr);
  return root;
}

function repo(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'pippy-native-'));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text, 'utf8');
  }
  const git = spawnSync('git', ['init', '-q'], { cwd: root, encoding: 'utf8' });
  assert.equal(git.status, 0, git.stderr);
  return root;
}

function read(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}
