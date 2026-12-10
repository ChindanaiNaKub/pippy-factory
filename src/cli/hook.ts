import { readFileSync, statSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import {
  agentDiagnostics,
  countFindings,
  effectiveStoppingRules,
  hookBypassFindings,
  parseSpec,
  parseSpecLock,
  refusalReasons,
  verifySpecLock,
  type FactorySpec,
  type Finding,
} from '../core/index.js';
import { readJson, type PippyPaths } from '../shell/index.js';
import { findProjectRoot } from '../shell/index.js';
import { pippyPaths } from '../shell/index.js';
import { glance } from './glance.js';
import { DEFAULT_RUNS, DEFAULT_SEED, DEFAULT_STEPS, prove } from './prove.js';
import { collectFindings, type ScanRequest } from './scan.js';

export interface HookOutcome {
  readonly code: number;
  /** Terse repair lines for the agent; empty means the change passed. */
  readonly lines: readonly string[];
  /** One explanation for a hook that cannot gate, such as a project that is not briefed. */
  readonly notice: string | undefined;
  /** The card a session-start hook puts in front of the model, when one was asked for. */
  readonly context?: string;
  /**
   * The one advice line a pre-tool hook delivers at exit 0 as JSON context:
   * a harness never shows stderr from an exit-0 hook, so stderr advice would
   * reach nobody while the command runs anyway.
   */
  readonly advice?: string;
}

/**
 * The lifecycle hook every agent calls: an edit is checked against the change it
 * made, and a stop is checked against the whole proof. The exit code is the
 * contract (2 blocks, and only a stopping finding, refused evidence, a
 * tampered lock or a failed proof blocks by default), the lines are for the
 * agent and stay at most four, and a broken pippy never takes the agent down
 * with it, because a hook that throws would stop work the factory exists to guide.
 */
export function runHook(
  root: string,
  key: string | undefined,
  event: string | undefined,
  stdin: string,
  options: { readonly strict?: boolean } = {},
): HookOutcome {
  try {
    return gate(root, key, event, stdin, options.strict === true);
  } catch (error) {
    return { code: 0, lines: [], notice: `pippy hook could not run: ${error instanceof Error ? error.message : String(error)}` };
  }
}

function gate(root: string, key: string | undefined, event: string | undefined, stdin: string, strict: boolean): HookOutcome {
  const kind = hookKind(key, event, stdin);
  if (kind === 'context') return contextGate(root, strict);
  if (kind === 'pre-tool') return preToolGate(root, stdin, strict);

  const paths = pippyPaths(root);
  const spec = parseSpec(readJson(paths.spec));
  if (spec === undefined) return { code: 0, lines: [], notice: 'run pippy init to brief this project' };

  if (kind === 'stop') return stopGate(root, paths, strict);
  const request: ScanRequest =
    kind === 'commit'
      ? { diff: false, staged: true, base: undefined, strict }
      : { diff: true, staged: false, base: undefined, strict };
  return scanGate(root, paths, spec, request);
}

/**
 * A session start is not a gate: it hands the model the real card so it knows
 * the state, the intent, the hot spots and the next command before its first
 * turn. An unbriefed project gets no text and no error, because a hook must
 * never be why a session cannot open.
 */
function contextGate(root: string, strict: boolean): HookOutcome {
  const card = glance(root, { diff: false, staged: false, base: undefined, strict });
  if (card.lines.length === 0) return { code: 0, lines: [], notice: undefined };
  return { code: 0, lines: [], notice: undefined, context: card.lines.join('\n') };
}

/**
 * A pre-tool look at a Bash command before it runs: a plain hook bypass
 * advises one line at exit 0, delivered as JSON context both harnesses read
 * (stderr at exit 0 reaches neither), and refuses at exit 2 only when the
 * project's stopping policy names hook/bypass; both harnesses that wire this
 * hook (Claude Code and Codex) block the call on exit 2 with the stderr line
 * as the reason. Any other tool, or a payload without a command, is not
 * looked at, so the guard never slows a call it has nothing to say about.
 */
function preToolGate(root: string, stdin: string, strict: boolean): HookOutcome {
  const payload = payloadRecord(stdin);
  if (payload?.['tool_name'] !== 'Bash') return { code: 0, lines: [], notice: undefined };
  const input = payload['tool_input'];
  const command = typeof input === 'object' && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>)['command'] : undefined;
  if (typeof command !== 'string' || command.trim().length === 0) return { code: 0, lines: [], notice: undefined };
  const findings = hookBypassFindings(command);
  if (findings.length === 0) return { code: 0, lines: [], notice: undefined };
  const stops = effectiveStoppingRules(readJson(pippyPaths(root).review), strict);
  const line = agentDiagnostics(findings)[0] ?? '';
  return stops.includes('hook/bypass')
    ? { code: 2, lines: [line], notice: undefined }
    : { code: 0, lines: [], notice: undefined, advice: line };
}

