import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, relative as relativePath, sep } from 'node:path';
import { gitHooksDirectory } from '../shell/index.js';
import {
  CLI_PATH_FILE,
  LAUNCHER_PATH,
  MARKER,
  launcherArgs,
  launcherCommand,
  launcherSource,
} from './launcher.js';

export type AdapterStatus = 'written' | 'removed' | 'unchanged' | 'skipped';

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

export type AgentId = 'claude' | 'codex' | 'opencode' | 'cursor' | 'git' | 'agents';

export const AGENT_IDS: readonly AgentId[] = ['claude', 'codex', 'opencode', 'cursor', 'git', 'agents'];

/** The whole file we write for Claude Code when the project has none. */
export const CLAUDE_IMPORT = '@AGENTS.md\n';

/** A person may write that same line themselves, so ownership is kept beside it. */
const CLAUDE_IMPORT_MARK = '.pippy/agent/claude-import';

export interface AdapterOptions {
  /** The built CLI running this command, recorded for the launcher's last fallback. */
  readonly script: string;
  /** Wire every agent instead of only the ones installed here. */
  readonly all?: boolean;
  /** Wire or remove just this one agent. */
  readonly agent?: AgentId | undefined;
  /** Report the outcomes without touching the disk. */
  readonly dryRun?: boolean;
}

interface Context {
  readonly root: string;
  readonly options: AdapterOptions;
}

/**
 * Wires the factory into the coding agents a project already uses, without
 * touching what is already there: every JSON file is merged in place, a TOML
 * file only gains a section it does not have, and a git hook that already
 * existed is renamed next to the shim and still runs first. Running it twice
 * writes nothing the second time.
 */
export function installAdapters(root: string, options: AdapterOptions): AdapterOutcome[] {
  const ctx: Context = { root, options };
  const selected = options.agent !== undefined ? [options.agent] : options.all ? AGENT_IDS : detectAgents(root);
  const outcomes: AdapterOutcome[] = [installRuntime(ctx)];
  for (const id of selected) outcomes.push(installAgent(ctx, id));
  return outcomes;
}

/**
 * Removes only what the adapters wrote: a marked git hook is restored from its
 * `.pippy-local` neighbour, and marked entries and files go. An entry or a hook
 * that is not ours is left byte for byte as it was.
 */
export function uninstallAdapters(root: string, options: { readonly agent?: AgentId | undefined; readonly dryRun?: boolean } = {}): AdapterOutcome[] {
  const ctx: Context = { root, options: { script: '', ...options } };
  const selected = options.agent !== undefined ? [options.agent] : AGENT_IDS;
  // The launcher is shared: removing one agent must not break the others.
  const outcomes: AdapterOutcome[] = options.agent === undefined ? [removeRuntime(ctx)] : [];
  for (const id of selected) outcomes.push(removeAgent(ctx, id));
  if (options.agent === undefined && !options.dryRun) {
    const folder = join(root, '.pippy', 'agent');
    if (existsSync(folder) && readdirSync(folder).length === 0) rmdirSync(folder);
  }
  return outcomes;
}

/** The agents installed here: a project folder or the agent's CLI on PATH. Git hooks and the guide are always written. */
export function detectAgents(root: string, pathEnv = process.env.PATH ?? ''): readonly AgentId[] {
  const found: AgentId[] = [];
  if (existsSync(join(root, '.claude')) || onPath('claude', pathEnv)) found.push('claude');
  if (existsSync(join(root, '.codex')) || onPath('codex', pathEnv)) found.push('codex');
  if (existsSync(join(root, 'opencode.json')) || onPath('opencode', pathEnv)) found.push('opencode');
  if (existsSync(join(root, '.cursor')) || onPath('cursor', pathEnv)) found.push('cursor');
  return [...found, 'git', 'agents'];
}

/** One launcher for every config, plus the machine-specific path it falls back to. */
function installRuntime(ctx: Context): AdapterOutcome {
  const launcher = join(ctx.root, LAUNCHER_PATH);
  const recorded = join(ctx.root, CLI_PATH_FILE);
  return {
    id: 'runtime',
    files: [
      writeIfChanged(ctx, launcher, launcherSource(), readText(launcher)),
      writeIfChanged(ctx, recorded, `${ctx.options.script}\n`, readText(recorded)),
    ],
  };
}

