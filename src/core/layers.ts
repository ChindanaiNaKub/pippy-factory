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
    dependencyRule:
      kind === 'clean-architecture'
        ? 'A file may import only from its own layer or an inner one (rank lower or equal); inner layers never import outer.'
        : 'Core imports nothing outside core; Shell may import core and shell.',
  };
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

export function languageOfPath(path: string): Language {
  return languageOf(path);
}
