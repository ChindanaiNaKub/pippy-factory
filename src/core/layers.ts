import { isCodeFile, languageOf, type Language } from './imports.js';

export interface SourceFile {
  readonly path: string;
  readonly language: Language;
  readonly imports: readonly string[];
  readonly lines: number;
}

export type LayerModelKind = 'core-shell' | 'clean-architecture';

export type LayerId =
  | 'core'
  | 'shell'
  | 'entities'
  | 'use-cases'
  | 'interface-adapters'
  | 'frameworks-drivers';

export interface Layer {
  readonly id: LayerId;
  readonly name: string;
  readonly rank: number;
  readonly responsibility: string;
  readonly files: readonly string[];
}

export interface LayerModel {
  readonly kind: LayerModelKind;
  readonly layers: readonly Layer[];
  /** Why this depth was chosen, in lines a person can check. */
  readonly signals: readonly string[];
  /** The rule the next build step enforces on imports. */
  readonly dependencyRule: string;
}

interface LayerPattern {
  readonly id: LayerId;
  readonly segments: readonly RegExp[];
  readonly names: readonly RegExp[];
}

const CLEAN_PATTERNS: readonly LayerPattern[] = [
  {
    id: 'entities',
    segments: [/(^|\/)(entities?|domain|models?|value-objects?)(\/|$)/i],
    names: [/(entity|aggregate|value-object)\./i],
  },
  {
    id: 'use-cases',
    segments: [/(^|\/)(use-?cases?|application|interactors?|commands?|queries?)(\/|$)/i],
    names: [/(use-?case|interactor)\./i],
  },
  {
    id: 'interface-adapters',
    segments: [/(^|\/)(adapters?|controllers?|presenters?|gateways?|handlers?|routes?|dto|middlewares?)(\/|$)/i],
    names: [/(controller|presenter|gateway|handler|route|dto)\./i],
  },
  {
    id: 'frameworks-drivers',
    segments: [/(^|\/)(infra(structure)?|db|database|repositories|http|server|cli|config|migrations?|external|frameworks?|drivers?)(\/|$)/i],
    names: [/(repository|database|server|main|index|config|client)\./i],
  },
];

const CORE_SEGMENTS = /(^|\/)(core|domain|entities?|models?|use-?cases?|application|interactors?)(\/|$)/i;

const LAYER_TEXT: Readonly<Record<LayerId, { name: string; responsibility: string }>> = {
  core: {
    name: 'Core',
    responsibility: 'Pure decisions: state transitions, invariants and hashing, with no I/O, clock or randomness.',
  },
  shell: {
    name: 'Shell',
    responsibility: 'Everything that touches the world: files, processes, network, persistence and the CLI.',
  },
  entities: {
    name: 'Entities',
    responsibility: 'Business objects and rules that change the least and depend on nothing.',
  },
  'use-cases': {
    name: 'Use cases',
    responsibility: 'Application flows that orchestrate entities and call interfaces, not frameworks.',
  },
  'interface-adapters': {
    name: 'Interface adapters',
    responsibility: 'Controllers, presenters and gateways that map data between the outside and use cases.',
  },
  'frameworks-drivers': {
    name: 'Frameworks and drivers',
    responsibility: 'Databases, HTTP, CLI and libraries, replaceable without touching business rules.',
  },
};

export const LAYER_IDS_BY_KIND: Readonly<Record<LayerModelKind, readonly LayerId[]>> = {
  'core-shell': ['core', 'shell'],
  'clean-architecture': ['entities', 'use-cases', 'interface-adapters', 'frameworks-drivers'],
};

export const DEPENDENCY_RULES: Readonly<Record<LayerModelKind, string>> = {
  'core-shell': 'Core imports nothing outside core; Shell may import core and shell.',
  'clean-architecture': 'A file may import only from its own layer or an inner one (rank lower or equal); inner layers never import outer.',
};

/**
 * The profile a project declares in `.pippy/layers.json`, as `{"profile": "core-shell"}`,
 * `{"kind": "clean-architecture"}` or a bare `"core-shell"` string. Anything else declares
 * nothing, so a malformed file falls back to a recommendation instead of stopping on a guess.
 */
export function parseLayerProfile(value: unknown): LayerModelKind | undefined {
  const candidate =
    typeof value === 'string'
      ? value
      : typeof value === 'object' && value !== null
        ? ((value as { profile?: unknown }).profile ?? (value as { kind?: unknown }).kind)
        : undefined;
  return candidate === 'core-shell' || candidate === 'clean-architecture' ? candidate : undefined;
}

