import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { AGENT_IDS, CLAUDE_IMPORT, installAdapters, uninstallAdapters } from '../src/cli/adapters.js';
import { LAUNCHER_PATH, MARKER } from '../src/cli/launcher.js';
import { CLAUDE_PLUGIN_DIR } from '../src/cli/plugin.js';

const SENTINEL = '/FIXTURE/ABSOLUTE/CLI/main.js';
const roots: string[] = [];

/**
 * Formal rules, from the approved plan's parts 1 and 4, checked by a bounded
 * walk of real code over every agent and every config shape:
 *
 * 1. Every command the adapters write calls the one project-local launcher and
 *    never an absolute CLI path, for every agent and every pre-existing config.
 * 2. Removal deletes only files and entries pippy wrote and preserves every
 *    foreign entry, for every agent and every pre-existing config.
 * 3. An existing CLAUDE.md keeps its bytes through an install and a removal;
 *    only the one-line import we wrote is removed.
 * 4. The AGENTS.md block and the Cursor rule carry the same guidance text.
 * 5. Every generated native command and skill carries that same guidance text.
 *
 * Method: bounded check. There is no prover for this project's TypeScript, and
 * the cases are finite sets of agents, config shapes and CLAUDE.md contents, so
 * a bounded walk of the real adapters is the first method that applies.
 * Expected facts come from the rules and from the fixture bytes, never from the
 * adapter functions being checked.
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

  it('R3 an existing CLAUDE.md keeps its bytes, and only our import is removed', () => {
    for (const shape of SHAPES) {
      for (const content of CLAUDE_CONTENTS) {
        for (const agent of AGENT_IDS) {
          const root = fixture(shape, content);
          installAdapters(root, { script: SENTINEL, agent });
          const ours = content === undefined && agent === 'claude';
          assert.equal(readOptional(join(root, 'CLAUDE.md')), ours ? CLAUDE_IMPORT : content, `${shape.name}/${agent}: install changed a CLAUDE.md it did not own`);
          uninstallAdapters(root);
          assert.equal(readOptional(join(root, 'CLAUDE.md')), ours ? undefined : content, `${shape.name}/${agent}: removal changed a CLAUDE.md it did not own`);
        }
      }
    }
  });

  it('R4 the AGENTS.md block and the Cursor rule are the same guidance', () => {
    for (const shape of SHAPES) {
      const root = fixture(shape);
      installAdapters(root, { script: SENTINEL, agent: 'agents' });
      const agents = readOptional(join(root, 'AGENTS.md')) ?? '';
      installAdapters(root, { script: SENTINEL, agent: 'cursor' });
      const rule = readOptional(join(root, '.cursor', 'rules', 'pippy.mdc')) ?? '';
      const start = agents.indexOf(BEGIN);
      const end = agents.indexOf(END);
      const generated = rule.indexOf(GENERATED);
      assert.ok(start >= 0 && end > start && generated >= 0, `${shape.name}: both guides were written`);
      assert.equal(rule.slice(generated + GENERATED.length).trim(), agents.slice(start + BEGIN.length, end).trim(), `${shape.name}: the two guides drifted`);
    }
  });

  it('R5 every generated command and skill carries the AGENTS.md guidance word for word', () => {
    for (const shape of SHAPES) {
      const root = fixture(shape);
      const guideFiles = [
        '.agents/skills/pippy/SKILL.md',
        '.opencode/commands/pippy.md',
        '.cursor/commands/pippy.md',
        '.github/copilot-instructions.md',
        `${CLAUDE_PLUGIN_DIR}/skills/pippy/SKILL.md`,
      ];
      const outcomes = installAdapters(root, { script: SENTINEL, all: true });
      const agents = readOptional(join(root, 'AGENTS.md')) ?? '';
      const body = agents.slice(agents.indexOf(BEGIN) + BEGIN.length, agents.indexOf(END)).trim();
      assert.ok(body.length > 0, `${shape.name}: the guidance block was written`);
      for (const path of guideFiles) {
        const outcome = outcomes.flatMap((entry) => entry.files).find((file) => file.path === path);
        if (outcome === undefined || outcome.status !== 'written') continue;
        const text = readOptional(join(root, path)) ?? '';
        assert.ok(text.includes(body), `${shape.name}/${path}: the guidance drifted from AGENTS.md`);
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

const BEGIN = `<!-- ${MARKER}: begin -->`;
const END = `<!-- ${MARKER}: end -->`;
const GENERATED = `<!-- ${MARKER}: generated from the same guidance as AGENTS.md -->`;

/** Empty, absent, our import, a foreign file, our import with more text, and text that is not a directive. */
const CLAUDE_CONTENTS: readonly (string | undefined)[] = [
  undefined,
  '',
  CLAUDE_IMPORT,
  '# My instructions\n',
  `${CLAUDE_IMPORT}\nMore instructions\n`,
  '@AGENTS.md is not a directive on its own\n',
];

const COMMAND_FILES = new Set([
  '.mcp.json',
  '.claude/settings.json',
  '.codex/config.toml',
  '.codex/hooks.json',
  'opencode.json',
  '.opencode/plugins/pippy-factory.ts',
  '.cursor/mcp.json',
  '.cursor/rules/pippy.mdc',
  '.cursor/commands/pippy.md',
  '.claude/skills/pippy-factory/hooks/hooks.json',
  '.claude/skills/pippy-factory/.mcp.json',
  '.claude/skills/pippy-factory/skills/pippy/SKILL.md',
  '.agents/skills/pippy/SKILL.md',
  '.opencode/commands/pippy.md',
  '.gemini/settings.json',
  '.github/copilot-instructions.md',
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
      '.gemini/settings.json': '{"theme":"GitHub","context":{"fileName":["CONTEXT.md"]}}\n',
      '.github/copilot-instructions.md': '# My house rules\n',
    },
    foreign: {
      '.mcp.json': '"other"',
      '.claude/settings.json': 'Bash(ls)',
      'opencode.json': '"dark"',
      '.cursor/mcp.json': '"other"',
      '.codex/config.toml': 'gpt-6',
      '.gemini/settings.json': 'GitHub',
      '.github/copilot-instructions.md': '# My house rules',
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

function fixture(shape: Shape, claude?: string): string {
  const root = mkdtempSync(join(tmpdir(), 'pippy-formal-'));
  roots.push(root);
  if (claude !== undefined) writeFileSync(join(root, 'CLAUDE.md'), claude, 'utf8');
  for (const [path, content] of Object.entries(shape.files)) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, 'utf8');
  }
  const result = spawnSync('git', ['init', '-q'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return root;
}

function readOptional(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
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