/**
 * Which gate a hook asks for. The name arrives in three places - the agent's
 * field, a git hook's own name, and the payload an agent sends - and the shim
 * passes the agent first, so a git hook's name is the second word. All three
 * are read here so no caller has to know which one carries it.
 */
function hookKind(key: string | undefined, event: string | undefined, stdin: string): 'stop' | 'commit' | 'edit' | 'context' | 'pre-tool' {
  const names = [key, event, payloadField(stdin, 'hook_event_name')]
    .filter((name): name is string => typeof name === 'string')
    .map((name) => name.toLowerCase());
  if (names.includes('sessionstart')) return 'context';
  if (names.some((name) => name === 'pretooluse' || name === 'pre-tool' || name === 'pretool')) return 'pre-tool';
  if (names.includes('pre-commit')) return 'commit';
  if (names.includes('pre-push')) return 'stop';
  // Stop, SessionEnd and SubagentStop all mean the agent believes it is finished.
  if (names.some((name) => name.includes('stop') || name.includes('end'))) return 'stop';
  return 'edit';
}

function scanGate(root: string, paths: PippyPaths, spec: FactorySpec, request: ScanRequest): HookOutcome {
  const locked = verifySpecLock(spec, parseSpecLock(readJson(paths.lock)));
  if (!locked.ok) return { code: 2, lines: [`${locked.reason}; review it, then run pippy spec lock`], notice: undefined };

  const collected = collectFindings(root, request);
  if ('error' in collected) return { code: 0, lines: [], notice: collected.error };
  const reasons = refusalReasons(collected.facts.evidence);
  if (reasons.length > 0) return { code: 2, lines: [`evidence refused · ${reasons.join(' · ')}`], notice: undefined };
  return fromFindings(collected.facts.findings, collected.facts.stops, root);
}

function stopGate(root: string, paths: PippyPaths, strict: boolean): HookOutcome {
  const proof = prove(root, { seed: DEFAULT_SEED, runs: DEFAULT_RUNS, steps: DEFAULT_STEPS, json: false, strict });
  const collected = collectFindings(root, { diff: false, staged: false, base: undefined, strict });
  const findings = 'error' in collected ? [] : collected.facts.findings;
  const stops = 'error' in collected ? [] : collected.facts.stops;
  const reasons = 'error' in collected ? [] : refusalReasons(collected.facts.evidence);

  if (proof.code === 0 && reasons.length === 0 && countFindings(findings, stops).blocking === 0) {
    // Advisory findings are still shown; they simply do not fail the hook.
    return { code: 0, lines: agentDiagnostics(findings).map((line) => oneLine(line, root)), notice: undefined };
  }

  const repairs = [...reasons, ...proof.errors, ...agentDiagnostics(findings)];
  return { code: 2, lines: repairs.slice(0, 4).map((line) => oneLine(line, root)), notice: undefined };
}

function fromFindings(findings: readonly Finding[], stops: readonly string[], root: string): HookOutcome {
  const counts = countFindings(findings, stops);
  if (counts.blocking === 0 && counts.warnings === 0) return { code: 0, lines: [], notice: undefined };
  return {
    code: counts.blocking > 0 ? 2 : 0,
    lines: agentDiagnostics(findings).map((line) => oneLine(line, root)),
    notice: undefined,
  };
}

/** A finding already names a project-relative path; an absolute one is shortened to match. */
function oneLine(line: string, root: string): string {
  if (!line.startsWith(resolve(root))) return line;
  return relative(root, line);
}

function payloadRecord(stdin: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(stdin) as unknown;
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function payloadField(stdin: string, field: string): string | undefined {
  const found = payloadRecord(stdin)?.[field];
  return typeof found === 'string' ? found : undefined;
}

/** The folder a hook gates: the payload's cwd when it names a real folder, otherwise this process. */
export function hookRoot(stdin: string): string {
  const cwd = payloadField(stdin, 'cwd');
  return cwd !== undefined && isDirectory(cwd) ? findProjectRoot(cwd) : findProjectRoot(process.cwd());
}

/** A stale cwd in a payload is not worth failing a hook over, so it only means "this process". */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Reads what the agent sent, bounded so a huge payload cannot hang the edit. */
export function readHookInput(): string {
  if (process.stdin.isTTY) return '';
  try {
    return readFileSync(0, { encoding: 'utf8' }).slice(0, 256 * 1024);
  } catch {
    return '';
  }
}
