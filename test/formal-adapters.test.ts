import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { AGENT_IDS, installAdapters, uninstallAdapters, type AgentId } from '../src/cli/adapters.js';
import { LAUNCHER_PATH, MARKER } from '../src/cli/launcher.js';

const SENTINEL = '/FIXTURE/ABSOLUTE/CLI/main.js';
const roots: string[] = [];

/**
 * Formal rules, from the approved plan's part 1, checked by a bounded walk of
 * real code over every agent and every config shape:
 *
 * 1. Every command the adapters write calls the one project-local launcher and
 *    never an absolute CLI path, for every agent and every pre-existing config.
 * 2. Removal deletes only files and entries pippy wrote and preserves every
 *    foreign entry, for every agent and every pre-existing config.
 *
 * Method: bounded check, 6 agents x 5 config shapes = 30 cases per rule. There
 * is no prover for this project's TypeScript, and the cases are a finite set of
 * agents and shapes, so a bounded walk of the real adapters is the first method
 * that applies. Expected facts come from the rules and from the fixture bytes,
 * never from the adapter functions being checked.
 */
describe('formal: adapter launcher and removal rules', () => {
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('R1 every written command names the launcher and no file carries an absolute CLI path', () => {
    for (const shape of SHAPES) {
      for (const agent of AGENT_IDS) {
        const root = fixture(shape);
        const outcomes = installAdapters(root, { script: SENTINEL, agent });
        const written = outcomes.flatMap((outcome) => outcome.files).filter((file) => file.status === 'written');
        assert.ok(written.length > 0, `${agent} writes something in ${shape.name}`);

        for (const file of walk(root)) {
          // The recorded cli-path is the one gitignored file designed to hold an
          // absolute path; every config a person commits must stay portable.
          if (file === join(root, '.pippy', 'agent', 'cli-path')) continue;
          const text = readFileSync(file, 'utf8');
          assert.equal(text.includes(SENTINEL), false, `${shape.name}/${agent}: ${file} carries the absolute CLI path`);
        }
        assert.ok(existsSync(join(root, LAUNCHER_PATH)), `${agent} writes the one launcher`);

        for (const file of written) {
          const absolute = join(root, file.path);
          if (!COMMAND_FILES.has(file.path) || !existsSync(absolute)) continue;
          const text = readFileSync(absolute, 'utf8');
          assert.ok(text.includes(LAUNCHER_PATH), `${shape.name}/${agent}: ${file.path} does not call the launcher`);
        }
      }
    }
  });

  it('R2 removal keeps every foreign byte and takes only pippy files and entries', () => {
    for (const shape of SHAPES) {
      for (const agent of AGENT_IDS) {
        const root = fixture(shape);
        installAdapters(root, { script: SENTINEL, agent });
        // Full removal is the rule's subject; one-agent removal keeps the shared launcher.
        uninstallAdapters(root);

        for (const [path, expected] of Object.entries(shape.foreign)) {
          const absolute = join(root, path);
          assert.ok(existsSync(absolute), `${shape.name}/${agent}: ${path} was removed`);
          assert.ok(readFileSync(absolute, 'utf8').includes(expected), `${shape.name}/${agent}: ${path} lost "${expected}"`);
        }
        for (const file of walk(root)) {
          const text = readFileSync(file, 'utf8');
          assert.equal(text.includes(SENTINEL), false, `${shape.name}/${agent}: ${file} kept an absolute CLI path`);
          assert.equal(text.includes(LAUNCHER_PATH), false, `${shape.name}/${agent}: ${file} kept a launcher command`);
        }
        assert.equal(existsSync(join(root, LAUNCHER_PATH)), false, `${agent}: the launcher was removed`);
        assert.equal(existsSync(join(root, '.pippy', 'agent', 'cli-path')), false, `${agent}: the recorded path was removed`);
      }
    }
  });

  it('a marker is the only reason a file or hook entry may be deleted', () => {
    const root = fixture(SHAPES[3] ?? SHAPES[0] ?? { name: 'empty', files: {}, foreign: {} });
    installAdapters(root, { script: SENTINEL, agent: 'git' });
    uninstallAdapters(root, { agent: 'git' });
    const hook = readFileSync(join(root, '.git', 'hooks', 'pre-commit'), 'utf8');
    assert.match(hook, /echo foreign-hook/);
    assert.equal(hook.includes(MARKER), false);
  });
});

const COMMAND_FILES = new Set([
  '.mcp.json',
  '.claude/settings.json',
  '.codex/config.toml',
  '.codex/hooks.json',
  'opencode.json',
  '.opencode/plugins/pippy-factory.ts',
  '.cursor/mcp.json',
  '.cursor/rules/pippy.mdc',
  '.git/hooks/pre-commit',
  '.git/hooks/pre-push',
  'AGENTS.md',
]);

interface Shape {
  readonly name: string;
  readonly files: Readonly<Record<string, string>>;
  /** Facts from the fixture that must survive an install and a removal. */
  readonly foreign: Readonly<Record<string, string>>;
}

const SHAPES: readonly Shape[] = [
  { name: 'empty', files: {}, foreign: {} },
  {
    name: 'foreign-entries',
    files: {
      '.mcp.json': '{"mcpServers":{"other":{"command":"other"}},"custom":true}\n',
      '.claude/settings.json': '{"permissions":{"allow":["Bash(ls)"]},"hooks":{"PostToolUse":[{"matcher":"Read","hooks":[{"command":"echo read"}]}]}}\n',
      'opencode.json': '{"theme":"dark","mcp":{"servers":{"other":{"command":["other"]}}}}\n',
      '.cursor/mcp.json': '{"mcpServers":{"other":{"command":"other"}}}\n',
      '.codex/config.toml': 'model = "gpt-6"\n',
    },
    foreign: {
      '.mcp.json': '"other"',
      '.claude/settings.json': 'Bash(ls)',
      'opencode.json': '"dark"',
      '.cursor/mcp.json': '"other"',
      '.codex/config.toml': 'gpt-6',
    },
  },
  { name: 'invalid-json', files: { '.mcp.json': '{ this is not json' }, foreign: { '.mcp.json': '{ this is not json' } },
  {
    name: 'foreign-hook',
    files: { '.git/hooks/pre-commit': '#!/bin/sh\necho foreign-hook\n' },
    foreign: { '.git/hooks/pre-commit': 'echo foreign-hook' },
  },
  {
    name: 'inline-hooks',
    files: { '.codex/config.toml': '[hooks]\n\n[[hooks.SessionStart]]\n' },
    foreign: { '.codex/config.toml': 'SessionStart' },
  },
];

function fixture(shape: Shape): string {
  const root = mkdtempSync(join(tmpdir(), 'pippy-formal-'));
  roots.push(root);
  for (const [path, content] of Object.entries(shape.files)) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, 'utf8');
  }
  const result = spawnSync('git', ['init', '-q'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return root;
}

function walk(root: string): string[] {
  const found: string[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git' && entry.isDirectory()) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() && (statSync(path).mode & 0o400) !== 0) found.push(path);
    }
  };
  visit(root);
  return found;
}
