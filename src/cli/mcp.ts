import { createInterface } from 'node:readline';
import {
  MCP_SERVER_NAME,
  PIPPY_VERSION,
  agentDiagnostics,
  countFindings,
  handleMcpMessage,
  invalidRequest,
  MCP_ERRORS,
  MCP_MAX_RUNS,
  MCP_MAX_STEPS,
  parseMcpLine,
  parseSpec,
  refusalReasons,
  shortDigest,
  verifySpecLock,
  parseSpecLock,
  hashSpec,
  ruleFix,
  ruleVoice,
  type FactoryAction,
  type McpHandlers,
  type McpToolOutcome,
  type RepoContext,
} from '../core/index.js';
import { pippyPaths, readJson } from '../shell/index.js';
import { advance, stateLines } from './advance.js';
import { glance } from './glance.js';
import { loadProject, readFactoryState } from './project.js';
import { DEFAULT_RUNS, DEFAULT_SEED, DEFAULT_STEPS, prove } from './prove.js';
import { collectFindings } from './scan.js';

/**
 * `pippy mcp`: the same factory an agent's terminal sees, spoken over stdio.
 * Nothing is written to stdout except protocol lines, because a stray print
 * would corrupt the stream and cost the agent its tools.
 */
export async function serveMcp(root: string): Promise<number> {
  const handlers = handlersFor(root);
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  // A client that hangs up closes the pipe under a reply already in flight; that is
  // the end of the session, and an unhandled write error would print a stack the
  // agent would read as the factory being broken.
  process.stdout.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE') throw error;
    process.exit(0);
  });

  // One request at a time, so a slow proof cannot interleave its reply with another call.
  let queue: Promise<void> = Promise.resolve();
  lines.on('line', (line) => {
    queue = queue.then(() => answer(line, handlers));
  });

  await new Promise<void>((resolve) => lines.once('close', resolve));
  await queue;
  return 0;
}

async function answer(line: string, handlers: McpHandlers): Promise<void> {
  const parsed = parseMcpLine(line);
  if (parsed.kind === 'empty') return;
  if (parsed.kind === 'invalid') {
    emit(invalidRequest(parsed.reason));
    return;
  }
  try {
    const reply = await handleMcpMessage(parsed.message, handlers);
    if (reply !== undefined) emit(reply);
  } catch (error) {
    // A tool that throws is still a request that needs an answer, or the client waits forever.
    emit({ jsonrpc: '2.0', id: null, error: { code: MCP_ERRORS.internal, message: 'the tool failed to answer' } });
    process.stderr.write(`pippy: ${error instanceof Error ? error.message : String(error)}\n`);
  }
}

