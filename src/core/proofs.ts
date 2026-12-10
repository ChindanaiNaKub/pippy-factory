import type { DiffFile, DiffScope } from './diff.js';
import { RULES, finding, type Finding, type RuleDefinition } from './findings.js';
import { createGate, type Gate, type GateProof, type GateProofReport, type GateResult } from './gate.js';
import { checkTamper } from './tamper.js';
import { detectLayers, type LayerModel, type SourceFile } from './layers.js';
import { hookBypassFindings } from './bypass.js';
import { scanSources, type ProjectSource } from './scan.js';
import { inferContext } from './context.js';
import { CANONICAL_TRANSITIONS, buildSpec, type FactorySpec, type SpecTransitionRule } from './spec.js';
import { checkInvariants, initialState, type FactoryState } from './state.js';
import { verifyTrace, type TraceMove } from './trace.js';
import { simulate } from './simulate.js';
import { emptyShell, persist, recover, type SimShell } from './simShell.js';

/** The check input for the source gate: the same text and layer model the scan reads. */
export interface SourceCheckInput {
  readonly sources: readonly ProjectSource[];
  readonly layers: LayerModel;
  /** Lines this change touched, present only for the changed-module proof. */
  readonly changed?: DiffScope | undefined;
}

/** One planted source violation, in the exact shape the sensors read. */
interface SourceProof {
  readonly rule: string;
  readonly label: string;
  readonly path: string;
  readonly line: number;
  readonly sourcePath: string;
  readonly content: string;
  /** Extra clean files the proof needs beside the planted one, such as a hub's importers. */
  readonly extra?: Readonly<Record<string, string>>;
  /** The planted file is a changed module, so the scan runs in diff scope. */
  readonly changed?: boolean;
}

const LAYER_FILES: readonly SourceFile[] = [
  { path: 'src/core/subject.ts', language: 'typescript', imports: [], lines: 1 },
  { path: 'src/shell/driver.ts', language: 'typescript', imports: [], lines: 1 },
  { path: 'src/shell/driver.py', language: 'python', imports: [], lines: 1 },
  { path: 'test/subject.test.ts', language: 'typescript', imports: [], lines: 1 },
];

const LAYERS: LayerModel = detectLayers(LAYER_FILES);

// Split so the fixture itself is not a credential the scanner can find in this file.
const SECRET_FIXTURE = ['export const ', 'api_key', ' = ', '"', 'longsecretvalue123', '"', ';'].join('') + '\n';

/** A fixture is one small file in a clean project, not a stand-in for the scan. */
function sourceInput(
  sourcePath: string,
  content: string,
  extra: Readonly<Record<string, string>> = {},
  changedLine?: number,
): SourceCheckInput {
  const clean: Readonly<Record<string, string>> = {
    'src/core/subject.ts': 'export const value = 1;\n',
    'src/shell/driver.ts': 'export const helper = 1;\n',
    'src/shell/driver.py': 'value = 1\n',
    'test/subject.test.ts': 'test("adds up", () => { assert.equal(1, 1); });\n',
    ...extra,
  };
  const sources = Object.entries(clean).map(([path, text]) => ({
    path,
    content: path === sourcePath ? content : text,
  }));
  if (!clean[sourcePath]) sources.push({ path: sourcePath, content });
  const changed: DiffScope | undefined =
    changedLine === undefined ? undefined : { changed: new Map([[sourcePath, new Set([changedLine])]]) };
  return { sources, layers: LAYERS, changed };
}

const LONG_FUNCTION = [
  'export function big() {',
  ...Array.from({ length: 41 }, (_unused, index) => `  const step${index} = 1;`),
  '  return step0;',
  '}',
  '',
].join('\n');

const LONG_FILE = Array.from({ length: 301 }, (_unused, index) => `export const value${index} = 1;`).join('\n') + '\n';

const REPEATED_BLOCK = [
  'export function first(value: number) {',
  '  const doubled = value * 2;',
  '  const shifted = doubled + 1;',
  '  const checked = shifted > 0;',
  '  const label = checked ? doubled : shifted;',
  '  const total = label + doubled;',
  '  return total;',
  '}',
  'export function second(value: number) {',
  '  const doubled = value * 2;',
  '  const shifted = doubled + 1;',
  '  const checked = shifted > 0;',
  '  const label = checked ? doubled : shifted;',
  '  const total = label + doubled;',
  '  return total;',
  '}',
  '',
].join('\n');

const HUB_IMPORTERS = Object.fromEntries(
  Array.from({ length: 6 }, (_unused, index) => [
    `src/shell/importer${index}.ts`,
    "import { value } from '../core/subject.js';\n",
  ]),
);