function removeRuntime(ctx: Context): AdapterOutcome {
  const launcher = join(ctx.root, LAUNCHER_PATH);
  const recorded = join(ctx.root, CLI_PATH_FILE);
  const files = [
    deleteMarked(ctx, launcher),
    deleteFile(ctx, recorded, readText(recorded) !== undefined),
  ];
  const folder = join(ctx.root, '.pippy', 'agent');
  if (!ctx.options.dryRun && existsSync(folder) && readdirSync(folder).length === 0) rmdirSync(folder);
  return { id: 'runtime', files };
}

function installAgent(ctx: Context, id: AgentId): AdapterOutcome {
  switch (id) {
    case 'claude': return installClaude(ctx);
    case 'codex': return installCodex(ctx);
    case 'opencode': return installOpenCode(ctx);
    case 'cursor': return installCursor(ctx);
    case 'git': return installGitHooks(ctx);
    case 'agents': return installAgentGuide(ctx);
    default: throw new Error(`unknown agent: ${String(id)}`);
  }
}

function removeAgent(ctx: Context, id: AgentId): AdapterOutcome {
  switch (id) {
    case 'claude': return removeClaude(ctx);
    case 'codex': return removeCodex(ctx);
    case 'opencode': return removeOpenCode(ctx);
    case 'cursor': return removeCursor(ctx);
    case 'git': return removeGitHooks(ctx);
    case 'agents': return removeAgentGuide(ctx);
    default: throw new Error(`unknown agent: ${String(id)}`);
  }
}

/** The line a person reads after init: what changed, then what was already in place. */
export function describeAdapters(outcomes: readonly AdapterOutcome[], dryRun = false, removing = false): string[] {
  const files = outcomes.flatMap((outcome) => outcome.files);
  const changed = files.filter((file) => file.status === 'written' || file.status === 'removed');
  const skipped = files.filter((file) => file.status === 'skipped');
  const agents = outcomes.filter((outcome) => outcome.id !== 'runtime').length;
  const count = `${changed.length} ${changed.length === 1 ? 'file' : 'files'}`;
  const head = dryRun
    ? `pippy adapters · dry run · ${count} would change · ${agents} agents`
    : changed.length === 0
      ? `pippy adapters · already wired · ${files.length} files`
      : removing
        ? `pippy adapters · ${count} removed · ${agents} agents`
        : `pippy adapters · ${count} wired · ${agents} agents`;
  const lines = [head, `  ${changed.map((file) => file.path).join(' · ') || 'nothing to write'}`];
  for (const file of skipped.slice(0, 2)) lines.push(`  ${file.path} · ${file.reason ?? 'left alone'}`);
  return lines;
}

function installClaude(ctx: Context): AdapterOutcome {
  const mcp = mergeJsonFile(ctx, join(ctx.root, '.mcp.json'), (record) => {
    const servers = objectAt(record, 'mcpServers');
    servers['pippy'] = { type: 'stdio', command: 'node', args: launcherArgs('mcp') };
  });

  const settings = mergeJsonFile(ctx, join(ctx.root, '.claude', 'settings.json'), (record) => {
    const hooks = objectAt(record, 'hooks');
    addHookGroup(hooks, 'PostToolUse', 'Edit|Write|MultiEdit', launcherCommand('hook', 'claude'), 30, 'claude');
    addHookGroup(hooks, 'Stop', undefined, launcherCommand('hook', 'claude'), 60, 'claude');
  });

  return { id: 'claude', files: [mcp, settings, writeClaudeImport(ctx)] };
}

function removeClaude(ctx: Context): AdapterOutcome {
  return {
    id: 'claude',
    files: [
      removeJsonFile(ctx, join(ctx.root, '.mcp.json'), (record) => removeServer(record, 'mcpServers')),
      removeJsonFile(ctx, join(ctx.root, '.claude', 'settings.json'), (record) => removeHooks(record, 'claude')),
      removeClaudeImport(ctx),
    ],
  };
}