function emit(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function handlersFor(root: string): McpHandlers {
  return {
    serverInfo: { name: MCP_SERVER_NAME, version: PIPPY_VERSION },
    callTool: (name, args): McpToolOutcome => {
      switch (name) {
        case 'factory_status':
          return statusTool(root);
        case 'factory_context':
          return contextTool(root);
        case 'scan_diff':
          return scanTool(root, args);
        case 'check_invariants':
          return proveTool(root, args);
        case 'factory_advance':
          return advanceTool(root, args);
        case 'pippy_check':
          return checkTool(root, args);
        default:
          return { text: `unknown tool: ${name}`, failed: true };
      }
    },
    readResource: (uri): McpToolOutcome => (uri === 'pippy://context' ? contextTool(root) : statusTool(root)),
  };
}

/** The four chunks of the card, so the agent reads exactly what a person reads. */
function statusTool(root: string): McpToolOutcome {
  const card = glance(root, { diff: false, staged: false, base: undefined });
  if (card.errors.length > 0) return { text: card.errors.join('\n'), failed: card.code === 1 };
  // glance's payload is the JSON `pippy glance --json` prints, so the schema
  // describes the same object rather than a second, drift-prone view of it.
  return { text: card.lines.join('\n'), structured: card.payload as Readonly<Record<string, unknown>> };
}

function contextTool(root: string): McpToolOutcome {
  const project = loadProject(root);
  const paths = pippyPaths(root);
  const spec = parseSpec(readJson(paths.spec));
  const locked = spec === undefined ? undefined : verifySpecLock(spec, parseSpecLock(readJson(paths.lock)));
  const state = readFactoryState(paths);

  const structured: Record<string, unknown> = {
    project: project.context.projectName,
    languages: project.context.languages.map(({ language, files, lines }) => ({ language, files, lines })),
    commands: project.context.commands.map((command) => command.id),
    layers: { kind: project.layers.kind, count: project.layers.layers.length, rule: project.layers.dependencyRule },
    spec: {
      digest: spec === undefined ? '' : shortDigest(hashSpec(spec)),
      verified: locked?.ok === true,
      invariants: spec?.invariants.length ?? 0,
      transitions: spec?.transitions.length ?? 0,
    },
    step: 'state' in state ? state.state.step : '',
  };
  const lines = [
    `pippy context · ${project.context.projectName} · ${describeLanguages(project.context)}`,
    `Commands ${project.context.commands.map((command) => command.id).join(', ') || 'none detected'}`,
    `Layers ${project.layers.kind} · ${project.layers.layers.length} layers · ${project.layers.dependencyRule}`,
  ];
  if (spec === undefined) {
    lines.push('Spec no readable .pippy/spec.json · run pippy init');
    return { text: lines.join('\n'), structured };
  }
  const digest = shortDigest(hashSpec(spec));
  const status = locked?.ok === true ? `spec ${digest}` : 'spec tampered';
  const step = 'state' in state ? `step ${state.state.step} (${state.state.statuses[state.state.step]})` : 'state unreadable';
  lines.push(`${status} · ${spec.invariants.length} invariants · ${spec.transitions.length} transitions · ${step}`);
  return { text: lines.join('\n'), structured };
}

/** A change-scoped scan: clean says so in one line, a bad change gets at most four repairs. */
function scanTool(root: string, args: Readonly<Record<string, unknown>>): McpToolOutcome {
  const collected = collectFindings(root, {
    diff: true,
    staged: args['staged'] === true,
    base: typeof args['base'] === 'string' && args['base'].length > 0 ? args['base'] : undefined,
    strict: args['strict'] === true,
  });
  if ('error' in collected) return { text: collected.error, failed: true };
  const { findings, verdict, evidence } = collected.facts;
  const counts = countFindings(findings, collected.facts.stops);
  const reasons = refusalReasons(evidence);
  const structured: Record<string, unknown> = {
    verdict,
    files: collected.facts.files,
    blocking: counts.blocking,
    warnings: counts.warnings,
    findings: findings.map((finding) => ({ ...finding, fix: ruleFix(finding.rule), ...ruleVoice(finding.rule) })),
    evidence,
    reasons,
    stops: collected.facts.stops,
  };
  if (verdict === 'refuse') return { text: `refuse · ${reasons.join(' · ')}`, structured, failed: true };
  if (findings.length === 0) return { text: 'clean · no finding in this change', structured };
  return { text: agentDiagnostics(findings).join('\n'), structured };
}

/** The whole gate in one round trip: the card, its one next command, and why it is not done yet. */
function checkTool(root: string, args: Readonly<Record<string, unknown>> = {}): McpToolOutcome {
  const strict = args['strict'] === true;
  const card = glance(root, { diff: true, staged: false, base: undefined, strict });
  if (card.errors.length > 0) return { text: card.errors.join('\n'), failed: card.code === 1 };
  const collected = collectFindings(root, { diff: true, staged: false, base: undefined, strict });
  if ('error' in collected) return { text: collected.error, failed: true };

  const proof = prove(root, { seed: DEFAULT_SEED, runs: DEFAULT_RUNS, steps: DEFAULT_STEPS, json: false, strict });
  if (proof.lines.length === 0 && proof.errors.length > 0) {
    return { text: proof.errors.join('\n'), failed: proof.code === 1 };
  }

  const counts = countFindings(collected.facts.findings, collected.facts.stops);
  const findings = collected.facts.findings;
  const reasons = refusalReasons(collected.facts.evidence);
  const scan = reasons.length > 0
    ? `scan refuse · ${reasons.join(' · ')}`
    : findings.length === 0 ? 'scan clean' : `scan ${counts.blocking} stopping · ${counts.warnings} advisory`;
  const verdict = proof.code === 0 && reasons.length === 0 ? 'pass' : 'blocked';
  const check = `Check ${scan} · prove ${verdict}`;
  const payload = card.payload as { readonly verdict: string; readonly chunks: readonly { readonly id: string; readonly text: string }[] };
  return {
    text: `${card.lines.join('\n')}\n${check}`,
    structured: {
      verdict: payload.verdict,
      card: payload.chunks,
      next: payload.chunks.find((chunk) => chunk.id === 'next')?.text ?? '',
      scan,
      proof: `prove ${verdict}`,
      check,
    },
  };
}

function proveTool(root: string, args: Readonly<Record<string, unknown>>): McpToolOutcome {
  const seed = typeof args['seed'] === 'string' && args['seed'].length > 0 ? args['seed'] : DEFAULT_SEED;
  const runs = Math.min(positiveInt(args['runs']) ?? DEFAULT_RUNS, MCP_MAX_RUNS);
  const steps = Math.min(positiveInt(args['steps']) ?? DEFAULT_STEPS, MCP_MAX_STEPS);
  const outcome = prove(root, { seed, runs, steps, json: false });
  if (outcome.lines.length > 0) return { text: outcome.lines.join('\n') };
  return { text: outcome.errors.join('\n'), failed: outcome.code === 1 };
}

/** The move itself, through the same gate the terminal uses. */
function advanceTool(root: string, args: Readonly<Record<string, unknown>>): McpToolOutcome {
  const action = args['action'];
  if (!isFactoryAction(action)) return { text: 'factory_advance needs an action: pass, fail, retry or restart', failed: true };
  const outcome = advance(root, pippyPaths(root), action, { strict: args['strict'] === true });
  if (outcome.errors.length > 0) return { text: outcome.errors.join('\n'), failed: outcome.code === 1 };
  return { text: stateLines(outcome.state as NonNullable<typeof outcome.state>).join('\n') };
}

function isFactoryAction(value: unknown): value is FactoryAction {
  return value === 'pass' || value === 'fail' || value === 'retry' || value === 'restart';
}

function positiveInt(value: unknown): number | undefined {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  return Number.isInteger(number) && number > 0 ? number : undefined;
}

function describeLanguages(context: RepoContext): string {
  if (context.languages.length === 0) return 'no source files yet';
  return context.languages.map((entry) => `${entry.language} ${entry.files}`).join(', ');
}