const SOURCE_PROOFS: readonly SourceProof[] = [
  { rule: 'boundary/import', label: 'Core imports Shell', path: 'src/core/subject.ts', line: 1, sourcePath: 'src/core/subject.ts', content: "import { helper } from '../shell/driver.js';\n" },
  { rule: 'purity/clock', label: 'Core reads the clock', path: 'src/core/subject.ts', line: 1, sourcePath: 'src/core/subject.ts', content: 'export const value = Date.now();\n' },
  { rule: 'purity/random', label: 'Core uses unseeded randomness', path: 'src/core/subject.ts', line: 1, sourcePath: 'src/core/subject.ts', content: 'export const value = Math.random();\n' },
  { rule: 'purity/io', label: 'Core calls the network', path: 'src/core/subject.ts', line: 1, sourcePath: 'src/core/subject.ts', content: "export const value = fetch('https://example.test');\n" },
  { rule: 'purity/db', label: 'Core reaches a browser store', path: 'src/core/subject.ts', line: 1, sourcePath: 'src/core/subject.ts', content: "export const value = localStorage.getItem('key');\n" },
  { rule: 'escape/as-any', label: 'a cast to any', path: 'src/shell/driver.ts', line: 1, sourcePath: 'src/shell/driver.ts', content: 'export const value = 1 as any;\n' },
  { rule: 'escape/ts-ignore', label: 'a suppressed TypeScript error', path: 'src/shell/driver.ts', line: 1, sourcePath: 'src/shell/driver.ts', content: '// @ts-ignore\nexport const value = 1;\n' },
  { rule: 'escape/type-ignore', label: 'a suppressed Python error', path: 'src/shell/driver.py', line: 1, sourcePath: 'src/shell/driver.py', content: '# type: ignore\nvalue = 1\n' },
  { rule: 'escape/non-exhaustive-switch', label: 'a switch with no default', path: 'src/shell/driver.ts', line: 2, sourcePath: 'src/shell/driver.ts', content: 'export function pick(value: number) {\n  switch (value) {\n    case 1: return 1;\n  }\n  return 0;\n}\n' },
  { rule: 'cognition/nesting', label: 'four nested conditions', path: 'src/shell/driver.ts', line: 6, sourcePath: 'src/shell/driver.ts', content: 'export function nested(a: boolean, b: boolean, c: boolean, d: boolean) {\n  if (a) {\n    if (b) {\n      if (c) {\n        if (d) {\n          return 1;\n        }\n      }\n    }\n  }\n  return 0;\n}\n' },
  { rule: 'cognition/compound-condition', label: 'four conditions joined by and', path: 'src/shell/driver.ts', line: 2, sourcePath: 'src/shell/driver.ts', content: 'export function ok(a: boolean, b: boolean, c: boolean, d: boolean) {\n  if (a && b && c && d) {\n    return 1;\n  }\n  return 0;\n}\n' },
  { rule: 'cognition/deep-inheritance', label: 'three levels of inheritance', path: 'src/shell/driver.ts', line: 1, sourcePath: 'src/shell/driver.ts', content: 'class Alpha extends Beta {}\nclass Beta extends Gamma {}\nclass Gamma {}\n' },
  { rule: 'structure/shallow-wrapper', label: 'a function that only forwards', path: 'src/shell/driver.ts', line: 1, sourcePath: 'src/shell/driver.ts', content: 'export function wrap(value: number) { return identity(value); }\n' },
  { rule: 'integrity/phantom-import', label: 'an import of a missing file', path: 'src/shell/driver.ts', line: 1, sourcePath: 'src/shell/driver.ts', content: "import { missing } from './ghost.js';\n" },
  { rule: 'integrity/swallowed-error', label: 'an empty catch', path: 'src/shell/driver.ts', line: 1, sourcePath: 'src/shell/driver.ts', content: 'try { work(); } catch (error) {}\n' },
  { rule: 'integrity/stub', label: 'an unfinished marker', path: 'src/shell/driver.ts', line: 1, sourcePath: 'src/shell/driver.ts', content: '// TODO: finish this\nexport const value = 1;\n' },
  { rule: 'integrity/secret', label: 'a credential in source', path: 'src/shell/driver.ts', line: 1, sourcePath: 'src/shell/driver.ts', content: SECRET_FIXTURE },
  { rule: 'test/hollow', label: 'a test with no assertion', path: 'test/subject.test.ts', line: 1, sourcePath: 'test/subject.test.ts', content: "test('adds up', () => { const total = 1; });\n" },
  { rule: 'test/focused', label: 'a focused test', path: 'test/subject.test.ts', line: 1, sourcePath: 'test/subject.test.ts', content: "test.only('adds up', () => { assert.equal(1, 1); });\n" },
  { rule: 'debt/function-length', label: 'a function over 40 lines', path: 'src/shell/driver.ts', line: 1, sourcePath: 'src/shell/driver.ts', content: LONG_FUNCTION },
  { rule: 'debt/file-length', label: 'a file over 300 lines', path: 'src/shell/driver.ts', line: 301, sourcePath: 'src/shell/driver.ts', content: LONG_FILE },
  { rule: 'debt/repeated-block', label: 'a six-line block repeated', path: 'src/shell/driver.ts', line: 10, sourcePath: 'src/shell/driver.ts', content: REPEATED_BLOCK },
  { rule: 'debt/magic-number', label: 'a bare number with no name', path: 'src/shell/driver.ts', line: 2, sourcePath: 'src/shell/driver.ts', content: 'export function poll() {\n  return wait(30000);\n}\n' },
  { rule: 'debt/hub-module', label: 'a module six files import', path: 'src/core/subject.ts', line: 1, sourcePath: 'src/core/subject.ts', content: 'export const value = 1;\n', extra: HUB_IMPORTERS },
  { rule: 'debt/untested-module', label: 'a changed module with no test beside it', path: 'src/shell/driver.ts', line: 1, sourcePath: 'src/shell/driver.ts', content: 'export const helper = 1;\n', changed: true },
];

