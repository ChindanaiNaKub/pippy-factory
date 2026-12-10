import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MCP_SERVER_NAME } from '../core/index.js';
import { gitHooksDirectory } from '../shell/index.js';
import { CLAUDE_IMPORT, detectAgents, type AgentId } from './adapters.js';
import { LAUNCHER_PATH, MARKER } from './launcher.js';

export type CheckState = 'ok' | 'missing' | 'stale' | 'warn';

export interface DoctorCheck {
  readonly name: string;
  readonly state: CheckState;
  readonly detail?: string;
  /** A person, not the adapter, fixes this: no fix command is printed for it. */
  readonly fixable?: boolean;
}

export interface DoctorAgent {
  readonly id: AgentId;
  readonly checks: readonly DoctorCheck[];
  /** The command that fixes this agent, when something is missing or stale. */
  readonly fix?: string;
}

export interface DoctorReport {
  readonly launcher: 'ok' | 'missing';
  readonly handshake: boolean;
  readonly guide: CheckState;
  readonly agents: readonly DoctorAgent[];
  readonly ok: boolean;
}

interface Entry {
  readonly present: boolean;
  readonly launcher: boolean;
}

/**
 * Reads what each agent would actually use, then starts the launcher once and
 * asks for an MCP handshake. A config that names an old absolute path is stale
 * even though the file exists, which is the whole reason for the probe.
 */
export function diagnose(root: string, pathEnv = process.env.PATH ?? ''): DoctorReport {
  const launcher = existsSync(join(root, LAUNCHER_PATH)) ? 'ok' : 'missing';
  const handshake = launcher === 'ok' ? probe(root) : false;
  const guide = guideState(root);
  const agents: DoctorAgent[] = [];

  for (const id of detectAgents(root, pathEnv)) {
    const checks: DoctorCheck[] = [];
    switch (id) {
      case 'claude': {
        checks.push(mcpCheck(jsonServer(join(root, '.mcp.json'), ['mcpServers', 'pippy']), handshake));
        const entry = jsonHook(join(root, '.claude', 'settings.json'), 'claude');
        checks.push(hookCheck(entry));
        checks.push(bypassGuardCheck(claudeBypassGuard(root)));
        if (entry.present && entry.launcher) checks.push(canaryCheck(root, 'claude'));
        checks.push(guideCheck(guide));
        checks.push(claudeImportCheck(root));
        break;
      }
      case 'codex': {
        checks.push(mcpCheck(tomlServer(join(root, '.codex', 'config.toml'))));
        const entry = codexHooks(root);
        checks.push(hookCheck(entry));
        checks.push(bypassGuardCheck(codexBypassGuard(root)));
        if (entry.present && entry.launcher) checks.push(canaryCheck(root, 'codex'));
        checks.push(guideCheck(guide));
        break;
      }
      case 'opencode':
        checks.push(mcpCheck(jsonServer(join(root, 'opencode.json'), ['mcp', 'servers', 'pippy'])));
        checks.push(ownedFileCheck(join(root, '.opencode', 'plugins', 'pippy-factory.ts'), 'plugin'));
        checks.push(noHookCheck('plugin injects context only; no blocking hook'));
        checks.push(noBypassGuardCheck());
        checks.push(guideCheck(guide));
        break;
      case 'cursor':
        checks.push(mcpCheck(jsonServer(join(root, '.cursor', 'mcp.json'), ['mcpServers', 'pippy'])));
        checks.push(ownedFileCheck(join(root, '.cursor', 'rules', 'pippy.mdc'), 'rule'));
        checks.push(noHookCheck('no lifecycle hook; MCP and rules only'));
        checks.push(noBypassGuardCheck());
        checks.push(guideCheck(guide));
        break;
      case 'gemini':
        checks.push(mcpCheck(jsonServer(join(root, '.gemini', 'settings.json'), ['mcpServers', 'pippy'])));
        checks.push(geminiContextCheck(root));
        checks.push(noHookCheck('no lifecycle hook; MCP and rules only'));
        checks.push(noBypassGuardCheck());
        checks.push(guideCheck(guide));
        break;
      case 'copilot':
        checks.push(mcpCheck(jsonServer(join(root, '.mcp.json'), ['mcpServers', 'pippy'])));
        checks.push(copilotInstructionsCheck(root));
        checks.push(noHookCheck('no lifecycle hook; MCP and rules only'));
        checks.push(noBypassGuardCheck());
        checks.push(guideCheck(guide));
        break;
      case 'git': {
        const entry = gitHookState(root);
        checks.push(hookCheck(entry));
        if (entry.present && entry.launcher) checks.push(canaryCheck(root, 'git'));
        break;
      }
      case 'agents':
        checks.push(guideCheck(guide));
        break;
      default:
        throw new Error(`unknown agent: ${String(id)}`);
    }
    const fix = checks.some((check) => check.state !== 'ok' && check.fixable !== false)
      ? `pippy adapters --agent ${id}`
      : undefined;
    agents.push({ id, checks, ...(fix === undefined ? {} : { fix }) });
  }

  const ok =
    launcher === 'ok' &&
    handshake &&
    guide === 'ok' &&
    agents.every((agent) => agent.checks.every((check) => check.state === 'ok' || check.state === 'warn'));
  return { launcher, handshake, guide, agents, ok };
}