/**
 * Claude Code reads AGENTS.md only when there is no CLAUDE.md, so a project
 * without one needs the import. A CLAUDE.md that already exists belongs to the
 * person who wrote it and is left byte for byte as it was.
 */
function writeClaudeImport(ctx: Context): FileOutcome {
  const path = join(ctx.root, 'CLAUDE.md');
  const existing = readText(path);
  if (existing !== undefined) {
    return { path: displayPath(ctx.root, path), status: 'skipped', reason: 'an existing CLAUDE.md is left alone' };
  }
  const outcome = writeIfChanged(ctx, path, CLAUDE_IMPORT, undefined);
  if (outcome.status === 'written' && !ctx.options.dryRun) {
    const mark = join(ctx.root, CLAUDE_IMPORT_MARK);
    mkdirSync(dirname(mark), { recursive: true });
    writeFileSync(mark, `${MARKER}: the CLAUDE.md import is ours\n`, 'utf8');
  }
  return outcome;
}

/** A one-line import is only ours to delete when the ownership mark is still beside it. */
function removeClaudeImport(ctx: Context): FileOutcome {
  const path = join(ctx.root, 'CLAUDE.md');
  const mark = join(ctx.root, CLAUDE_IMPORT_MARK);
  const ours = readText(path) === CLAUDE_IMPORT && readText(mark) !== undefined;
  if (!ctx.options.dryRun) rmSync(mark, { force: true });
  return deleteFile(ctx, path, ours);
}

