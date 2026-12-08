import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, relative as relativePath, sep } from 'node:path';
import { gitHooksDirectory } from '../shell/index.js';

export type AdapterStatus = 'written' | 'unchanged' | 'skipped';

export interface FileOutcome {
  /** A project-relative path, so the line reads the same on any computer. */
  readonly path: string;
  readonly status: AdapterStatus;
  /** Why a file was left alone, in a few words. */
  readonly reason?: string;
}

export interface AdapterOutcome {
  readonly id: string;
  readonly files: readonly FileOutcome[];
}

export interface AdapterOptions {
  /** The built CLI every adapter calls, as an absolute path. */
  readonly script: string;
}

/** Our files carry this word, so a second run recognises its own work. */
const MARKER = 'pippy-factory';

/**
 * Wires the factory into the coding agents a project already uses, without
 * touching what is already there: every JSON file is merged in place, a TOML
 * file only gains a section it does not have, and a git hook that already
 * existed is renamed next to the shim and still runs first. Running it twice
 * writes nothing the second time.
 */
export function installAdapters(root: string, options: AdapterOptions): AdapterOutcome[] {
  return [
    installClaude(root, options),
    installCodex(root, options),
    installOpenCode(root, options),
    installCursor(root, options),
    installGitHooks(root, options),
    installAgentGuide(root, options),
  ];
}

/** The line a person reads after init: what changed, then what was already in place. */
export function describeAdapters(outcomes: readonly AdapterOutcome[]): string[] {
  const files = outcomes.flatMap((outcome) => outcome.files);
  const written = files.filter((file) => file.status === 'written');
  const skipped = files.filter((file) => file.status === 'skipped');
  const head =
    written.length === 0
      ? `pippy adapters · already wired · ${files.length} files`
      : `pippy adapters · ${written.length} ${written.length === 1 ? 'file' : 'files'} wired · ${outcomes.length} agents`;
  const lines = [head, `  ${written.map((file) => file.path).join(' · ') || 'nothing to write'}`];
  for (const file of skipped.slice(0, 2)) lines.push(`  ${file.path} · ${file.reason ?? 'left alone'}`);
  return lines;
}

function installClaude(root: string, options: AdapterOptions): AdapterOutcome {
  const mcp = mergeJsonFile(root, join(root, '.mcp.json'), (record) => {
    const servers = objectAt(record, 'mcpServers');
    servers['pippy'] = { type: 'stdio', command: 'node', args: [options.script, 'mcp'] };
  });

  const settings = mergeJsonFile(root, join(root, '.claude', 'settings.json'), (record) => {
    const hooks = objectAt(record, 'hooks');
    addHookGroup(hooks, 'PostToolUse', 'Edit|Write|MultiEdit', hookCommand(options, 'claude'), 30, options.script);
    addHookGroup(hooks, 'Stop', undefined, hookCommand(options, 'claude'), 60, options.script);
  });

  return { id: 'claude', files: [mcp, settings] };
}