/** The human line: one line per agent, then the fix command where an adapter has one. */
export function describeDoctor(report: DoctorReport): string[] {
  const bad = report.agents.filter((agent) => agent.checks.some((check) => check.state === 'missing' || check.state === 'stale')).length;
  const head = report.handshake
    ? `pippy doctor · guide ${report.guide} · ${report.agents.length} agents · ${bad} need attention`
    : `pippy doctor · launcher ${report.launcher} · handshake failed · run pippy adapters`;
  const lines = [head];
  for (const agent of report.agents) {
    const checks = agent.checks.map((check) => `${check.name} ${check.state}${check.detail === undefined ? '' : `: ${check.detail}`}`);
    lines.push(`  ${agent.id} · ${checks.join(' · ')}${agent.fix === undefined ? '' : ` · run ${agent.fix}`}`);
  }
  return lines;
}

/** One initialize line through the launcher: an answer from the real server, not a file we trust. */
function probe(root: string): boolean {
  const request = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } };
  const result = spawnSync(process.execPath, [join(root, LAUNCHER_PATH), 'mcp'], {
    cwd: root,
    input: `${JSON.stringify(request)}\n`,
    encoding: 'utf8',
    timeout: 10_000,
  });
  const line = result.stdout.split('\n').find((entry) => entry.trim().length > 0);
  if (line === undefined) return false;
  try {
    const reply = JSON.parse(line) as { readonly result?: { readonly serverInfo?: { readonly name?: string } } };
    return reply.result?.serverInfo?.name === MCP_SERVER_NAME;
  } catch {
    return false;
  }
}

function mcpCheck(entry: Entry, handshake = true): DoctorCheck {
  if (!entry.present) return { name: 'mcp', state: 'missing', detail: 'no pippy server in the config' };
  if (!entry.launcher) return { name: 'mcp', state: 'stale', detail: 'the config points at a fixed CLI path' };
  return handshake ? { name: 'mcp', state: 'ok' } : { name: 'mcp', state: 'stale', detail: 'the launcher could not start pippy mcp' };
}

function hookCheck(entry: Entry): DoctorCheck {
  if (!entry.present) return { name: 'hooks', state: 'missing', detail: 'no pippy hook' };
  return entry.launcher ? { name: 'hooks', state: 'ok' } : { name: 'hooks', state: 'stale', detail: 'the hook points at a fixed CLI path' };
}

/** An agent with no pippy lifecycle hook is covered on demand, never silently. */
function noHookCheck(detail: string): DoctorCheck {
  return { name: 'hooks', state: 'warn', detail, fixable: false };
}

/**
 * Which agents carry the pre-tool bypass guard: only Claude Code and Codex
 * can refuse a Bash call before it runs, so every other agent says so here
 * instead of leaving the gap unsaid.
 */
function bypassGuardCheck(entry: Entry): DoctorCheck {
  if (!entry.present) return { name: 'bypass guard', state: 'missing', detail: 'no PreToolUse Bash hook' };
  return entry.launcher
    ? { name: 'bypass guard', state: 'ok', detail: 'PreToolUse Bash hook wired' }
    : { name: 'bypass guard', state: 'stale', detail: 'the PreToolUse hook points at a fixed CLI path' };
}

