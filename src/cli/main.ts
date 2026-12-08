#!/usr/bin/env node
import { basename } from 'node:path';
import {
  FACTORY_STEPS,
  buildSpec,
  checkInvariants,
  createSpecLock,
  detectLayers,
  hashSpec,
  inferContext,
  initialState,
  isComplete,
  parseSpec,
  parseSpecLock,
  parseState,
  shortDigest,
  stepDefinition,
  transition,
  validateSpec,
  verifySpecLock,
  type FactoryAction,
  type FactorySpec,
  type FactoryState,
  type LayerModel,
  type LockVerification,
  type RepoContext,
  type SpecLock,
} from '../core/index.js';
import {
  findProjectRoot,
  hasManifest,
  pippyPaths,
  readJson,
  readManifests,
  scanProject,
  writeJson,
  type ScanResult,
} from '../shell/index.js';

const USAGE = `pippy - local-first software factory for coding agents

usage: pippy <command> [options]

commands:
  init [--force]        scan the project, infer context and layers, write and lock .pippy/spec.json
  context [--json]      show what pippy knows about this project
  layers [--json]       show the detected layer model
  spec show [--json]    print the locked spec
  spec verify           check the spec against its lock (exit 2 when tampered)
  spec lock             re-lock the spec after a reviewed change
  step [status]         show the 5-step factory state
  step pass             pass the current step and open the next
  step fail             block the current step
  step retry            unblock the current step
  step restart          reset to the first step
  version               print the version
  help                  print this text

exit codes: 0 ready, 1 error, 2 blocked or spec tampered`;

interface CliOptions {
  readonly force: boolean;
  readonly json: boolean;
}

interface ProjectState {
  readonly root: string;
  readonly scan: ScanResult;
  readonly context: RepoContext;
  readonly layers: LayerModel;
}

export async function main(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  const options = parseOptions(rest);

  if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
    write(USAGE);
    return 0;
  }
  if (command === 'version' || command === '--version' || command === '-v') {
    write('pippy 0.1.0');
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
      return stepCommand(paths.spec, paths.lock, paths.state, subcommand);
    }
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
  };
}

function loadProject(root: string): ProjectState {
  const scan = scanProject(root);
  const manifests = readManifests(root);
  const name = projectName(root, manifests.packageJson?.name);
  const context = inferContext(name, scan.files, manifests);
  const layers = detectLayers(scan.files);
  return { root, scan, context, layers };
}

function projectName(root: string, manifestName: string | undefined): string {
  return manifestName ?? basename(root);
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

function stepCommand(specPath: string, lockPath: string, statePath: string, subcommand: string): number {
  const spec = parseSpec(readJson(specPath));
  if (spec === undefined) {
    writeError('no readable .pippy/spec.json; run pippy init');
    return 1;
  }
  const verification: LockVerification = verifySpecLock(spec, parseSpecLock(readJson(lockPath)));
  if (!verification.ok) {
    writeError(verification.reason);
    return 2;
  }

  const saved = readJson(statePath);
  const state = saved === undefined ? initialState() : parseState(saved);
  if (state === undefined) {
    writeError('.pippy/state.json is not a legal factory state; run pippy step restart');
    return 1;
  }

  if (subcommand === 'status') {
    writeState(state);
    return 0;
  }

  const actions: readonly FactoryAction[] = ['pass', 'fail', 'retry', 'restart'];
  if (!actions.includes(subcommand as FactoryAction)) {
    writeError(`unknown step command: ${subcommand}`);
    return 1;
  }

  const result = transition(state, subcommand as FactoryAction);
  if (!result.ok) {
    writeError(result.reason);
    return 1;
  }
  writeJson(statePath, result.state);
  writeState(result.state);
  return 0;
}

function writeState(state: FactoryState): void {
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