const sourceProofs: readonly GateProof<SourceCheckInput>[] = SOURCE_PROOFS.map((proof) => ({
  rule: proof.rule,
  label: proof.label,
  path: proof.path,
  line: proof.line,
  input: sourceInput(proof.sourcePath, proof.content, proof.extra, proof.changed === true ? proof.line : undefined),
}));

/** The real scanner, with no stand-in for a sensor. */
export const SOURCE_GATE: Gate<SourceCheckInput> = createGate({
  id: 'source',
  rules: rulesFor(SOURCE_PROOFS.map((proof) => proof.rule)),
  check: ({ sources, layers, changed }) => ({
    findings: scanSources(sources, layers, [], changed).findings,
    evidence: { count: sources.length, skipped: [], capped: false },
  }),
  proofs: sourceProofs,
  green: sourceInput('src/core/subject.ts', 'export const value = 1;\n'),
});

/** The three rules about the change itself are facts about a diff, not about source text. */
export type TamperInput = readonly DiffFile[];

const TAMPER_PROOFS: readonly GateProof<TamperInput>[] = [
  {
    rule: 'spec/tampered',
    label: 'an edited locked spec',
    path: '.pippy/spec.json',
    line: 1,
    input: [{ path: '.pippy/spec.json', status: 'modified', added: [{ line: 1, text: '{' }], removed: [] }],
  },
  {
    rule: 'test/deleted',
    label: 'a deleted test',
    path: 'test/subject.test.ts',
    line: 1,
    input: [{ path: 'test/subject.test.ts', status: 'deleted', added: [], removed: [] }],
  },
  {
    rule: 'test/weakened',
    label: 'an assertion removed from a test',
    path: 'test/subject.test.ts',
    line: 3,
    input: [{ path: 'test/subject.test.ts', status: 'modified', added: [], removed: [{ line: 3, text: 'assert.equal(1, 1);' }] }],
  },
];

export const TAMPER_GATE: Gate<TamperInput> = createGate({
  id: 'tamper',
  rules: rulesFor(TAMPER_PROOFS.map((proof) => proof.rule)),
  check: (files) => ({ findings: checkTamper(files), evidence: { count: files.length, skipped: [], capped: false } }),
  proofs: TAMPER_PROOFS,
  green: [{ path: 'src/core/subject.ts', status: 'modified', added: [{ line: 1, text: 'export const value = 1;' }], removed: [] }],
});

/** The prover's five rules need the spec, trace, state and shell readers, not source text. */
export type ProverCase =
  | { readonly kind: 'transition'; readonly spec: FactorySpec }
  | { readonly kind: 'trace'; readonly moves: readonly TraceMove[]; readonly transitions: readonly SpecTransitionRule[] }
  | { readonly kind: 'invariant'; readonly state: FactoryState }
  | { readonly kind: 'engine'; readonly moves: readonly TraceMove[]; readonly transitions: readonly SpecTransitionRule[] }
  | { readonly kind: 'recovery'; readonly shell: SimShell };

const RED_FILES: readonly SourceFile[] = [
  { path: 'src/core/subject.ts', language: 'typescript', imports: [], lines: 1 },
  { path: 'src/shell/driver.ts', language: 'typescript', imports: [], lines: 1 },
];