function noBypassGuardCheck(): DoctorCheck {
  return { name: 'bypass guard', state: 'warn', detail: 'no pre-tool hook; a Bash bypass is never seen before it runs', fixable: false };
}

function jsonBypassGuard(path: string, agent: string): Entry {
  const record = parseJson(path);
  if (record === undefined) return { present: false, launcher: false };
  const hooks = record['hooks'];
  if (typeof hooks !== 'object' || hooks === null || Array.isArray(hooks)) return { present: false, launcher: false };
  const groups = (hooks as Record<string, unknown>)['PreToolUse'];
  if (!Array.isArray(groups)) return { present: false, launcher: false };
  for (const group of groups) {
    const text = JSON.stringify(group);
    const matcherBash = typeof group === 'object' && group !== null && (group as Record<string, unknown>)['matcher'] === 'Bash';
    if (matcherBash && new RegExp(`hook\\s+${agent}\\b`).test(text)) return { present: true, launcher: text.includes(LAUNCHER_PATH) };
  }
  return { present: false, launcher: false };
}

function claudeBypassGuard(root: string): Entry {
  return jsonBypassGuard(join(root, '.claude', 'settings.json'), 'claude');
}

function codexBypassGuard(root: string): Entry {
  const hooks = jsonBypassGuard(join(root, '.codex', 'hooks.json'), 'codex');
  if (hooks.present) return hooks;
  const inline = read(join(root, '.codex', 'config.toml'));
  if (inline === undefined) return { present: false, launcher: false };
  // Only pippy's own PreToolUse group certifies the guard: a foreign group for
  // the same event, beside a pippy hook elsewhere, proves nothing about it.
  for (const match of inline.matchAll(/^\s*\[\[hooks\.PreToolUse\]\]/gm)) {
    const start = match.index + match[0].length;
    let end = inline.length;
    for (const line of inline.slice(start).matchAll(/^\s*\[.*$/gm)) {
      if (line[0].trim() === '[[hooks.PreToolUse.hooks]]') continue;
      end = start + (line.index ?? 0);
      break;
    }
    const body = inline.slice(match.index, end);
    if (/hook\s+codex\b/.test(body)) return { present: true, launcher: body.includes(LAUNCHER_PATH) };
  }
  return { present: false, launcher: false };
}

/**
 * Runs the wired hook handler once against this tree. Exit 0 or 2 both prove
 * the handler answered; a crash notice or any other exit proves it did not.
 */
function canaryCheck(root: string, agent: string): DoctorCheck {
  const result = spawnSync(process.execPath, [join(root, LAUNCHER_PATH), 'hook', agent], {
    cwd: root,
    input: `${JSON.stringify({ hook_event_name: 'PostToolUse', cwd: root })}\n`,
    encoding: 'utf8',
    timeout: 15_000,
  });
  const answered = (result.status === 0 || result.status === 2) && !result.stderr.includes('pippy hook could not run');
  return answered
    ? { name: 'canary', state: 'ok', detail: 'handler answers' }
    : { name: 'canary', state: 'stale', detail: 'the hook handler did not answer' };
}

function guideCheck(state: CheckState): DoctorCheck {
  return { name: 'guide', state, ...(state === 'ok' ? {} : { detail: 'AGENTS.md has no pippy block' }) };
}

/** Claude Code reads AGENTS.md through CLAUDE.md: absent gets the import, foreign is left to its owner. */
function claudeImportCheck(root: string): DoctorCheck {
  const text = read(join(root, 'CLAUDE.md'));
  if (text === undefined) return { name: 'import', state: 'missing', detail: 'no CLAUDE.md import of AGENTS.md' };
  if (text.split('\n').some((line) => line.trim() === CLAUDE_IMPORT.trim())) return { name: 'import', state: 'ok' };
  return { name: 'import', state: 'stale', detail: 'add @AGENTS.md to your CLAUDE.md yourself', fixable: false };
}

/** Only the instructions file pippy wrote is ours; a person's file is left to them. */
function copilotInstructionsCheck(root: string): DoctorCheck {
  const text = read(join(root, '.github', 'copilot-instructions.md'));
  if (text === undefined || !text.includes(`${MARKER}: begin`)) {
    return { name: 'instructions', state: 'missing', detail: 'no pippy instructions file' };
  }
  return text.includes(`${MARKER}: end`) && text.includes(LAUNCHER_PATH)
    ? { name: 'instructions', state: 'ok' }
    : { name: 'instructions', state: 'stale', detail: 'add the pippy block to your instructions yourself', fixable: false };
}

/** Gemini CLI needs AGENTS.md in its context file list; GEMINI.md may stay beside it. */
function geminiContextCheck(root: string): DoctorCheck {
  const settings = parseJson(join(root, '.gemini', 'settings.json'));
  const context = settings === undefined ? undefined : settings['context'];
  if (typeof context !== 'object' || context === null || Array.isArray(context)) {
    return { name: 'context', state: 'missing', detail: 'AGENTS.md is not a Gemini context file' };
  }
  const names = (context as Record<string, unknown>)['fileName'];
  const listed = Array.isArray(names) ? names.includes('AGENTS.md') : names === 'AGENTS.md';
  return listed
    ? { name: 'context', state: 'ok' }
    : { name: 'context', state: 'missing', detail: 'AGENTS.md is not a Gemini context file' };
}

function ownedFileCheck(path: string, name: string): DoctorCheck {
  const text = read(path);
  if (text === undefined || !text.includes(MARKER)) return { name, state: 'missing', detail: 'no pippy file' };
  return text.includes(LAUNCHER_PATH)
    ? { name, state: 'ok' }
    : { name, state: 'stale', detail: 'the file points at a fixed CLI path' };
}

function guideState(root: string): CheckState {
  const text = read(join(root, 'AGENTS.md'));
  if (text === undefined) return 'missing';
  if (!text.includes(`${MARKER}: begin`) || !text.includes(`${MARKER}: end`)) return 'missing';
  return text.includes(LAUNCHER_PATH) ? 'ok' : 'stale';
}

function jsonServer(path: string, parts: readonly string[]): Entry {
  const record = parseJson(path);
  if (record === undefined) return { present: false, launcher: false };
  let value: unknown = record;
  for (const part of parts) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return { present: false, launcher: false };
    value = (value as Record<string, unknown>)[part];
  }
  if (value === undefined) return { present: false, launcher: false };
  return { present: true, launcher: JSON.stringify(value).includes(LAUNCHER_PATH) };
}

