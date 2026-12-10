#!/usr/bin/env node
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  FACTORY_ACTIONS,
  RULES,
  agentDiagnostics,
  buildSpec,
  countFindings,
  createSpecLock,
  formatRuleExplanation,
  ruleExplanation,
  hashSpec,
  parseSpec,
  parseSpecLock,
  refusalReasons,
  ruleVoice,
  shortDigest,
  stepDefinition,
  validateSpec,
  verifySpecLock,
  type FactoryAction,
  type FactorySpec,
  type Finding,
  type FindingCounts,
  type LayerModel,
  type RepoContext,
  type SpecLock,
} from '../core/index.js';
import { PIPPY_VERSION } from '../core/version.js';

import { findProjectRoot, hasManifest, pippyPaths, readJson, STUDIO_DEFAULT_PORT, writeJson, type PippyPaths } from '../shell/index.js';
import { advance, stateLines } from './advance.js';
import { AGENT_IDS, describeAdapters, installAdapters, uninstallAdapters, type AgentId } from './adapters.js';
import { describeDoctor, diagnose } from './doctor.js';
import { glance } from './glance.js';
import { hookRoot, readHookInput, runHook } from './hook.js';
import { intent } from './intent.js';
import { serveMcp } from './mcp.js';
import { loadProject, pipScript, readFactoryState, readVerifiedSpec } from './project.js';
import { collectFindings, type ScanRequest } from './scan.js';
import { studioCommand, studioPort } from './studio.js';
import { review } from './review.js';
import { watch } from './watch.js';
import { DEFAULT_RUNS, DEFAULT_SEED, DEFAULT_STEPS, prove, type ProveOptions } from './prove.js';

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
  review                list findings still waiting on a person's decision (.pippy/review.jsonl)
  review --accept <n> --reason "<why>"
                        accept open decision <n> as a declared exception; later scans quiet it
  review --fixed|--ask <n> [--reason "<why>"]
                        record a fix or leave the question open for a person
  review [--fingerprint <fp>|--rule <id> --path <p> [--line <n>]]
                        name the finding instead of its open-list number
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
  explain <rule-id>     why one rule matters: bad example, cost later, good example, the question to ask
  explain <rule-id> --json
                        the same explanation as JSON, from the one rule table
  --strict              findings advise instead of stopping, unless named in .pippy/review.json (default: only integrity/secret stops, plus boundary/import when a profile is declared in .pippy/layers.json); --strict restores the old block-everything answer
  adapters [--all|--agent <id>] [--dry-run|--remove]
                        wire the agents installed here, or --all for every one
  doctor [--json]       one line per agent: what is wired and the command that fixes it
  mcp                   speak the Model Context Protocol on stdio, for any coding agent
  hook [agent] [event]  the lifecycle gate an agent hook calls: exit 2 only when a stopping rule, refused evidence, a tampered lock or a failed proof blocks
  prove [options]       simulate seeded runs and check every recorded move against the locked spec
  --seed <seed>           the seed to run (default ${DEFAULT_SEED}); a failing seed replays exactly
  --runs <n>              how many seeds to try (default ${DEFAULT_RUNS})
  --steps <n>             how many actions in one run (default ${DEFAULT_STEPS})
  --mutants               break core lines in a copy and require tests to fail (default)
  --no-mutants            skip the mutant check
  studio [--port <n>]   serve the read-only local page at 127.0.0.1:${STUDIO_DEFAULT_PORT}
  --open                  try to open that address in a browser
  --json                  print the address as JSON
  version               print the version
  help                  print this text

