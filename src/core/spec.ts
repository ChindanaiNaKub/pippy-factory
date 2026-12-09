import { canonicalJson, sha256Hex } from './canonical.js';
import { FACTORY_STEPS, STEP_DEFINITIONS, type FactoryStep } from './steps.js';
import { FACTORY_ACTIONS, STATE_INVARIANTS, type FactoryAction, type Invariant } from './state.js';
import { DEPENDENCY_RULES, LAYER_IDS_BY_KIND, type LayerModel, type LayerModelKind } from './layers.js';
import type { RepoContext } from './context.js';

export interface SpecTransitionRule {
  /** The status a step must be in for the action to apply; `any` is the reset rule. */
  readonly from: 'active' | 'blocked' | 'any';
  readonly action: FactoryAction;
  readonly to: 'passed' | 'blocked' | 'active' | 'reset';
}

/**
 * The transitions a factory may ever take. This table is the authority the
 * state machine implements; a spec that disagrees with it is invalid even if
 * someone re-locks it.
 */
export const CANONICAL_TRANSITIONS: readonly SpecTransitionRule[] = [
  { from: 'active', action: 'pass', to: 'passed' },
  { from: 'active', action: 'fail', to: 'blocked' },
  { from: 'blocked', action: 'retry', to: 'active' },
  { from: 'any', action: 'restart', to: 'reset' },
];

export interface SpecStep {
  readonly id: FactoryStep;
  readonly title: string;
  readonly purpose: string;
}

export interface FactorySpec {
  readonly schema: 'pippy.spec/v1';
  readonly project: string;
  readonly steps: readonly SpecStep[];
  readonly transitions: readonly SpecTransitionRule[];
  readonly invariants: readonly Invariant[];
  readonly context: RepoContext;
  readonly layers: LayerModel;
}

export interface SpecLock {
  readonly schema: 'pippy.lock/v1';
  readonly algorithm: 'sha256';
  readonly digest: string;
}

export function buildSpec(project: string, context: RepoContext, layers: LayerModel): FactorySpec {
  return {
    schema: 'pippy.spec/v1',
    project,
    steps: STEP_DEFINITIONS.map((definition) => ({
      id: definition.id,
      title: definition.title,
      purpose: definition.purpose,
    })),
    transitions: CANONICAL_TRANSITIONS,
    invariants: STATE_INVARIANTS,
    context,
    layers,
  };
}

export function parseSpec(value: unknown): FactorySpec | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  if (record['schema'] !== 'pippy.spec/v1') return undefined;
  if (typeof record['project'] !== 'string') return undefined;
  if (!Array.isArray(record['steps']) || !Array.isArray(record['transitions']) || !Array.isArray(record['invariants'])) {
    return undefined;
  }
  if (typeof record['context'] !== 'object' || record['context'] === null) return undefined;
  if (typeof record['layers'] !== 'object' || record['layers'] === null) return undefined;
  return value as FactorySpec;
}

export function parseSpecLock(value: unknown): SpecLock | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  if (record['schema'] !== 'pippy.lock/v1') return undefined;
  if (record['algorithm'] !== 'sha256') return undefined;
  if (typeof record['digest'] !== 'string') return undefined;
  return value as SpecLock;
}

export function hashSpec(spec: FactorySpec): string {
  return sha256Hex(canonicalJson(spec));
}

export function createSpecLock(spec: FactorySpec): SpecLock {
  return { schema: 'pippy.lock/v1', algorithm: 'sha256', digest: hashSpec(spec) };
}

export type LockVerification =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

export function verifySpecLock(spec: FactorySpec, lock: SpecLock | undefined): LockVerification {
  if (lock === undefined) return { ok: false, reason: 'no spec lock found; run pippy init or pippy spec lock' };
  if (lock.schema !== 'pippy.lock/v1' || lock.algorithm !== 'sha256' || typeof lock.digest !== 'string') {
    return { ok: false, reason: 'spec lock is malformed' };
  }
  const actual = hashSpec(spec);
  if (actual !== lock.digest) {
    return { ok: false, reason: 'spec was modified after locking; review the change, then run pippy spec lock' };
  }
  return { ok: true };
}

/**
 * A spec is valid only when it states exactly the steps, transitions and
 * invariants the engine enforces. This is what keeps a re-locked spec from
 * weakening a gate: the lock alone cannot.
 */
export function validateSpec(spec: FactorySpec): string[] {
  const problems: string[] = [];
  if (spec.schema !== 'pippy.spec/v1') problems.push('schema must be pippy.spec/v1');

  const stepIds = spec.steps.map((step) => step?.id);
  if (stepIds.length !== FACTORY_STEPS.length || stepIds.some((id, index) => id !== FACTORY_STEPS[index])) {
    problems.push(`steps must be exactly ${FACTORY_STEPS.join(' -> ')}`);
  }
  for (const definition of STEP_DEFINITIONS) {
    const step = spec.steps.find((candidate) => candidate?.id === definition.id);
    if (step?.title !== definition.title || step.purpose !== definition.purpose) {
      problems.push(`step ${definition.id} must keep its title and purpose`);
    }
  }

  const transitions = canonicalJson(spec.transitions);
  const expectedTransitions = canonicalJson(CANONICAL_TRANSITIONS);
  if (transitions !== expectedTransitions) problems.push('transitions must match the engine');

  const invariants = canonicalJson(spec.invariants);
  const expectedInvariants = canonicalJson(STATE_INVARIANTS);
  if (invariants !== expectedInvariants) problems.push('invariants must match the engine');

  for (const rule of spec.transitions) {
    if (!FACTORY_ACTIONS.includes(rule?.action)) problems.push(`unknown action ${String(rule?.action)}`);
  }

  problems.push(...layerProblems(spec.layers));

  return problems;
}

/** The locked layers keep the shape their kind demands, with no file in two layers. */
function layerProblems(layers: LayerModel): string[] {
  const problems: string[] = [];
  const kind = layers?.kind as LayerModelKind | undefined;
  const expected = kind !== undefined ? LAYER_IDS_BY_KIND[kind] : undefined;
  if (kind === undefined || expected === undefined) return ['layers kind must be core-shell or clean-architecture'];
  const ids = (layers.layers ?? []).map((layer) => layer?.id);
  if (ids.length !== expected.length || ids.some((id, index) => id !== expected[index])) {
    problems.push('layers must list exactly the layers of their kind');
  }
  if ((layers.layers ?? []).some((layer, index) => layer?.rank !== index)) {
    problems.push('layers ranks must run in order from zero');
  }
  if (layers.dependencyRule !== DEPENDENCY_RULES[kind]) problems.push('layers dependency rule must match its kind');
  const seen = new Set<string>();
  for (const layer of layers.layers ?? []) {
    for (const path of layer?.files ?? []) {
      if (seen.has(path)) problems.push(`layers file ${path} sits in two layers`);
      seen.add(path);
    }
  }
  return problems;
}