function installCodex(ctx: Context): AdapterOutcome {
  const configPath = join(ctx.root, '.codex', 'config.toml');
  const config = readText(configPath) ?? '';
  const hooksPath = join(ctx.root, '.codex', 'hooks.json');

  // Codex warns when one layer holds both hooks.json and an inline [hooks] table,
  // so an existing inline table keeps the hooks and hooks.json is left untouched.
  const inlineHooks = /^\s*\[\[?hooks[.\]]/m.test(config);
  const files: FileOutcome[] = [];
  if (inlineHooks) {
    files.push(appendTomlHooks(ctx, configPath));
    files.push(skipped(ctx.root, hooksPath, 'config.toml already declares hooks inline'));
  } else {
    files.push(
      mergeJsonFile(ctx, hooksPath, (record) => {
        const hooks = objectAt(record, 'hooks');
        addHookGroup(hooks, 'PostToolUse', 'Edit|Write|apply_patch', launcherCommand('hook', 'codex'), 30, 'codex');
        addHookGroup(hooks, 'Stop', undefined, launcherCommand('hook', 'codex'), 60, 'codex');
      }),
    );
  }

  files.push(appendTomlServer(ctx, configPath));
  return { id: 'codex', files };
}

function removeCodex(ctx: Context): AdapterOutcome {
  const configPath = join(ctx.root, '.codex', 'config.toml');
  return {
    id: 'codex',
    files: [
      removeToml(ctx, configPath),
      removeJsonFile(ctx, join(ctx.root, '.codex', 'hooks.json'), (record) => removeHooks(record, 'codex')),
    ],
  };
}

function installOpenCode(ctx: Context): AdapterOutcome {
  const config = mergeJsonFile(ctx, join(ctx.root, 'opencode.json'), (record) => {
    const mcp = objectAt(record, 'mcp');
    const servers = objectAt(mcp, 'servers');
    servers['pippy'] = { type: 'local', command: ['node', ...launcherArgs('mcp')] };
  });

  return { id: 'opencode', files: [config, writePluginFile(ctx)] };
}

function removeOpenCode(ctx: Context): AdapterOutcome {
  const plugin = join(ctx.root, '.opencode', 'plugins', 'pippy-factory.ts');
  return {
    id: 'opencode',
    files: [
      removeJsonFile(ctx, join(ctx.root, 'opencode.json'), (record) => removeServer(record, 'mcp.servers')),
      deleteMarked(ctx, plugin),
    ],
  };
}

function installCursor(ctx: Context): AdapterOutcome {
  const mcp = mergeJsonFile(ctx, join(ctx.root, '.cursor', 'mcp.json'), (record) => {
    const servers = objectAt(record, 'mcpServers');
    servers['pippy'] = { command: 'node', args: launcherArgs('mcp') };
  });
  const rule = writeIfAbsent(ctx, join(ctx.root, '.cursor', 'rules', 'pippy.mdc'), cursorRule());
  return { id: 'cursor', files: [mcp, rule] };
}

function removeCursor(ctx: Context): AdapterOutcome {
  const rule = join(ctx.root, '.cursor', 'rules', 'pippy.mdc');
  return {
    id: 'cursor',
    files: [
      removeJsonFile(ctx, join(ctx.root, '.cursor', 'mcp.json'), (record) => removeServer(record, 'mcpServers')),
      deleteMarked(ctx, rule),
    ],
  };
}

function installGitHooks(ctx: Context): AdapterOutcome {
  // git names the folder it will actually run, which a linked worktree and a
  // configured hooks path both move; outside a repository there is no folder to write.
  const hooks = gitHooksDirectory(ctx.root);
  if (hooks === undefined) {
    return { id: 'git', files: [{ path: '.git/hooks', status: 'skipped', reason: 'no git repository here' }] };
  }
  const files: FileOutcome[] = [];
  for (const name of ['pre-commit', 'pre-push'] as const) files.push(installGitHook(ctx, hooks, name));
  return { id: 'git', files };
}

function removeGitHooks(ctx: Context): AdapterOutcome {
  const hooks = gitHooksDirectory(ctx.root);
  if (hooks === undefined) {
    return { id: 'git', files: [{ path: '.git/hooks', status: 'skipped', reason: 'no git repository here' }] };
  }
  const files: FileOutcome[] = [];
  for (const name of ['pre-commit', 'pre-push'] as const) files.push(removeGitHook(ctx, hooks, name));
  return { id: 'git', files };
}

function installAgentGuide(ctx: Context): AdapterOutcome {
  const path = join(ctx.root, 'AGENTS.md');
  const guide = agentGuide();
  const existing = readText(path);
  if (existing === undefined) return { id: 'agents', files: [writeIfChanged(ctx, path, `${guide}\n`, undefined)] };
  if (existing.includes(guide)) return { id: 'agents', files: [{ path: 'AGENTS.md', status: 'unchanged' }] };
  return { id: 'agents', files: [writeIfChanged(ctx, path, replaceBlock(existing, guide), existing)] };
}

function removeAgentGuide(ctx: Context): AdapterOutcome {
  const path = join(ctx.root, 'AGENTS.md');
  const existing = readText(path);
  if (existing === undefined) return { id: 'agents', files: [unchanged(ctx.root, path)] };
  return { id: 'agents', files: [writeIfChanged(ctx, path, removeBlock(existing), existing)] };
}

/**
 * A shim in .git/hooks that runs the hook this project already had and then the
 * factory gate. The old hook keeps its bytes under `<name>.pippy-local`, so
 * removing pippy is a matter of restoring that one file.
 */
function installGitHook(ctx: Context, hooks: string, name: string): FileOutcome {
  const shim = join(hooks, name);
  const previous = `${shim}.pippy-local`;

  const current = readText(shim);
  const foreign = current !== undefined && !current.includes(MARKER);
  if (foreign) {
    // A hook we did not write is chained by renaming it once. When that name is
    // already taken, writing our shim would delete one of the two hooks, so the
    // pair is left exactly as it is and the line says so.
    if (existsSync(previous)) return skipped(ctx.root, shim, 'a hook that is not pippy is at this name; it and its neighbour are left alone');
    if (!ctx.options.dryRun) renameSync(shim, previous);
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
    `exec ${launcherCommand('hook', 'git', name)}`,
    '',
  ].join('\n');

  const outcome = writeIfChanged(ctx, shim, text, current);
  if (outcome.status === 'written' && !ctx.options.dryRun) chmodSync(shim, 0o755);
  return outcome;
}

function removeGitHook(ctx: Context, hooks: string, name: string): FileOutcome {
  const shim = join(hooks, name);
  const previous = `${shim}.pippy-local`;
  const current = readText(shim);
  if (current === undefined || !current.includes(MARKER)) return unchanged(ctx.root, shim);

  const saved = readText(previous);
  if (saved !== undefined) {
    const mode = statSync(previous).mode & 0o777;
    const outcome = writeIfChanged(ctx, shim, saved, current);
    if (outcome.status === 'written' && !ctx.options.dryRun) chmodSync(shim, mode);
    if (!ctx.options.dryRun) rmSync(previous, { force: true });
    return outcome;
  }
  return deleteFile(ctx, shim, true);
}

/** The plugin OpenCode discovers from .opencode/plugins on its own. */
function writePluginFile(ctx: Context): FileOutcome {
  return writeIfAbsent(ctx, join(ctx.root, '.opencode', 'plugins', 'pippy-factory.ts'), pluginSource());
}

function pluginSource(): string {
  return [
    `// ${MARKER}: put the factory state in front of the agent on every model request.`,
    "import { execFile } from 'node:child_process'",
    "import { Plugin } from '@opencode/plugin'",
    '',
    `const LAUNCHER = ${JSON.stringify(LAUNCHER_PATH)}`,
    '',
    'const glance = (cwd: string) =>',
    '  new Promise<string>((resolve) => {',
    "    execFile('node', [LAUNCHER, 'glance'], { cwd }, (_error, stdout) => resolve(stdout))",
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
}

/**
 * `[mcp_servers.pippy]` appended only when the file has no such table. Appending
 * keeps every existing byte, which is the cheapest honest merge for TOML.
 */
function appendTomlServer(ctx: Context, path: string): FileOutcome {
  const existing = readText(path);
  if (existing !== undefined && /^\s*\[mcp_servers\.pippy\]\s*$/m.test(existing)) return unchanged(ctx.root, path);
  const block = [
    '',
    `# ${MARKER}: the factory as an MCP server`,
    '[mcp_servers.pippy]',
    'command = "node"',
    `args = [${JSON.stringify(LAUNCHER_PATH)}, "mcp"]`,
    '',
  ].join('\n');
  const prefix = existing ?? '';
  const separator = existing !== undefined && !existing.endsWith('\n') ? '\n' : '';
  return writeIfChanged(ctx, path, `${prefix}${separator}${block}`, existing);
}

/** The inline form, for a config.toml that already declares hooks and must keep doing so in one place. */
function appendTomlHooks(ctx: Context, path: string): FileOutcome {
  const existing = readText(path) ?? '';
  if (existing.includes(`${MARKER}: hooks`)) return unchanged(ctx.root, path);
  const group = (event: string, matcher: string | undefined): string =>
    [
      '',
      `# ${MARKER}: hooks`,
      `[[hooks.${event}]]`,
      ...(matcher === undefined ? [] : [`matcher = ${JSON.stringify(matcher)}`]),
      '',
      `[[hooks.${event}.hooks]]`,
      'type = "command"',
      `command = ${JSON.stringify(launcherCommand('hook', 'codex'))}`,
      'timeout = 30',
    ].join('\n');
  const separator = existing.length === 0 || existing.endsWith('\n') ? '' : '\n';
  const text = `${existing}${separator}${group('PostToolUse', 'Edit|Write|apply_patch')}\n${group('Stop', undefined)}\n`;
  return writeIfChanged(ctx, path, text, existing);
}

function removeToml(ctx: Context, path: string): FileOutcome {
  const existing = readText(path);
  if (existing === undefined) return unchanged(ctx.root, path);
  const blocks = splitToml(existing);
  const ownEvents = new Set<string>();
  for (const block of blocks) {
    if (/hook codex/.test(block.body) && hasOurPath(block.body)) {
      const event = /^\s*\[\[hooks\.([^.\]]+)/.exec(block.heading ?? '');
      if (event !== null) ownEvents.add(event[1] ?? '');
    }
  }
  const kept = blocks.filter((block) => {
    const heading = block.heading ?? '';
    if (/^\s*\[mcp_servers\.pippy\]\s*$/.test(heading)) return false;
    const event = /^\s*\[\[hooks\.([^.\]]+)/.exec(heading);
    return event === null || !ownEvents.has(event[1] ?? '');
  });
  const text = kept
    .flatMap((block) => block.lines)
    .filter((line) => line !== `# ${MARKER}: hooks` && line !== `# ${MARKER}: the factory as an MCP server`)
    .join('\n');
  return writeIfChanged(ctx, path, text, existing);
}

function splitToml(text: string): { readonly heading: string | undefined; readonly lines: readonly string[]; readonly body: string }[] {
  const blocks: { heading: string | undefined; lines: string[] }[] = [];
  for (const line of text.split('\n')) {
    if (/^\s*\[/.test(line)) blocks.push({ heading: line, lines: [line] });
    else if (blocks.length === 0) blocks.push({ heading: undefined, lines: [line] });
    else blocks[blocks.length - 1]?.lines.push(line);
  }
  return blocks.map((block) => ({ ...block, body: block.lines.join('\n') }));
}

function hasOurPath(text: string): boolean {
  return text.includes(LAUNCHER_PATH) || text.includes(MARKER) || text.includes('cli/main.js');
}

function mergeJsonFile(ctx: Context, path: string, merge: (record: Record<string, unknown>) => void): FileOutcome {
  const existing = readText(path);
  let record: Record<string, unknown> = {};
  if (existing !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(existing);
    } catch {
      return skipped(ctx.root, path, 'not JSON, so it is left alone');
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return skipped(ctx.root, path, 'not a JSON object, so it is left alone');
    }
    record = parsed as Record<string, unknown>;
  }
  merge(record);
  return writeIfChanged(ctx, path, `${JSON.stringify(record, null, 2)}\n`, existing);
}

function removeJsonFile(ctx: Context, path: string, remove: (record: Record<string, unknown>) => void): FileOutcome {
  const existing = readText(path);
  if (existing === undefined) return unchanged(ctx.root, path);
  let record: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(existing);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return skipped(ctx.root, path, 'not a JSON object, so it is left alone');
    }
    record = parsed as Record<string, unknown>;
  } catch {
    return skipped(ctx.root, path, 'not JSON, so it is left alone');
  }
  const before = JSON.stringify(record);
  remove(record);
  if (JSON.stringify(record) === before) return unchanged(ctx.root, path);
  return writeIfChanged(ctx, path, `${JSON.stringify(record, null, 2)}\n`, existing);
}

/** Drops the server we own by its key; a server somebody else added keeps its entry. */
function removeServer(record: Record<string, unknown>, path: string): void {
  const parent = atPath(record, path.split('.'));
  if (parent !== undefined && typeof parent['pippy'] === 'object') delete parent['pippy'];
}

/** Drops only the hook groups whose command is a pippy hook for this agent. */
function removeHooks(record: Record<string, unknown>, agent: string): void {
  const hooks = atPath(record, ['hooks']);
  if (hooks === undefined) return;
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue;
    const kept = groups.filter((group) => !isOurHook(group, agent));
    if (kept.length === groups.length) continue;
    if (kept.length === 0) delete hooks[event];
    else hooks[event] = kept;
  }
}

function isOurHook(group: unknown, agent: string): boolean {
  const text = JSON.stringify(group);
  return new RegExp(`hook\\s+${agent}\\b`).test(text) && hasOurPath(text);
}

function atPath(record: Record<string, unknown>, parts: readonly string[]): Record<string, unknown> | undefined {
  let current: Record<string, unknown> = record;
  for (const part of parts) {
    const value = current[part];
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
    current = value as Record<string, unknown>;
  }
  return current;
}

function addHookGroup(
  hooks: Record<string, unknown>,
  event: string,
  matcher: string | undefined,
  command: string,
  timeout: number,
  agent: string,
): void {
  const groups = hooks[event];
  const list = Array.isArray(groups) ? (groups as unknown[]) : [];
  hooks[event] = list;
  // A group that already runs this pippy hook belongs to us: upgrade its path in
  // place so a config written by an older version moves to the launcher.
  for (const group of list) {
    if (!isOurHook(group, agent)) continue;
    if (typeof group !== 'object' || group === null || Array.isArray(group)) continue;
    const entry = group as Record<string, unknown>;
    const inner = Array.isArray(entry['hooks']) ? entry['hooks'] : [];
    for (const hook of inner) {
      if (typeof hook !== 'object' || hook === null || Array.isArray(hook)) continue;
      (hook as Record<string, unknown>)['command'] = command;
      (hook as Record<string, unknown>)['timeout'] = timeout;
    }
    return;
  }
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
function writeIfChanged(ctx: Context, path: string, text: string, existing: string | undefined): FileOutcome {
  const shown = displayPath(ctx.root, path);
  if (existing === text) return { path: shown, status: 'unchanged' };
  if (!ctx.options.dryRun) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, 'utf8');
  }
  return { path: shown, status: 'written' };
}