function installCodex(root: string, options: AdapterOptions): AdapterOutcome {
  const configPath = join(root, '.codex', 'config.toml');
  const config = readText(configPath) ?? '';
  const hooksPath = join(root, '.codex', 'hooks.json');

  // Codex warns when one layer holds both hooks.json and an inline [hooks] table,
  // so an existing inline table keeps the hooks and hooks.json is left untouched.
  const inlineHooks = /^\s*\[\[?hooks[.\]]/m.test(config);
  const files: FileOutcome[] = [];
  if (inlineHooks) {
    files.push(appendTomlHooks(root, configPath, options));
    files.push(skipped(root, hooksPath, 'config.toml already declares hooks inline'));
  } else {
    files.push(
      mergeJsonFile(root, hooksPath, (record) => {
        const hooks = objectAt(record, 'hooks');
        addHookGroup(hooks, 'PostToolUse', 'Edit|Write|apply_patch', hookCommand(options, 'codex'), 30, options.script);
        addHookGroup(hooks, 'Stop', undefined, hookCommand(options, 'codex'), 60, options.script);
      }),
    );
  }

  files.push(appendTomlServer(root, configPath, options));
  return { id: 'codex', files };
}

function installOpenCode(root: string, options: AdapterOptions): AdapterOutcome {
  const config = mergeJsonFile(root, join(root, 'opencode.json'), (record) => {
    const mcp = objectAt(record, 'mcp');
    const servers = objectAt(mcp, 'servers');
    servers['pippy'] = { type: 'local', command: ['node', options.script, 'mcp'] };
  });

  return { id: 'opencode', files: [config, writePluginFile(root, options)] };
}

function installCursor(root: string, options: AdapterOptions): AdapterOutcome {
  const mcp = mergeJsonFile(root, join(root, '.cursor', 'mcp.json'), (record) => {
    const servers = objectAt(record, 'mcpServers');
    servers['pippy'] = { command: 'node', args: [options.script, 'mcp'] };
  });
  const rule = writeIfAbsent(root, join(root, '.cursor', 'rules', 'pippy.mdc'), cursorRule(options.script));
  return { id: 'cursor', files: [mcp, rule] };
}

function installGitHooks(root: string, options: AdapterOptions): AdapterOutcome {
  // git names the folder it will actually run, which a linked worktree and a
  // configured hooks path both move; outside a repository there is no folder to write.
  const hooks = gitHooksDirectory(root);
  if (hooks === undefined) {
    return { id: 'git', files: [{ path: '.git/hooks', status: 'skipped', reason: 'no git repository here' }] };
  }
  const files: FileOutcome[] = [];
  for (const name of ['pre-commit', 'pre-push'] as const) files.push(installGitHook(root, hooks, name, options));
  return { id: 'git', files };
}

function installAgentGuide(root: string, options: AdapterOptions): AdapterOutcome {
  const path = join(root, 'AGENTS.md');
  const guide = agentGuide(options.script);
  const existing = readText(path);
  if (existing === undefined) return { id: 'agents', files: [writeIfChanged(root, path, `${guide}\n`, undefined)] };
  if (existing.includes(guide)) return { id: 'agents', files: [{ path: 'AGENTS.md', status: 'unchanged' }] };
  return { id: 'agents', files: [writeIfChanged(root, path, replaceBlock(existing, guide), existing)] };
}

/**
 * A shim in .git/hooks that runs the hook this project already had and then the
 * factory gate. The old hook keeps its bytes under `<name>.pippy-local`, so
 * removing pippy is a matter of deleting one file.
 */
function installGitHook(root: string, hooks: string, name: string, options: AdapterOptions): FileOutcome {
  const shim = join(hooks, name);
  const previous = `${shim}.pippy-local`;

  const current = readText(shim);
  const foreign = current !== undefined && !current.includes(MARKER);
  if (foreign) {
    // A hook we did not write is chained by renaming it once. When that name is
    // already taken, writing our shim would delete one of the two hooks, so the
    // pair is left exactly as it is and the line says so.
    if (existsSync(previous)) return skipped(root, shim, 'a hook that is not pippy is at this name; it and its neighbour are left alone');
    renameSync(shim, previous);
  }

  const text = [
    '#!/bin/sh',
    `# ${MARKER}: the factory gate. A hook that was here still runs first, from ${name}.pippy-local.`,
    'here=$(dirname "$0")',
    `if [ -x "$here/${name}.pippy-local" ]; then`,
    `  "$here/${name}.pippy-local" "$@" || exit $?`,
    `elif [ -f "$here/${name}.pippy-local" ]; then`,
    `  sh "$here/${name}.pippy-local" "$@" || exit $?`,
    'fi',
    `exec node ${quote(options.script)} hook git ${name}`,
    '',
  ].join('\n');

  const outcome = writeIfChanged(root, shim, text, current);
  if (outcome.status === 'written') chmodSync(shim, 0o755);
  return outcome;
}

/**
 * The plugin OpenCode discovers from .opencode/plugins on its own. It adds one
 * system line to the next model request, so the agent sees the factory state
 * without being asked and without a second version of the truth.
 */
function writePluginFile(root: string, options: AdapterOptions): FileOutcome {
  const path = join(root, '.opencode', 'plugins', 'pippy-factory.ts');
  const text = [
    `// ${MARKER}: put the factory state in front of the agent on every model request.`,
    "import { execFile } from 'node:child_process'",
    "import { Plugin } from '@opencode/plugin'",
    '',
    `const SCRIPT = ${JSON.stringify(options.script)}`,
    '',
    'const glance = (cwd: string) =>',
    '  new Promise<string>((resolve) => {',
    "    execFile('node', [SCRIPT, 'glance'], { cwd }, (_error, stdout) => resolve(stdout))",
    '  })',
    '',
    'export default Plugin.define({',
    "  id: 'pippy-factory',",
    '  async setup(ctx) {',
    "    await ctx.session.hook('context', async (event) => {",
    '      const card = await glance(ctx.location.directory)',
    '      if (card.trim().length > 0) event.system.push({ type: \'text\', text: card.trim() })',
    '    })',
    '  },',
    '})',
    '',
  ].join('\n');
  return writeIfAbsent(root, path, text);
}

/**
 * `[mcp_servers.pippy]` appended only when the file has no such table. Appending
 * keeps every existing byte, which is the cheapest honest merge for TOML.
 */
function appendTomlServer(root: string, path: string, options: AdapterOptions): FileOutcome {
  const existing = readText(path);
  if (existing !== undefined && /^\s*\[mcp_servers\.pippy\]\s*$/m.test(existing)) return unchanged(root, path);
  const block = [
    '',
    `# ${MARKER}: the factory as an MCP server`,
    '[mcp_servers.pippy]',
    'command = "node"',
    `args = [${JSON.stringify(options.script)}, "mcp"]`,
    '',
  ].join('\n');
  const prefix = existing ?? '';
  const separator = existing !== undefined && !existing.endsWith('\n') ? '\n' : '';
  return writeIfChanged(root, path, `${prefix}${separator}${block}`, existing);
}

/** The inline form, for a config.toml that already declares hooks and must keep doing so in one place. */
function appendTomlHooks(root: string, path: string, options: AdapterOptions): FileOutcome {
  const existing = readText(path) ?? '';
  if (existing.includes(`${MARKER}: hooks`)) return unchanged(root, path);
  const group = (event: string, matcher: string | undefined): string =>
    [
      '',
      `# ${MARKER}: hooks`,
      `[[hooks.${event}]]`,
      ...(matcher === undefined ? [] : [`matcher = ${JSON.stringify(matcher)}`]),
      '',
      `[[hooks.${event}.hooks]]`,
      'type = "command"',
      `command = ${JSON.stringify(hookCommand(options, 'codex'))}`,
      'timeout = 30',
    ].join('\n');
  const separator = existing.length === 0 || existing.endsWith('\n') ? '' : '\n';
  const text = `${existing}${separator}${group('PostToolUse', 'Edit|Write|apply_patch')}\n${group('Stop', undefined)}\n`;
  return writeIfChanged(root, path, text, existing);
}

function mergeJsonFile(root: string, path: string, merge: (record: Record<string, unknown>) => void): FileOutcome {
  const existing = readText(path);
  let record: Record<string, unknown> = {};
  if (existing !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(existing);
    } catch {
      return skipped(root, path, 'not JSON, so it is left alone');
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return skipped(root, path, 'not a JSON object, so it is left alone');
    }
    record = parsed as Record<string, unknown>;
  }
  merge(record);
  return writeIfChanged(root, path, `${JSON.stringify(record, null, 2)}\n`, existing);
}

