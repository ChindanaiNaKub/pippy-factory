export { FACTORY_STEPS, STEP_DEFINITIONS, isFactoryStep, stepDefinition } from './steps.js';
export type { FactoryStep, StepDefinition } from './steps.js';

export {
  FACTORY_ACTIONS,
  STATE_INVARIANTS,
  STEP_STATUSES,
  checkInvariants,
  initialState,
  isComplete,
  parseState,
  transition,
} from './state.js';
export type { FactoryAction, FactoryState, Invariant, StepStatus, TransitionResult } from './state.js';

export { canonicalJson, sha256Hex, shortDigest } from './canonical.js';

export {
  CANONICAL_TRANSITIONS,
  buildSpec,
  createSpecLock,
  hashSpec,
  parseSpec,
  parseSpecLock,
  validateSpec,
  verifySpecLock,
} from './spec.js';
export type { FactorySpec, LockVerification, SpecLock, SpecStep, SpecTransitionRule } from './spec.js';

export {
  detectLayers,
  languageCounts,
  languageOfPath,
  layerById,
  layerOf,
} from './layers.js';
export type { Layer, LayerId, LayerModel, LayerModelKind, SourceFile } from './layers.js';

export { commandById, inferContext } from './context.js';
export type {
  CargoManifest,
  CommandFact,
  GoManifest,
  ManifestFacts,
  PackageManifest,
  PythonManifest,
  RepoContext,
} from './context.js';

export { extractImports, isCodeFile, languageOf } from './imports.js';
export type { Language } from './imports.js';
