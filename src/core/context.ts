import { languageCounts, type SourceFile } from './layers.js';

export interface PackageManifest {
  readonly name?: string;
  readonly type?: string;
  readonly scripts?: Readonly<Record<string, string>>;
  readonly dependencies?: readonly string[];
  readonly devDependencies?: readonly string[];
  readonly bin?: string | Readonly<Record<string, string>>;
  readonly main?: string;
}

export interface PythonManifest {
  readonly name?: string;
  readonly dependencies?: readonly string[];
}

export interface GoManifest {
  readonly module?: string;
}

export interface CargoManifest {
  readonly name?: string;
  readonly dependencies?: readonly string[];
}

/** Manifests as read from disk, already parsed; inference itself stays pure. */
export interface ManifestFacts {
  readonly packageJson?: PackageManifest;
  readonly pyproject?: PythonManifest;
  readonly goMod?: GoManifest;
  readonly cargoToml?: CargoManifest;
}

export interface CommandFact {
  readonly id: string;
  readonly command: string;
  readonly source: string;
}

export interface RepoContext {
  readonly projectName: string;
  readonly languages: readonly { language: string; files: number; lines: number }[];
  readonly manifests: readonly string[];
  readonly commands: readonly CommandFact[];
  readonly frameworks: readonly string[];
  readonly entrypoints: readonly string[];
}

const KNOWN_FRAMEWORKS: readonly { match: RegExp; label: string }[] = [
  { match: /^next$/, label: 'Next.js' },
  { match: /^react$/, label: 'React' },
  { match: /^vue$/, label: 'Vue' },
  { match: /^svelte$/, label: 'Svelte' },
  { match: /^express$/, label: 'Express' },
  { match: /^fastify$/, label: 'Fastify' },
  { match: /^hono$/, label: 'Hono' },
  { match: /^@nestjs\//, label: 'NestJS' },
  { match: /^commander$/, label: 'Commander' },
  { match: /^yargs$/, label: 'Yargs' },
  { match: /^vitest$/, label: 'Vitest' },
  { match: /^jest$/, label: 'Jest' },
  { match: /^typescript$/, label: 'TypeScript' },
  { match: /^prisma$/, label: 'Prisma' },
  { match: /^drizzle-orm$/, label: 'Drizzle' },
  { match: /^sequelize$/, label: 'Sequelize' },
  { match: /^tailwindcss$/, label: 'Tailwind CSS' },
  { match: /^fast-check$/, label: 'fast-check' },
  { match: /^django$/, label: 'Django' },
  { match: /^flask$/, label: 'Flask' },
  { match: /^fastapi$/, label: 'FastAPI' },
  { match: /^pytest$/, label: 'pytest' },
  { match: /^sqlalchemy$/, label: 'SQLAlchemy' },
];

const ENTRYPOINT_CANDIDATES: readonly string[] = [
  'src/index.ts',
  'src/main.ts',
  'src/cli/main.ts',
  'index.ts',
  'main.ts',
  'main.py',
  'src/main.py',
  'cmd/main.go',
  'src/main.rs',
];

/**
 * What pippy knows about the project before it checks anything: languages,
 * manifests, the commands that already exist, frameworks and entrypoints.
 * Pure: everything here comes from the arguments.
 */
export function inferContext(
  projectName: string,
  files: readonly SourceFile[],
  manifests: ManifestFacts,
): RepoContext {
  const paths = files.map((file) => file.path);
  const manifestPaths = [
    manifests.packageJson ? 'package.json' : undefined,
    manifests.pyproject ? 'pyproject.toml' : undefined,
    manifests.goMod ? 'go.mod' : undefined,
    manifests.cargoToml ? 'Cargo.toml' : undefined,
  ].filter((path): path is string => path !== undefined);

  const commands: CommandFact[] = [];
  const addCommand = (id: string, command: string, source: string): void => {
    if (!commands.some((entry) => entry.id === id)) commands.push({ id, command, source });
  };

  const scripts = manifests.packageJson?.scripts ?? {};
  for (const id of ['typecheck', 'lint', 'build', 'test', 'format', 'start', 'dev'] as const) {
    const script = scripts[id];
    if (script !== undefined) {
      addCommand(id, id === 'test' ? 'npm test' : `npm run ${id}`, 'package.json scripts');
    }
  }
  if (manifests.packageJson && !commands.some((entry) => entry.id === 'test')) {
    addCommand('test', 'npm test', 'package.json');
  }

  if (manifests.pyproject) {
    if (paths.some((path) => path.startsWith('tests/') || path.includes('/test_') || /(^|\/)test_.*\.py$/.test(path))) {
      addCommand('test', 'pytest', 'pyproject.toml with python tests');
    }
    if (paths.some((path) => path.endsWith('ruff.toml') || path === 'ruff.toml')) addCommand('lint', 'ruff check .', 'ruff.toml');
    if (paths.some((path) => path.endsWith('mypy.ini') || path === 'mypy.ini')) addCommand('typecheck', 'mypy .', 'mypy.ini');
  }

  if (manifests.goMod) {
    addCommand('test', 'go test ./...', 'go.mod');
    addCommand('build', 'go build ./...', 'go.mod');
  }

  if (manifests.cargoToml) {
    addCommand('test', 'cargo test', 'Cargo.toml');
    addCommand('build', 'cargo build', 'Cargo.toml');
  }

  const dependencyNames = [
    ...(manifests.packageJson?.dependencies ?? []),
    ...(manifests.packageJson?.devDependencies ?? []),
    ...(manifests.pyproject?.dependencies ?? []),
    ...(manifests.cargoToml?.dependencies ?? []),
  ];
  const frameworks = KNOWN_FRAMEWORKS.filter((known) => dependencyNames.some((name) => known.match.test(name))).map(
    (known) => known.label,
  );

  const bin = manifests.packageJson?.bin;
  const binPaths = typeof bin === 'string' ? [bin] : bin ? Object.values(bin) : [];
  const main = manifests.packageJson?.main;
  const entrypoints = [
    ...binPaths,
    ...(main ? [main] : []),
    ...ENTRYPOINT_CANDIDATES.filter((candidate) => paths.includes(candidate)),
  ]
    .map((path) => path.replace(/^\.\//, ''))
    .filter((path, index, all) => all.indexOf(path) === index)
    .sort();

  return {
    projectName,
    languages: languageCounts(files),
    manifests: manifestPaths,
    commands,
    frameworks,
    entrypoints,
  };
}

export function commandById(context: RepoContext, id: string): CommandFact | undefined {
  return context.commands.find((command) => command.id === id);
}
