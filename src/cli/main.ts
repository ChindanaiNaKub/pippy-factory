#!/usr/bin/env node
import {
  FACTORY_STEPS,
  agentDiagnostics,
  buildSpec,
  checkInvariants,
  countFindings,
  createSpecLock,
  formatTrace,
  hashSpec,
  intentPrompt,
  isComplete,
  moveOf,
  parseIntent,
  parseSpec,
  parseSpecLock,
  shortDigest,
  stepDefinition,
  transition,
  validateSpec,
  verifyIntent,
  verifySpecLock,
  type FactoryAction,
  type FactorySpec,
  type FactoryState,
  type Finding,
  type FindingCounts,
  type LayerModel,
  type RepoContext,
  type SpecLock,
} from '../core/index.js';

import {
  appendLine,
  findProjectRoot,
  hasManifest,
  pippyPaths,
  readJson,
  writeJson,
  writeLines,
  writeState,
  type PippyPaths,
} from '../shell/index.js';
import { glance } from './glance.js';
import { intent } from './intent.js';
import { loadProject, readFactoryState, readVerifiedSpec } from './project.js';
import { collectFindings, type ScanRequest } from './scan.js';
import { watch } from './watch.js';
import { DEFAULT_RUNS, DEFAULT_SEED, DEFAULT_STEPS, checkRecordedTrace, prove, type ProveOptions } from './prove.js';

const WATCH_INTERVAL_MS = 500;

const USAGE = `pippy - local-first software factory for coding agents

usage: pippy <command> [options]

commands:
  init [--force]        scan the project, infer context and layers, write and lock .pippy/spec.json
  context [--json]      show what pippy knows about this project
  layers [--json]       show the detected layer model
  glance [--diff]       the 4-chunk 2-second card: state, intent, top-3 hotspots, next move
  watch [--diff]        a live one-line strip; --diff follows the change, --once prints once
  intent [--yes|--no]   read the plain-English intent check, or record its answer
  spec show [--json]    print the locked spec
  spec verify           check the spec against its lock (exit 2 when tampered)
  spec lock             re-lock the spec after a reviewed change
  step [status]         show the 5-step factory state
  step pass             pass the current step and open the next
  step fail             block the current step
  step retry            unblock the current step
  step restart          reset to the first step
  scan [--diff]         run every sensor: boundaries, core purity, escapes, cognitive load, slop
  scan --agent          one terse repair line per finding, for a coding agent
  scan --staged         scan only what is staged for commit
  scan --base <ref>     scan only what this branch adds over a ref
  prove [options]       simulate seeded runs and check every recorded move against the locked spec
  --seed <seed>           the seed to run (default ${DEFAULT_SEED}); a failing seed replays exactly
  --runs <n>              how many seeds to try (default ${DEFAULT_RUNS})
  --steps <n>             how many actions in one run (default ${DEFAULT_STEPS})
  version               print the version
  help                  print this text

exit codes: 0 ready, 1 error, 2 blocked or spec tampered`;

const HELP_WORDS = new Set<string | undefined>([undefined, 'help', '--help', '-h']);

interface CliOptions {
  readonly force: boolean;
  readonly json: boolean;
  readonly diff: boolean;
  readonly staged: boolean;
  readonly base: string | undefined;
  readonly agent: boolean;
  readonly yes: boolean;
  readonly no: boolean;
  readonly once: boolean;
  /** A flag's value; null when the flag was given without one, undefined when absent. */
  readonly seed: string | null | undefined;
  readonly runs: string | null | undefined;
  readonly steps: string | null | undefined;
  readonly interval: string | null | undefined;
}

export async function main(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  const options = parseOptions(rest);

  if (HELP_WORDS.has(command)) {
    write(USAGE);
    return 0;
  }
  if (command === 'version' || command === '--version' || command === '-v') {
    write('pippy 0.4.0');
    return 0;
  }

  const root = findProjectRoot(process.cwd());
  const paths = pippyPaths(root);

  switch (command) {
    case 'init':
      return initCommand(root, options);
    case 'context': {
      const project = loadProject(root);
      if (options.json) writeJsonLine(project.context);
      else writeContext(project.context);
      return 0;
    }
    case 'layers': {
      const project = loadProject(root);
      if (options.json) writeJsonLine(project.layers);
      else writeLayers(project.layers);
      return 0;
    }
    case 'spec': {
      const subcommand = rest.find((argument) => !argument.startsWith('-')) ?? 'show';
      return specCommand(paths.spec, paths.lock, subcommand, options);
    }
    case 'step': {
      const subcommand = rest.find((argument) => !argument.startsWith('-')) ?? 'status';
      return stepCommand(root, paths, subcommand);
    }
    case 'glance':
      return emit(glance(root, scanRequestOf(options)), options.json);
    case 'watch':
      return watchCommand(root, options);
    case 'intent':
      return emit(intent(root, { yes: options.yes, no: options.no, json: options.json }), options.json);
    case 'scan':
      return scanCommand(root, options);
    case 'prove':
      return proveCommand(root, options);
    default:
      writeError(`unknown command: ${command}`);
      write(USAGE);
      return 1;
  }
}