function jsonHook(path: string, agent: string): Entry {
  const record = parseJson(path);
  if (record === undefined) return { present: false, launcher: false };
  const hooks = record['hooks'];
  if (typeof hooks !== 'object' || hooks === null || Array.isArray(hooks)) return { present: false, launcher: false };
  for (const groups of Object.values(hooks as Record<string, unknown>)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      const text = JSON.stringify(group);
      if (new RegExp(`hook\\s+${agent}\\b`).test(text)) return { present: true, launcher: text.includes(LAUNCHER_PATH) };
    }
  }
  return { present: false, launcher: false };
}

function tomlServer(path: string): Entry {
  const text = read(path);
  if (text === undefined || !/^\s*\[mcp_servers\.pippy\]\s*$/m.test(text)) return { present: false, launcher: false };
  return { present: true, launcher: text.includes(LAUNCHER_PATH) };
}

function codexHooks(root: string): Entry {
  const inline = read(join(root, '.codex', 'config.toml'));
  if (inline !== undefined && /hook codex/.test(inline)) return { present: true, launcher: inline.includes(LAUNCHER_PATH) };
  return jsonHook(join(root, '.codex', 'hooks.json'), 'codex');
}

function gitHookState(root: string): Entry {
  const hooks = gitHooksDirectory(root);
  if (hooks === undefined) return { present: false, launcher: false };
  const text = [read(join(hooks, 'pre-commit')), read(join(hooks, 'pre-push'))].filter((entry) => entry !== undefined).join('\n');
  if (!/hook git/.test(text)) return { present: false, launcher: false };
  return { present: true, launcher: text.includes(LAUNCHER_PATH) };
}

function parseJson(path: string): Record<string, unknown> | undefined {
  const text = read(path);
  if (text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

function read(path: string): string | undefined {
  if (!existsSync(path)) return undefined;
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}