export type LayerProfileSource = 'declared' | 'recommended';

export interface LayerResolution {
  readonly model: LayerModel;
  readonly kind: LayerModelKind;
  readonly source: LayerProfileSource;
  readonly signals: readonly string[];
}

/** The model for one profile kind over today's files. */
export function layersForProfile(kind: LayerModelKind, files: readonly SourceFile[]): LayerModel {
  const paths = files.filter((file) => isCodeFile(file.path) && !isTestPath(file.path)).map((file) => file.path);
  const layers = kind === 'clean-architecture' ? buildCleanLayers(paths) : buildCoreShellLayers(paths);
  return { kind, layers, signals: [], dependencyRule: DEPENDENCY_RULES[kind] };
}

/**
 * Resolution is a pure function of the declaration and the files, so the same
 * inputs always give the same model. A declared profile always wins over the
 * recommendation the brief facts support; with no declaration, detection is
 * the recommendation and nothing is enforced beyond the stopping policy.
 */
export function resolveLayers(declared: unknown, files: readonly SourceFile[]): LayerResolution {
  const profile = parseLayerProfile(declared);
  if (profile !== undefined) {
    const detected = detectLayers(files);
    const base = layersForProfile(profile, files);
    const model: LayerModel = { ...base, signals: [`declared profile ${profile} in .pippy/layers.json`, ...detected.signals] };
    return { model, kind: profile, source: 'declared', signals: model.signals };
  }
  const model = detectLayers(files);
  return { model, kind: model.kind, source: 'recommended', signals: model.signals };
}

/**
 * Every edge a profile forbids, named as `Inner -> Outer`: an import from the
 * first layer to the second is exactly what the boundary rule refuses.
 */
export function forbiddenLayerEdges(model: LayerModel): readonly string[] {
  const edges: string[] = [];
  for (const from of model.layers) {
    for (const to of model.layers) {
      if (to.rank > from.rank) edges.push(`${from.name} -> ${to.name}`);
    }
  }
  return edges;
}

const INFRA_HINTS = /(^|\/)(infra(structure)?|db|database|http|server|migrations?|external|adapters?)(\/|$)/i;
const DOMAIN_HINTS = /(^|\/)(domain|entities?|use-?cases?|application|interactors?)(\/|$)/i;

/**
 * Picks how many layers the project needs and files each source file into one.
 * A simple service gets two layers (Core/Shell) so it does not drown in CRUD
 * boilerplate; a project that already separates domain from infrastructure,
 * or is large enough that mixing them would hurt, gets four.
 */
export function detectLayers(files: readonly SourceFile[]): LayerModel {
  const codeFiles = files.filter((file) => isCodeFile(file.path) && !isTestPath(file.path));
  const paths = codeFiles.map((file) => file.path);

  const hasDomain = paths.some((path) => DOMAIN_HINTS.test(path));
  const hasInfra = paths.some((path) => INFRA_HINTS.test(path));
  const isLarge = codeFiles.length >= 40;
  const hasManyLanguages = new Set(codeFiles.map((file) => file.language)).size > 1;

  const signals: string[] = [];
  if (hasDomain) signals.push('domain or use-case folders already exist');
  if (hasInfra) signals.push('infrastructure folders already exist');
  if (isLarge) signals.push(`${codeFiles.length} source files`);
  if (hasManyLanguages) signals.push('more than one language');

  const complex = (hasDomain && hasInfra) || (isLarge && (hasDomain || hasInfra));
  const kind: LayerModelKind = complex ? 'clean-architecture' : 'core-shell';

  const layers =
    kind === 'clean-architecture'
      ? buildCleanLayers(paths)
      : buildCoreShellLayers(paths);

  return {
    kind,
    layers,
    signals: signals.length > 0 ? signals : ['small single-language project'],
    dependencyRule: DEPENDENCY_RULES[kind],
  };
}

/**
 * The locked model, applied to today's files. Assignments a person locked
 * at Brief win over the segment heuristics, the locked kind never flips
 * because a folder grew, and files added since Brief are classified by
 * the locked kind. A locked model whose layer ids do not match its kind
 * is ignored in favour of a fresh detection at that kind.
 */