/** A file the project owns once written: a person may edit it, so it is never rewritten. */
function writeIfAbsent(ctx: Context, path: string, text: string): FileOutcome {
  const existing = readText(path);
  if (existing !== undefined) return { path: displayPath(ctx.root, path), status: 'unchanged' };
  return writeIfChanged(ctx, path, text, undefined);
}

function deleteMarked(ctx: Context, path: string): FileOutcome {
  const existing = readText(path);
  if (existing === undefined || !existing.includes(MARKER)) return unchanged(ctx.root, path);
  return deleteFile(ctx, path);
}

function deleteFile(ctx: Context, path: string, present = true): FileOutcome {
  const shown = displayPath(ctx.root, path);
  if (!present) return { path: shown, status: 'unchanged' };
  if (!ctx.options.dryRun) rmSync(path, { force: true });
  return { path: shown, status: 'removed' };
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

function removeBlock(existing: string): string {
  const start = existing.indexOf(`<!-- ${MARKER}: begin -->`);
  const ending = `<!-- ${MARKER}: end -->`;
  const end = existing.indexOf(ending);
  if (start === -1 || end === -1 || end < start) return existing;
  return `${existing.slice(0, start)}${existing.slice(end + ending.length)}`;
}

function onPath(name: string, pathEnv: string): boolean {
  const names = process.platform === 'win32' ? [`${name}.cmd`, `${name}.exe`, name] : [name];
  return pathEnv.split(delimiter).some((dir) => dir.length > 0 && names.some((candidate) => existsSync(join(dir, candidate))));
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

/** One contract: both the AGENTS.md block and the Cursor rule are built from these lines. */
function guideBody(): readonly string[] {
  return [
    '## pippy-factory',
    '',
    'This project runs the pippy factory: Brief, Build, Clean, Prove, Ship. One `advance()` gate decides every move, from the terminal, a hook or MCP.',
    '',
    'For every change:',
    `1. Read \`${launcherCommand('glance')}\` for the state, intent, hotspots and next command.`,
    `2. Edit, run \`${launcherCommand('scan', '--agent')}\`, fix the first repair line and repeat until it prints nothing.`,
    `3. Run \`${launcherCommand('prove')}\` and read the verdict; a failing seed replays the run.`,
    `4. At Ship, ask a person to answer the intent check with \`${launcherCommand('intent', '--yes')}\` or \`${launcherCommand('intent', '--no')}\`. Never answer it for them.`,
    `5. Pass the step with \`${launcherCommand('step', 'pass')}\` only when the scan is silent and the proof passes.`,
    '',
    'Stop when the scan is silent, the proof passes and the next command needs a person. Do not edit `.pippy/spec.json` or `.pippy/state.json` to get past a gate; a spec edit breaks its lock until a person reviews it.',
    '',
    'Exit `0` means pass, `2` means blocked or a broken spec lock, `1` means an error. Silence from a hook means the edit passed; repair lines or exit `2` mean fix the first line and repeat.',
    '',
    'With MCP tools, use `scan_diff`, `check_invariants` and `pippy_check` for the card and its one next command, `factory_status` and `factory_context` to read, and `factory_advance` to move a step. The `fix_change`, `explain_block` and `ship_check` prompts follow this loop.',
  ];
}

function agentGuide(): string {
  return [`<!-- ${MARKER}: begin -->`, ...guideBody(), `<!-- ${MARKER}: end -->`].join('\n');
}

function cursorRule(): string {
  return [
    '---',
    'description: pippy factory gates',
    'alwaysApply: true',
    '---',
    '',
    `<!-- ${MARKER}: generated from the same guidance as AGENTS.md -->`,
    ...guideBody(),
    '',
  ].join('\n');
}