const RED_SPEC: FactorySpec = {
  ...buildSpec('red-proof', inferContext('red-proof', RED_FILES, { packageJson: { name: 'red-proof', scripts: {}, dependencies: [], devDependencies: [] } }), detectLayers(RED_FILES)),
  transitions: CANONICAL_TRANSITIONS.filter((rule) => rule.action !== 'fail'),
};

const PASS_MOVE: TraceMove = { revision: 1, step: 'brief', from: 'active', action: 'pass', to: 'passed', active: 'build' };
const REJECTED_MOVE: TraceMove = { revision: 1, step: 'brief', from: 'active', action: 'retry', to: 'active', active: 'brief' };
const BROKEN_STATE: FactoryState = {
  step: 'brief',
  statuses: { brief: 'passed', build: 'active', clean: 'pending', prove: 'pending', ship: 'pending' },
  revision: 1,
};

function proverCheck(input: ProverCase): GateResult {
  const findings: Finding[] = [];
  if (input.kind === 'transition') {
    for (const violation of simulate(input.spec, { seed: 'red-proof', runs: 1, steps: 1 }).violations) {
      findings.push(finding(violation.rule, '.pippy/spec.json', 1, violation.detail));
    }
  } else if (input.kind === 'trace' || input.kind === 'engine') {
    for (const violation of verifyTrace(input.moves, input.transitions, undefined)) {
      findings.push(finding(violation.rule, '.pippy/trace.jsonl', 1, violation.reason));
    }
  } else if (input.kind === 'invariant') {
    const broken = checkInvariants(input.state);
    if (broken.length > 0) findings.push(finding('proof/invariant', '.pippy/state.json', 1, `the state violates ${broken.join(', ')}`));
  } else if (recover(input.shell) === undefined) {
    findings.push(finding('proof/recovery', '.pippy/state.json', 1, 'a fresh process would read back no saved state'));
  }
  return { findings, evidence: { count: 1, skipped: [], capped: false } };
}

const PROVER_PROOFS: readonly GateProof<ProverCase>[] = [
  { rule: 'proof/transition', label: 'a spec that forbids an engine move', path: '.pippy/spec.json', line: 1, input: { kind: 'transition', spec: RED_SPEC } },
  { rule: 'proof/trace', label: 'a move the spec forbids', path: '.pippy/trace.jsonl', line: 1, input: { kind: 'trace', moves: [PASS_MOVE], transitions: [] } },
  { rule: 'proof/invariant', label: 'a state that breaks an invariant', path: '.pippy/state.json', line: 1, input: { kind: 'invariant', state: BROKEN_STATE } },
  { rule: 'proof/recovery', label: 'a state file with nothing to read', path: '.pippy/state.json', line: 1, input: { kind: 'recovery', shell: emptyShell } },
  { rule: 'proof/engine', label: 'a move the engine rejects', path: '.pippy/trace.jsonl', line: 1, input: { kind: 'engine', moves: [REJECTED_MOVE], transitions: [{ from: 'active', action: 'retry', to: 'active' }] } },
];

export const PROVER_GATE: Gate<ProverCase> = createGate({
  id: 'prover',
  rules: rulesFor(PROVER_PROOFS.map((proof) => proof.rule)),
  check: proverCheck,
  proofs: PROVER_PROOFS,
  green: { kind: 'recovery', shell: persist(emptyShell, initialState()) },
});

/** The command gate: one plain command string in, the bypass it names out. */
export type CommandInput = string;

const COMMAND_PROOFS: readonly GateProof<CommandInput>[] = [
  {
    rule: 'hook/bypass',
    label: 'a commit that skips its hook',
    path: 'command',
    line: 1,
    input: 'git commit --no-verify -m "fix the leak"',
  },
];

export const COMMAND_GATE: Gate<CommandInput> = createGate({
  id: 'command',
  rules: rulesFor(COMMAND_PROOFS.map((proof) => proof.rule)),
  check: (command) => ({
    findings: hookBypassFindings(command),
    evidence: { count: command.trim().length === 0 ? 0 : 1, skipped: [], capped: false },
  }),
  proofs: COMMAND_PROOFS,
  green: 'git commit -m "fix the leak"',
});

/** Every rule in the one rule table has exactly one RED proof and one green input. */
export function pippyProofs(): readonly GateProofReport[] {
  return [SOURCE_GATE.prove(), TAMPER_GATE.prove(), PROVER_GATE.prove(), COMMAND_GATE.prove()];
}

function rulesFor(ids: readonly string[]): readonly RuleDefinition[] {
  return ids.map((id) => {
    const definition = RULES.find((candidate) => candidate.id === id);
    if (definition === undefined) throw new Error(`no rule definition for ${id}`);
    return definition;
  });
}