export function layersWithLocked(locked: LayerModel, files: readonly SourceFile[]): LayerModel {
  const paths = files.filter((file) => isCodeFile(file.path) && !isTestPath(file.path)).map((file) => file.path);
  const fresh = locked.kind === 'clean-architecture' ? buildCleanLayers(paths) : buildCoreShellLayers(paths);
  const expected = LAYER_IDS_BY_KIND[locked.kind];
  const lockedIds = locked.layers.map((layer) => layer.id);
  if (lockedIds.length !== expected.length || lockedIds.some((id, index) => id !== expected[index])) {
    return { kind: locked.kind, layers: fresh, signals: locked.signals, dependencyRule: DEPENDENCY_RULES[locked.kind] };
  }
  const present = new Set(paths);
  const assigned = new Map<string, LayerId>();
  for (const layer of fresh) for (const path of layer.files) assigned.set(path, layer.id);
  for (const layer of locked.layers) {
    for (const path of layer.files) if (present.has(path)) assigned.set(path, layer.id);
  }
  const layers = locked.layers.map((layer) => ({
    ...layer,
    files: paths.filter((path) => assigned.get(path) === layer.id).sort(),
  }));
  return { kind: locked.kind, layers, signals: locked.signals, dependencyRule: DEPENDENCY_RULES[locked.kind] };
}

function buildCoreShellLayers(paths: readonly string[]): Layer[] {
  const core: string[] = [];
  const shell: string[] = [];
  for (const path of paths) (CORE_SEGMENTS.test(path) ? core : shell).push(path);
  return [
    {
      id: 'core',
      name: LAYER_TEXT.core.name,
      rank: 0,
      responsibility: LAYER_TEXT.core.responsibility,
      files: core.sort(),
    },
    {
      id: 'shell',
      name: LAYER_TEXT.shell.name,
      rank: 1,
      responsibility: LAYER_TEXT.shell.responsibility,
      files: shell.sort(),
    },
  ];
}

function buildCleanLayers(paths: readonly string[]): Layer[] {
  const buckets = new Map<LayerId, string[]>([
    ['entities', []],
    ['use-cases', []],
    ['interface-adapters', []],
    ['frameworks-drivers', []],
  ]);

  for (const path of paths) {
    const layer = classifyClean(path);
    buckets.get(layer)?.push(path);
  }

  const order: readonly LayerId[] = ['entities', 'use-cases', 'interface-adapters', 'frameworks-drivers'];
  return order.map((id, rank) => ({
    id,
    name: LAYER_TEXT[id].name,
    rank,
    responsibility: LAYER_TEXT[id].responsibility,
    files: (buckets.get(id) ?? []).sort(),
  }));
}

/** Most specific pattern wins; unmatched files sit in the middle layer. */
function classifyClean(path: string): LayerId {
  for (const pattern of CLEAN_PATTERNS) {
    if (pattern.segments.some((expression) => expression.test(path))) return pattern.id;
    if (pattern.names.some((expression) => expression.test(path))) return pattern.id;
  }
  return 'use-cases';
}

/**
 * Tests are not a layer: a test may import anything, so filing one would
 * distort both the layer counts and any dependency rule checked later.
 */
export function isTestPath(path: string): boolean {
  return /(^|\/)(tests?|__tests__|specs?)(\/|$)/.test(path) || /\.(test|spec)\.[a-z]+$/.test(path) || /(^|\/)test_[^/]*\.py$/.test(path) || /_test\.go$/.test(path);
}

export function layerOf(model: LayerModel, path: string): Layer | undefined {
  return model.layers.find((layer) => layer.files.includes(path));
}

export function layerById(model: LayerModel, id: LayerId): Layer | undefined {
  return model.layers.find((layer) => layer.id === id);
}

export function languageCounts(files: readonly SourceFile[]): { language: Language; files: number; lines: number }[] {
  const counts = new Map<Language, { files: number; lines: number }>();
  for (const file of files) {
    if (!isCodeFile(file.path)) continue;
    const entry = counts.get(file.language) ?? { files: 0, lines: 0 };
    counts.set(file.language, { files: entry.files + 1, lines: entry.lines + file.lines });
  }
  return [...counts.entries()]
    .map(([language, entry]) => ({ language, files: entry.files, lines: entry.lines }))
    .sort((a, b) => b.files - a.files || a.language.localeCompare(b.language));
}