exit codes: 0 ready (advice included), 1 error, 2 stopped by a named rule, refused evidence, or spec tampered`;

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
  readonly noAdapters: boolean;
  readonly all: boolean;
  readonly dryRun: boolean;
  readonly remove: boolean;
  readonly agentId: string | null | undefined;
  /** A flag's value; null when the flag was given without one, undefined when absent. */
  readonly seed: string | null | undefined;
  readonly runs: string | null | undefined;
  readonly steps: string | null | undefined;
  readonly interval: string | null | undefined;
  readonly port: string | null | undefined;
  readonly open: boolean;
  readonly mutants: boolean;
  readonly noMutants: boolean;
  readonly strict: boolean;
  readonly accept: boolean;
  readonly fixed: boolean;
  readonly ask: boolean;
  readonly reason: string | null | undefined;
  readonly rule: string | null | undefined;
  readonly path: string | null | undefined;
  readonly line: string | null | undefined;
  readonly fingerprint: string | null | undefined;
}

export async function main(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  const options = parseOptions(rest);

  if (HELP_WORDS.has(command)) {
    write(USAGE);
    return 0;
  }
  if (command === 'version' || command === '--version' || command === '-v') {
    write(`pippy ${PIPPY_VERSION}`);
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
      const subcommand = positionalsOf(rest)[0] ?? 'show';
      return specCommand(paths.spec, paths.lock, subcommand, options);
    }
    case 'step': {
      const subcommand = positionalsOf(rest)[0] ?? 'status';
      return stepCommand(root, paths, subcommand, options);
    }
    case 'glance':
      return emit(glance(root, scanRequestOf(options)), options.json);
    case 'watch':
      return watchCommand(root, options);
    case 'intent':
      return emit(intent(root, { yes: options.yes, no: options.no, json: options.json }), options.json);
    case 'review':
      return reviewCommand(root, rest, options);
    case 'explain':
      return explainCommand(rest, options);
    case 'scan':
      return scanCommand(root, options);
    case 'prove':
      return proveCommand(root, options);
    case 'studio': {
      const port = studioPort(options.port);
      if (port === undefined) {
        writeError(`--port must be a whole number from 0 to 65535, not '${options.port ?? ''}'`);
        return 1;
      }
      return studioCommand(root, { port, open: options.open, json: options.json });
    }
    case 'adapters':
      return adaptersCommand(root, options);
    case 'doctor':
      return doctorCommand(root, options);
    case 'mcp':
      return serveMcp(root);
    case 'hook':
      return hookCommand(rest);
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
    noAdapters: args.includes('--no-adapters'),
    all: args.includes('--all'),
    dryRun: args.includes('--dry-run'),
    remove: args.includes('--remove'),
    agentId: valueOf(args, '--agent'),
    seed: valueOf(args, '--seed'),
    runs: valueOf(args, '--runs'),
    steps: valueOf(args, '--steps'),
    interval: valueOf(args, '--interval'),
    port: valueOf(args, '--port'),
    open: args.includes('--open'),
    mutants: args.includes('--mutants'),
    noMutants: args.includes('--no-mutants'),
    strict: args.includes('--strict'),
    accept: args.includes('--accept'),
    fixed: args.includes('--fixed'),
    ask: args.includes('--ask'),
    reason: valueOf(args, '--reason'),
    rule: valueOf(args, '--rule'),
    path: valueOf(args, '--path'),
    line: valueOf(args, '--line'),
    fingerprint: valueOf(args, '--fingerprint'),
  };
}

function scanRequestOf(options: CliOptions): ScanRequest {
  return { diff: options.diff, staged: options.staged, base: options.base, strict: options.strict };
}

function valueOf(args: readonly string[], flag: string): string | null | undefined {
  const index = args.indexOf(flag);
  if (index === -1) return undefined;
  const value = args[index + 1];
  return value !== undefined && !value.startsWith('--') ? value : null;
}

/** Flags that take the next word as their value, so that word is never a positional. */
const VALUE_FLAGS: ReadonlySet<string> = new Set([
  '--base', '--agent', '--seed', '--runs', '--steps', '--interval', '--port',
  '--reason', '--rule', '--path', '--line', '--fingerprint',
]);

/**
 * The positional words only: a flag's value is never a subcommand, a rule id
 * or a list number, because `--line 3` names line 3 and must not be read as
 * open decision 3.
 */
function positionalsOf(args: readonly string[]): string[] {
  const words: string[] = [];
  let skipValue = false;
  for (const argument of args) {
    if (skipValue) {
      skipValue = false;
      continue;
    }
    if (VALUE_FLAGS.has(argument)) {
      skipValue = true;
      continue;
    }
    if (!argument.startsWith('-')) words.push(argument);
  }
  return words;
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

  return { seed: options.seed ?? DEFAULT_SEED, runs, steps, json: options.json, mutants: !options.noMutants, strict: options.strict };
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
  // A declared stopping policy is the project's own; a re-brief never resets it.
  if (!existsSync(paths.review)) writeJson(paths.review, { stops: ['integrity/secret'] });
  writeJson(paths.context, project.context);

  const step = stepDefinition('brief');
  write('pippy init');
  write(`  Project ${spec.project} · ${describeLanguages(project.context)}`);
  write(`  Layers ${project.layers.kind} (${project.layers.layers.length}) · ${describeCommands(project.context)}`);
  write(`  Spec locked sha256 ${shortDigest(lock.digest)} · next: ${step.purpose}`);

  // The adapters are how an agent hears about the factory at all, so init wires them
  // unless a person says no, and every file it cannot safely merge is left alone.
  if (!options.noAdapters) for (const line of describeAdapters(installAdapters(root, { script: pipScript() }))) write(line);
  return 0;
}

/** `pippy adapters` on its own: wire an already briefed project, refresh one agent or remove our wiring. */
function adaptersCommand(root: string, options: CliOptions): number {
  if (options.noAdapters) {
    writeError('--no-adapters is what skips wiring; run pippy adapters on its own to wire it');
    return 1;
  }
  if (options.all && options.agentId !== undefined) {
    writeError('use --all or --agent, not both');
    return 1;
  }
  if (options.agentId === null) {
    writeError('--agent needs an id');
    return 1;
  }
  const agent = options.agentId === undefined ? undefined : parseAgent(options.agentId);
  if (options.agentId !== undefined && agent === undefined) {
    writeError(`unknown agent: ${options.agentId} · ${AGENT_IDS.join(', ')}`);
    return 1;
  }
  if (options.remove) {
    const outcomes = uninstallAdapters(root, { agent, dryRun: options.dryRun });
    for (const line of describeAdapters(outcomes, options.dryRun, true)) write(line);
    return 0;
  }
  const outcomes = installAdapters(root, {
    script: pipScript(),
    all: options.all,
    agent,
    dryRun: options.dryRun,
  });
  for (const line of describeAdapters(outcomes, options.dryRun)) write(line);
  return 0;
}

function parseAgent(value: string): AgentId | undefined {
  return AGENT_IDS.find((id) => id === value);
}

/** The doctor reads what is wired and starts the launcher once to check the handshake. */
function doctorCommand(root: string, options: CliOptions): number {
  const report = diagnose(root);
  if (options.json) writeJsonLine(report);
  else for (const line of describeDoctor(report)) write(line);
  return report.ok ? 0 : 2;
}

/**
 * The hook entry every agent config calls. The agent is the first word and its
 * own event the second, so a git hook writes `hook git pre-commit`; the payload
 * can also name the event. Only repair lines reach stderr, because a hook that
 * prints anything else becomes noise in the agent's context.
 */
function hookCommand(args: readonly string[]): number {
  const words = positionalsOf(args);
  const key = words[0];
  const event = words[1];
  const stdin = readHookInput();
  const outcome = runHook(hookRoot(stdin), key, event, stdin, { strict: args.includes('--strict') });
  if (outcome.context !== undefined) {
    write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: outcome.context } }));
    return outcome.code;
  }
  if (outcome.advice !== undefined) {
    // Exit-0 advice travels as JSON context both PreToolUse harnesses read into
    // the agent's view; stderr at exit 0 is shown by neither, so it would advise nobody.
    write(JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: outcome.advice },
      systemMessage: outcome.advice,
    }));
    return outcome.code;
  }
  if (outcome.notice !== undefined) writeError(outcome.notice);
  for (const line of outcome.lines) process.stderr.write(`${line}\n`);
  return outcome.code;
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
    const problems = validateSpec(spec);
    if (problems.length > 0) {
      writeError(`the spec weakens the factory: ${problems.join('; ')}`);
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

function stepCommand(root: string, paths: PippyPaths, subcommand: string, options: CliOptions): number {
  const actions = FACTORY_ACTIONS as readonly string[];
  if (subcommand !== 'status' && !actions.includes(subcommand)) {
    writeError(`unknown step command: ${subcommand}`);
    return 1;
  }

  if (subcommand === 'status') {
    // Status still reads the lock: a tampered spec is what a person most needs to see here.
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
    for (const line of stateLines(saved.state)) write(line);
    return 0;
  }

  const outcome = advance(root, paths, subcommand as FactoryAction, { strict: options.strict });
  for (const line of outcome.lines) write(line);
  for (const error of outcome.errors) writeError(error);
  return outcome.code;
}

/**
 * The sensors, in one place, on the whole project or on the lines a change
 * touched. Exit code 2 is what a hook or a person reads: only findings the
 * stopping policy names (or refused evidence) stop the change; the rest is
 * advice printed beside a `needs a look` verdict and exit 0.
 * `--agent` trades the summary for at most four terse repair lines.
 */
function scanCommand(root: string, options: CliOptions): number {
  const collected = collectFindings(root, scanRequestOf(options));
  if ('error' in collected) {
    writeError(collected.error);
    return 1;
  }

  const { findings, files, layers, evidence, verdict, stops } = collected.facts;
  const counts = countFindings(findings, stops);
  const reasons = refusalReasons(evidence);
  if (options.json) {
    writeJsonLine({ verdict, files, blocking: counts.blocking, warnings: counts.warnings, stops, findings, evidence, reasons });
  } else if (options.agent) {
    if (verdict === 'refuse') for (const reason of reasons.slice(0, 4)) write(`  ${reason}`);
    for (const line of agentDiagnostics(findings)) write(line);
  } else {
    writeScan(counts, findings, files, layers.kind, verdict, reasons, stops);
  }
  return verdict === 'blocked' || verdict === 'refuse' ? 2 : 0;
}

/**
 * `pippy review`: list what waits on a person, or append one person's word.
 * The finding is its open-list number, or named by fingerprint, rule and path.
 */
function reviewCommand(root: string, args: readonly string[], options: CliOptions): number {
  const flags = [options.accept, options.fixed, options.ask];
  const decision = options.accept ? 'accepted' : options.fixed ? 'fixed' : options.ask ? 'ask' : undefined;
  const numberArg = positionalsOf(args).find((word) => /^\d+$/.test(word));
  const lineNumber = options.line === undefined ? undefined : Number(options.line);
  if (options.reason === null) writeError('--reason needs a value');
  if (options.rule === null) writeError('--rule needs a value');
  if (options.path === null) writeError('--path needs a value');
  const badLine = options.line !== undefined && (lineNumber === undefined || !Number.isInteger(lineNumber) || lineNumber < 1);
  if (badLine) {
    writeError(`--line must be a whole number above zero, not '${options.line}'`);
    return 1;
  }
  if (options.fingerprint === null) writeError('--fingerprint needs a value');
  const missingValue = options.reason === null || options.rule === null || options.path === null || options.fingerprint === null;
  if (missingValue) return 1;
  const outcome = review(root, {
    decision,
    conflicting: flags.filter(Boolean).length > 1,
    reason: options.reason,
    index: numberArg === undefined ? undefined : Number(numberArg),
    fingerprint: options.fingerprint,
    rule: options.rule,
    path: options.path,
    line: options.line === undefined ? undefined : lineNumber,
    json: options.json,
  });
  return emit(outcome, options.json);
}

/**
 * `pippy explain <rule>`: one rule from the one table, offline and word for
 * word the voice the card already prints. An unknown id is an error that names
 * the known ids, because an explanation invented for a missing rule would be
 * exactly the unreasoned advice this command exists to replace.
 */
function explainCommand(args: readonly string[], options: CliOptions): number {
  const ruleId = positionalsOf(args)[0];
  const known = RULES.map((rule) => rule.id).join(', ');
  if (ruleId === undefined) {
    writeError(`explain needs a rule id: ${known}`);
    return 1;
  }
  const explanation = ruleExplanation(ruleId);
  if (explanation === undefined) {
    writeError(`unknown rule: ${ruleId} · known rules: ${known}`);
    return 1;
  }
  if (options.json) writeJsonLine(explanation);
  else for (const line of formatRuleExplanation(explanation)) write(line);
  return 0;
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
function writeScan(
  counts: FindingCounts,
  findings: readonly Finding[],
  files: number,
  kind: string,
  verdict: string,
  reasons: readonly string[],
  stops: readonly string[],
): void {
  const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;
  write(`pippy scan · ${verdict} · ${plural(counts.blocking, 'stopping finding')} · ${counts.warnings} advisory · ${files} files · ${kind}`);
  const refused = verdict === 'refuse';
  if (refused) write(`  evidence · ${reasons.join(' · ')}`);
  const shown = findings.slice(0, refused ? 2 : findings.length > 3 ? 2 : 3);
  for (const entry of shown) {
    const voice = ruleVoice(entry.rule);
    write(`  ${stops.includes(entry.rule) ? '✕' : '!'} ${entry.path}:${entry.line} ${entry.rule} · ${entry.message} · why: ${voice.why} · ${voice.horizon}`);
  }
  if (!refused && findings.length > shown.length) write(`  … ${findings.length - shown.length} more · pippy scan --json`);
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

function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}
if (invokedDirectly()) {
  process.exitCode = await main(process.argv.slice(2));
}