function addHookGroup(
  hooks: Record<string, unknown>,
  event: string,
  matcher: string | undefined,
  command: string,
  timeout: number,
  /** The script path our own commands carry, so a group we wrote is recognised by what it runs. */
  marker: string,
): void {
  const groups = hooks[event];
  const list = Array.isArray(groups) ? (groups as unknown[]) : [];
  hooks[event] = list;
  // A group that already runs this pippy belongs to the factory, so a second run adds nothing.
  if (list.some((group) => JSON.stringify(group).includes(marker) || /\bpippy\b/.test(JSON.stringify(group)))) return;
  list.push({ ...(matcher === undefined ? {} : { matcher }), hooks: [{ type: 'command', command, timeout }] });
}

function objectAt(record: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = record[key];
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Record<string, unknown>;
  const created: Record<string, unknown> = {};
  record[key] = created;
  return created;
}

/** Writes only when the bytes would change, so a second run reports "unchanged". */
function writeIfChanged(root: string, path: string, text: string, existing: string | undefined): FileOutcome {
  const shown = displayPath(root, path);
  if (existing === text) return { path: shown, status: 'unchanged' };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
  return { path: shown, status: 'written' };
}

/** A file the project owns once written: a person may edit it, so it is never rewritten. */
function writeIfAbsent(root: string, path: string, text: string): FileOutcome {
  const existing = readText(path);
  if (existing !== undefined) return { path: displayPath(root, path), status: 'unchanged' };
  return writeIfChanged(root, path, text, undefined);
}

function unchanged(root: string, path: string): FileOutcome {
  return { path: displayPath(root, path), status: 'unchanged' };
}

function skipped(root: string, path: string, reason: string): FileOutcome {
  return { path: displayPath(root, path), status: 'skipped', reason };
}

function replaceBlock(existing: string, guide: string): string {
  const start = existing.indexOf(`<!-- ${MARKER}: begin -->`);
  const end = existing.indexOf(`<!-- ${MARKER}: end -->`);
  if (start === -1 || end === -1 || end < start) {
    return `${existing}${existing.endsWith('\n') ? '' : '\n'}\n${guide}\n`;
  }
  return `${existing.slice(0, start)}${guide}${existing.slice(end + `<!-- ${MARKER}: end -->`.length)}`;
}

function hookCommand(options: AdapterOptions, agent: string): string {
  return `node ${quote(options.script)} hook ${agent}`;
}

function displayPath(root: string, path: string): string {
  const shown = relativePath(root, path);
  return shown.startsWith('..') ? path : shown.split(sep).join('/');
}

function readText(path: string): string | undefined {
  if (!existsSync(path)) return undefined;
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

function quote(text: string): string {
  return text.includes(' ') ? `"${text}"` : text;
}

/** The commands name this build, because `pippy` is only on PATH when someone linked it. */
function agentGuide(script: string): string {
  return [
    `<!-- ${MARKER}: begin -->`,
    '## pippy-factory',
    '',
    'This project runs the pippy factory: Brief, Build, Clean, Prove, Ship.',
    `Before finishing a change, run \`node ${script} scan --agent\`, fix the first line, then run \`node ${script} prove\`.`,
    'Fix the first line before writing more code; silence means the change passed.',
    `<!-- ${MARKER}: end -->`,
  ].join('\n');
}

function cursorRule(script: string): string {
  return [
    '---',
    'description: pippy factory gates',
    'alwaysApply: true',
    '---',
    '',
    'This project runs the pippy factory: Brief, Build, Clean, Prove, Ship.',
    `Before finishing a change, run \`node ${script} scan --agent\`, fix the first line, then run \`node ${script} prove\`.`,
    '',
  ].join('\n');
}