function parseOptions(args: readonly string[]): CliOptions {
  return {
    force: args.includes('--force'),
    json: args.includes('--json'),
    diff: args.includes('--diff'),
    staged: args.includes('--staged'),
    base: valueOf(args, '--base') ?? undefined,
    agent: args.includes('--agent'),
    yes: args.includes('--yes'),
    no: args.includes('--no'),
    once: args.includes('--once'),
    seed: valueOf(args, '--seed'),
    runs: valueOf(args, '--runs'),
    steps: valueOf(args, '--steps'),
    interval: valueOf(args, '--interval'),
  };
}

function scanRequestOf(options: CliOptions): ScanRequest {
  return { diff: options.diff, staged: options.staged, base: options.base };
}

function valueOf(args: readonly string[], flag: string): string | null | undefined {
  const index = args.indexOf(flag);
  if (index === -1) return undefined;
  const value = args[index + 1];
  return value !== undefined && !value.startsWith('--') ? value : null;
}

/** A whole number above zero, or undefined when what was typed is not one; an empty value counts as none. */
function wholeNumber(raw: string | undefined, fallback: number): number | undefined {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * A gate reads its own numbers: a seed, run count or step count that cannot mean
 * what it says stops the command, because a silently different proof is worse
 * than no proof.
 */
function proveRequest(options: CliOptions): ProveOptions | { readonly error: string } {
  if (options.seed === null) return { error: '--seed needs a value' };
  if (options.runs === null) return { error: '--runs needs a number' };
  if (options.steps === null) return { error: '--steps needs a number' };

  const runs = wholeNumber(options.runs, DEFAULT_RUNS);
  if (runs === undefined) return { error: `--runs must be a whole number above zero, not '${options.runs ?? ''}'` };
  const steps = wholeNumber(options.steps, DEFAULT_STEPS);
  if (steps === undefined) return { error: `--steps must be a whole number above zero, not '${options.steps ?? ''}'` };

  return { seed: options.seed ?? DEFAULT_SEED, runs, steps, json: options.json };
}

function proveCommand(root: string, options: CliOptions): number {
  const request = proveRequest(options);
  if ('error' in request) {
    writeError(request.error);
    return 1;
  }
  const outcome = prove(root, request);
  if (outcome.lines.length > 0) for (const line of outcome.lines) write(line);
  if (outcome.lines.length === 0 && outcome.code !== 0) for (const error of outcome.errors) writeError(error);
  if (options.json) writeJsonLine(outcome.payload);
  return outcome.code;
}

function initCommand(root: string, options: CliOptions): number {
  const paths = pippyPaths(root);
  const project = loadProject(root);

  if (!hasManifest(root) && project.scan.files.length === 0) {
    writeError('nothing to brief: no manifest and no source files in this project');
    return 1;
  }

  const existing = readJson(paths.spec);
  if (existing !== undefined && !options.force) {
    const spec = parseSpec(existing);
    if (spec === undefined) {
      writeError('existing .pippy/spec.json is malformed; re-run with --force to rewrite it');
      return 1;
    }
    const verification = verifySpecLock(spec, parseSpecLock(readJson(paths.lock)));
    if (verification.ok) {
      writeError('project is already briefed (.pippy/spec.json is locked); use --force to rebuild it');
      return 1;
    }
    writeError(`${verification.reason}; review it, then run pippy spec lock or pippy init --force`);
    return 2;
  }

  const spec = buildSpec(project.context.projectName, project.context, project.layers);
  const lock = createSpecLock(spec);
  writeJson(paths.spec, spec);
  writeJson(paths.lock, lock);
  writeJson(paths.context, project.context);

  const step = stepDefinition('brief');
  write('pippy init');
  write(`  Project ${spec.project} · ${describeLanguages(project.context)}`);
  write(`  Layers ${project.layers.kind} (${project.layers.layers.length}) · ${describeCommands(project.context)}`);
  write(`  Spec locked sha256 ${shortDigest(lock.digest)} · next: ${step.purpose}`);
  return 0;
}

function specCommand(specPath: string, lockPath: string, subcommand: string, options: CliOptions): number {
  const spec = parseSpec(readJson(specPath));
  if (spec === undefined) {
    writeError('no readable .pippy/spec.json; run pippy init');
    return 1;
  }

  if (subcommand === 'show') {
    if (options.json) writeJsonLine(spec);
    else writeSpec(spec);
    return 0;
  }

  if (subcommand === 'verify') {
    const lock = parseSpecLock(readJson(lockPath));
    const verification = verifySpecLock(spec, lock);
    if (!verification.ok) {
      writeError(verification.reason);
      return 2;
    }
    write(`spec verified: sha256 ${shortDigest(hashSpec(spec))} matches its lock`);
    return 0;
  }

  if (subcommand === 'lock') {
    const problems = validateSpec(spec);
    if (problems.length > 0) {
      writeError('spec cannot be locked because it weakens the factory:');
      for (const problem of problems) write(`  - ${problem}`);
      return 2;
    }
    const lock: SpecLock = createSpecLock(spec);
    writeJson(lockPath, lock);
    write(`spec locked: sha256 ${shortDigest(lock.digest)}`);
    return 0;
  }

  writeError(`unknown spec command: ${subcommand}`);
  return 1;
}

function stepCommand(root: string, paths: PippyPaths, subcommand: string): number {
  const read = readVerifiedSpec(paths);
  if ('error' in read) {
    writeError(read.error);
    return read.code;
  }
  const saved = readFactoryState(paths);
  if ('error' in saved) {
    writeError(saved.error);
    return 1;
  }
  const spec = read.spec;
  const state = saved.state;

  if (subcommand === 'status') {
    writeStateOutput(state);
    return 0;
  }

  const actions: readonly FactoryAction[] = ['pass', 'fail', 'retry', 'restart'];
  if (!actions.includes(subcommand as FactoryAction)) {
    writeError(`unknown step command: ${subcommand}`);
    return 1;
  }

  const action = subcommand as FactoryAction;
  // The saved state has to be where the recorded moves end, or a hand-edited file could skip a gate.
  // A restart is the way out of a broken trace, so it is never the action that check blocks.
  if (action !== 'restart') {
    const recorded = checkRecordedTrace(root, spec);
    if (recorded.length > 0) {
      writeError('the recorded trace does not reach the saved state, so the step stays put:');
      for (const violation of recorded.slice(0, 2)) writeError(`  ${violation.rule} · ${violation.reason}`);
      writeError('run pippy step restart to begin again, or pippy prove to see the whole proof');
      return 2;
    }
  }

  if (action === 'pass' && (state.step === 'prove' || state.step === 'ship')) {
    const outcome = prove(root, { seed: DEFAULT_SEED, runs: DEFAULT_RUNS, steps: DEFAULT_STEPS, json: false });
    if (outcome.code !== 0) {
      writeError(`prove did not pass, so the step stays at ${stepDefinition(state.step).title}:`);
      for (const error of outcome.errors.slice(0, 2)) writeError(`  ${error}`);
      return 2;
    }
  }

  // Ship is the one gate a machine cannot close on its own: a person says the change matches the intent.
  if (action === 'pass' && state.step === 'ship') {
    const prompt = intentPrompt(spec.layers.kind);
    const verification = verifyIntent(parseIntent(readJson(paths.intent)), read.digest, prompt);
    if (!verification.confirmed) {
      writeError(`ship needs the intent check: ${prompt.question}`);
      writeError(`${verification.reason}; run pippy intent --yes once the change matches it`);
      return 2;
    }
  }

  const result = transition(state, action);
  if (!result.ok) {
    writeError(result.reason);
    return 1;
  }
  writeState(paths.state, result.state);
  const line = formatTrace([moveOf(state, action, result.state)]);
  // A restart begins a new history, so a trace left behind by the old one does not carry over.
  if (action === 'restart') writeLines(paths.trace, [line]);
  else appendLine(paths.trace, line);
  writeStateOutput(result.state);
  return 0;
}

/**
 * The sensors, in one place, on the whole project or on the lines a change
 * touched. Exit code 2 is what a hook or a person reads: blocked means fix it now.
 * `--agent` trades the summary for at most four terse repair lines.
 */
function scanCommand(root: string, options: CliOptions): number {
  const collected = collectFindings(root, scanRequestOf(options));
  if ('error' in collected) {
    writeError(collected.error);
    return 1;
  }

  const { findings, files, layers } = collected.facts;
  const counts = countFindings(findings);
  if (options.json) {
    writeJsonLine({ verdict: counts.verdict, files, blocking: counts.blocking, warnings: counts.warnings, findings });
  } else if (options.agent) {
    for (const line of agentDiagnostics(findings)) write(line);
  } else {
    writeScan(counts, findings, files, layers.kind);
  }
  return counts.blocking > 0 ? 2 : 0;
}

/** The glance card and the intent check share one way of printing, so both stay four lines or fewer. */
function emit(outcome: { code: number; lines: readonly string[]; errors: readonly string[]; payload: unknown }, json: boolean): number {
  if (json) writeJsonLine(outcome.payload);
  else for (const line of outcome.lines) write(line);
  for (const error of outcome.errors) writeError(error);
  return outcome.code;
}

/** The live strip reads the whole project, like the card; `--diff` follows one edit instead. */
function watchCommand(root: string, options: CliOptions): Promise<number> {
  if (options.interval === null) {
    writeError('--interval needs a number of milliseconds');
    return Promise.resolve(1);
  }
  const intervalMs = wholeNumber(options.interval, WATCH_INTERVAL_MS);
  if (intervalMs === undefined) {
    writeError(`--interval must be a whole number above zero, not '${options.interval ?? ''}'`);
    return Promise.resolve(1);
  }
  return watch(root, { request: scanRequestOf(options), once: options.once, intervalMs });
}

/** Four lines at most: the verdict, then the findings a person must see, then where the rest are. */
function writeScan(counts: FindingCounts, findings: readonly Finding[], files: number, kind: string): void {
  const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;
  write(`pippy scan · ${counts.verdict} · ${plural(counts.blocking, 'blocking finding')} · ${plural(counts.warnings, 'warning')} · ${files} files · ${kind}`);
  const shown = findings.slice(0, findings.length > 3 ? 2 : 3);
  for (const entry of shown) {
    write(`  ${entry.severity === 'block' ? '✕' : '!'} ${entry.path}:${entry.line} ${entry.rule} · ${entry.message}`);
  }
  if (findings.length > shown.length) write(`  … ${findings.length - shown.length} more · pippy scan --json`);
}

function writeStateOutput(state: FactoryState): void {
  const complete = isComplete(state);
  const current = stepDefinition(state.step);
  const bar = FACTORY_STEPS.map((step) => {
    const status = state.statuses[step];
    if (status === 'passed') return '●';
    if (status === 'active') return '◉';
    if (status === 'blocked') return '✕';
    return '○';
  }).join('─');

  write(`pippy step · ${bar} · revision ${state.revision}`);
  if (complete) {
    write(`  ${current.title}: all five steps passed · ready to ship`);
    return;
  }
  write(`  ${current.title} (${state.statuses[state.step]}) · ${current.purpose}`);
  const violations = checkInvariants(state);
  if (violations.length > 0) write(`  invariant violations: ${violations.join(', ')}`);
}

function writeSpec(spec: FactorySpec): void {
  write(`pippy spec · ${spec.project}`);
  write(`  steps ${spec.steps.map((step) => step.id).join(' → ')}`);
  write(`  invariants ${spec.invariants.map((invariant) => invariant.id).join(', ')}`);
  write(`  transitions ${spec.transitions.map((rule) => `${rule.from}:${rule.action}→${rule.to}`).join(', ')}`);
  write(`  layers ${spec.layers.kind} · ${describeLanguages(spec.context)}`);
}

function writeContext(context: RepoContext): void {
  write(`pippy context · ${context.projectName}`);
  write(`  Languages ${describeLanguages(context)}`);
  write(`  Manifests ${context.manifests.join(', ') || 'none'}`);
  write(`  Commands ${describeCommands(context)}`);
  if (context.frameworks.length > 0) write(`  Frameworks ${context.frameworks.join(', ')}`);
  if (context.entrypoints.length > 0) write(`  Entrypoints ${context.entrypoints.join(', ')}`);
}

function writeLayers(layers: LayerModel): void {
  write(`pippy layers · ${layers.kind} (${layers.layers.length} layers)`);
  for (const layer of layers.layers) {
    write(`  ${layer.rank} ${layer.name} · ${layer.files.length} ${layer.files.length === 1 ? 'file' : 'files'}`);
  }
  write(`  signals: ${layers.signals.join('; ')}`);
  write(`  rule: ${layers.dependencyRule}`);
}

function describeLanguages(context: RepoContext): string {
  if (context.languages.length === 0) return 'no source files yet';
  return context.languages.map((entry) => `${entry.language} ${entry.files}`).join(', ');
}

function describeCommands(context: RepoContext): string {
  if (context.commands.length === 0) return 'no commands detected';
  return context.commands.map((command) => command.id).join(', ');
}

function write(text: string): void {
  process.stdout.write(`${text}\n`);
}

function writeJsonLine(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function writeError(text: string): void {
  process.stderr.write(`pippy: ${text}\n`);
}

const invokedDirectly = process.argv[1]?.endsWith('main.js') ?? false;
if (invokedDirectly) {
  process.exitCode = await main(process.argv.slice(2));
}
