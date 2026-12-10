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
  serializeState,
  statesEqual,
  transition,
} from './state.js';
export type { FactoryAction, FactoryState, Invariant, StepStatus, TransitionResult } from './state.js';

export { canonicalJson, sha256Hex, shortDigest } from './canonical.js';

export { MCP_SERVER_NAME, PIPPY_VERSION } from './version.js';

export { advanceNeedsIntent, advanceNeedsProof, advanceNeedsScan, decideAdvance } from './advance.js';
export type { AdvanceDecision, AdvanceGates } from './advance.js';

export {
  MCP_ERRORS,
  MCP_INSTRUCTIONS,
  MCP_MAX_RUNS,
  MCP_MAX_STEPS,
  MCP_MODERN_VERSION,
  MCP_PROMPTS,
  MCP_PROTOCOL_VERSION,
  MCP_RESOURCES,
  MCP_SUPPORTED_VERSIONS,
  MCP_TOOLS,
  handleMcpMessage,
  invalidRequest,
  parseError,
  parseMcpLine,
  parseMcpMessage,
  requestedProtocolVersion,
} from './mcp.js';
export type {
  McpError,
  McpHandlers,
  McpMessage,
  McpPrompt,
  McpPromptArgument,
  McpPromptMessage,
  McpReply,
  McpResource,
  McpTool,
  McpToolAnnotations,
  McpToolOutcome,
  ParsedLine,
} from './mcp.js';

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
  DEPENDENCY_RULES,
  LAYER_IDS_BY_KIND,
  detectLayers,
  forbiddenLayerEdges,
  languageCounts,
  layerById,
  layerOf,
  layersForProfile,
  layersWithLocked,
  parseLayerProfile,
  resolveLayers,
} from './layers.js';
export type { Layer, LayerId, LayerModel, LayerModelKind, LayerProfileSource, LayerResolution, SourceFile } from './layers.js';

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

export {
  DEFAULT_STOPPING_RULES,
  PROOF_RULES,
  RULES,
  STRICT_STOPPING_RULES,
  countFindings,
  dedupeFindings,
  effectiveStoppingRules,
  finding,
  formatRuleExplanation,
  isStoppingRule,
  parseStoppingRules,
  ruleExplanation,
  ruleFix,
  ruleSeverity,
  ruleVoice,
  sortFindings,
} from './findings.js';
export type { Finding, FindingCounts, FindingVerdict, ProofRule, RuleDefinition, RuleExplanation, RuleHorizon, RuleTier, RuleVoice, Severity } from './findings.js';

export { hotspotScore, rankHotspots } from './hotspots.js';
export type { Hotspot } from './hotspots.js';

export {
  REVIEW_DECISIONS,
  fingerprintOf,
  findingFingerprint,
  formatReviewLedger,
  isReviewRecord,
  latestDecisions,
  lineTextOf,
  openDecisions,
  parseReviewLedger,
  quietAcceptedFindings,
  recordForFinding,
} from './review.js';
export type { OpenDecision, ReviewDecision, ReviewRecord } from './review.js';

export {
  CARD_CHUNKS,
  CARD_WIDTH,
  WATCH_WIDTH,
  agentDiagnostics,
  cardVerdict,
  glanceCard,
  watchStrip,
} from './card.js';
export type { Card, CardChunk, CardChunkId, CardInput, CardVerdict, WatchInput } from './card.js';

export { buildIntent, intentPrompt, parseIntent, verifyIntent } from './intent.js';
export type { IntentAnswer, IntentPrompt, IntentRecord, IntentVerification } from './intent.js';

export { codeText, lexSource, lineOfOffset, lineOffset, matchingBracket } from './lexer.js';
export type { LexedLine, LexedSource } from './lexer.js';

export { scanImports } from './importStatements.js';
export type { ImportStatement } from './importStatements.js';

export { isCodeSpecifier, isRelativeSpecifier, resolveSpecifier } from './resolve.js';
export type { PathAlias } from './resolve.js';

export { checkBoundaries } from './boundaries.js';
export { findHookBypass, hookBypassFindings } from './bypass.js';
export type { HookBypass } from './bypass.js';
export { checkPurity, deterministicFiles } from './purity.js';
export { checkEscapes } from './escapes.js';
export { checkCognitive } from './cognitive.js';
export { checkDebt } from './debt.js';
export { checkSlop } from './slop.js';

export { detectLayersOf, scanSources, sourceFileOf } from './scan.js';
export type { ProjectSource, ScanReport } from './scan.js';

export { mergeScopes, parseDiffEdits, parseUnifiedDiff, wholeFiles, withinScope } from './diff.js';
export type { DiffFile, DiffLine, DiffScope } from './diff.js';

export { nextInt, nextUint32, rngOf, seedOf } from './random.js';
export type { Rng } from './random.js';

export {
  checkTrace,
  formatTrace,
  isTraceMove,
  isTransitionRule,
  moveOf,
  parseTrace,
  replayTrace,
  ruleMatchesMove,
  verifyTrace,
} from './trace.js';
export type { TraceMove, TraceViolation } from './trace.js';

export { emptyShell, persist, recover } from './simShell.js';
export type { ShellCrash, SimShell } from './simShell.js';

export { exploreTransitions, seedForRun, simulate } from './simulate.js';
export type { SimulationOptions, SimulationReport, SimulationViolation, TransitionExploration } from './simulate.js';

export { escapeHtml, studioHtml, studioView } from './studio.js';
export type { StudioInputs, StudioProofView, StudioStepView, StudioView } from './studio.js';

export { checkTamper, isTestFile } from './tamper.js';

export { createGate, gateVerdict, proveGate, refusalReasons, runGate, scanVerdict } from './gate.js';
export type {
  Gate,
  GateDefinition,
  GateEvidence,
  GateProof,
  GateProofOutcome,
  GateProofReport,
  GateReport,
  GateResult,
  GateVerdict,
  ScanVerdict,
} from './gate.js';

export { BUILTIN_MUTANTS, applyMutant, parseMutantConfig } from './mutant.js';
export type { Mutant, MutantOutcome } from './mutant.js';

export { COMMAND_GATE, PROVER_GATE, SOURCE_GATE, TAMPER_GATE, pippyProofs } from './proofs.js';
export type { CommandInput, ProverCase, SourceCheckInput, TamperInput } from './proofs.js';
