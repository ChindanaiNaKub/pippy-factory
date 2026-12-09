import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { CargoManifest, GoManifest, ManifestFacts, PackageManifest, PathAlias, PythonManifest } from '../core/index.js';

const MANIFESTS = ['package.json', 'pyproject.toml', 'go.mod', 'Cargo.toml'] as const;

/** The nearest folder that holds a repository marker, or the given folder. */
export function findProjectRoot(start: string): string {
  let current = resolve(start);
  for (;;) {
    if (existsSync(join(current, '.git'))) return current;
    const parent = dirname(current);
    if (parent === current) return resolve(start);
    current = parent;
  }
}

export function hasManifest(root: string): boolean {
  return MANIFESTS.some((manifest) => existsSync(join(root, manifest)));
}

export function readManifests(root: string): ManifestFacts {
  const read = (name: string): string | undefined => {
    const path = join(root, name);
    if (!existsSync(path) || !statSync(path).isFile()) return undefined;
    return readFileSync(path, 'utf8');
  };

  const packageText = read('package.json');
  const pyprojectText = read('pyproject.toml');
  const goModText = read('go.mod');
  const cargoText = read('Cargo.toml');

  return {
    ...(packageText !== undefined ? { packageJson: parsePackageJson(packageText) } : {}),
    ...(pyprojectText !== undefined ? { pyproject: parsePyproject(pyprojectText) } : {}),
    ...(goModText !== undefined ? { goMod: parseGoMod(goModText) } : {}),
    ...(cargoText !== undefined ? { cargoToml: parseCargo(cargoText) } : {}),
  };
}

/**
 * The root tsconfig `paths` and `baseUrl` mappings, plus the package
 * `imports` subpath mappings, read as data for the resolver. `extends`
 * chains are not followed; a missing or unreadable config simply means
 * bare specifiers keep their older meaning.
 */
export function readPathAliases(root: string): readonly PathAlias[] {
  const aliases: PathAlias[] = [...packageImportAliases(root)];
  const path = join(root, 'tsconfig.json');
  if (!existsSync(path) || !statSync(path).isFile()) return aliases;
  let value: unknown;
  try {
    value = JSON.parse(stripJsonComments(readFileSync(path, 'utf8'))) as unknown;
  } catch {
    return aliases;
  }
  const options = (value as Record<string, unknown>)?.['compilerOptions'] as Record<string, unknown> | undefined;
  if (typeof options !== 'object' || options === null) return aliases;
  const paths = options['paths'];
  if (typeof paths === 'object' && paths !== null) {
    for (const [pattern, targets] of Object.entries(paths)) {
      if (!Array.isArray(targets) || typeof targets[0] !== 'string') continue;
      if (pattern.endsWith('/*') && targets[0].endsWith('/*')) {
        aliases.push({ prefix: pattern.slice(0, -1), target: targets[0].slice(0, -1) });
      } else if (!pattern.includes('*')) {
        aliases.push({ prefix: pattern, target: targets[0], exact: true });
      }
    }
  }
  const baseUrl = options['baseUrl'];
  const usableBaseUrl = typeof baseUrl === 'string' && !['', '.', './'].includes(baseUrl);
  if (usableBaseUrl) {
    aliases.push({ prefix: '', target: `${baseUrl.replace(/^\.\//, '').replace(/\/$/, '')}/` });
  }
  return aliases;
}

/** First string leaf of a package `imports` target, preferring the `default` condition. */
function importTarget(value: unknown): string | undefined {
  const queue: unknown[] = [value];
  while (queue.length > 0) {
    const current = queue.shift();
    if (typeof current === 'string') return current;
    if (Array.isArray(current)) queue.push(...current);
    else if (typeof current === 'object' && current !== null) {
      const entries = Object.entries(current);
      const ordered = [...entries.filter(([key]) => key === 'default'), ...entries.filter(([key]) => key !== 'default')];
      queue.push(...ordered.map(([, leaf]) => leaf));
    }
  }
  return undefined;
}

/** Node subpath `imports` (`#shell/*` → `./src/shell/*`) as resolver aliases, so a Core file cannot hide a Shell dependency behind one. */
function packageImportAliases(root: string): PathAlias[] {
  const path = join(root, 'package.json');
  if (!existsSync(path) || !statSync(path).isFile()) return [];
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    return [];
  }
  const imports = (value as Record<string, unknown>)?.['imports'];
  if (typeof imports !== 'object' || imports === null) return [];
  const aliases: PathAlias[] = [];
  for (const [pattern, target] of Object.entries(imports)) {
    const leaf = importTarget(target);
    if (leaf === undefined || !leaf.startsWith('./')) continue;
    const clean = leaf.slice(2);
    if (pattern.endsWith('/*') && clean.includes('*')) {
      aliases.push({ prefix: pattern.slice(0, -1), target: clean.slice(0, clean.indexOf('*')) });
    } else if (!pattern.includes('*') && !clean.includes('*')) {
      aliases.push({ prefix: pattern, target: clean, exact: true });
    }
  }
  return aliases;
}

/** Removes line and block comments outside strings, plus trailing commas, so JSONC parses. */
function stripJsonComments(text: string): string {
  let out = '';
  let inString = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] as string;
    if (inString) {
      out += char;
      if (char === '\\') out += text[++index] ?? '';
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
    } else if (char === '/' && text[index + 1] === '/') {
      while (index < text.length && text[index] !== '\n') index += 1;
      out += '\n';
    } else if (char === '/' && text[index + 1] === '*') {
      index += 2;
      while (index < text.length && !(text[index] === '*' && text[index + 1] === '/')) index += 1;
      index += 1;
    } else {
      out += char;
    }
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

function parsePackageJson(text: string): PackageManifest {
  const value = JSON.parse(text) as Record<string, unknown>;
  const record = (input: unknown): Record<string, string> =>
    typeof input === 'object' && input !== null
      ? Object.fromEntries(Object.entries(input).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
      : {};
  const strings = (input: unknown): string[] => (typeof input === 'object' && input !== null ? Object.keys(input) : []);
  const bin = value['bin'];
  return {
    ...(typeof value['name'] === 'string' ? { name: value['name'] } : {}),
    ...(typeof value['type'] === 'string' ? { type: value['type'] } : {}),
    scripts: record(value['scripts']),
    dependencies: strings(value['dependencies']),
    devDependencies: strings(value['devDependencies']),
    ...(typeof bin === 'string' ? { bin } : typeof bin === 'object' && bin !== null ? { bin: record(bin) } : {}),
    ...(typeof value['main'] === 'string' ? { main: value['main'] } : {}),
  };
}

function parsePyproject(text: string): PythonManifest {
  const name = /^\s*name\s*=\s*"([^"]+)"/m.exec(text)?.[1];
  const dependencies: string[] = [];
  const block = /\[(?:tool\.poetry\.)?dependencies\]([\s\S]*?)(?:\n\[|$)/.exec(text)?.[1];
  if (block) {
    for (const line of block.split('\n')) {
      const match = /^\s*([A-Za-z0-9_.-]+)\s*=/.exec(line);
      if (match?.[1]) dependencies.push(match[1]);
    }
  }
  const array = /dependencies\s*=\s*\[([\s\S]*?)\]/.exec(text)?.[1];
  if (array) {
    for (const match of array.matchAll(/"([A-Za-z0-9_.-]+)/g)) if (match[1]) dependencies.push(match[1]);
  }
  return { ...(name !== undefined ? { name } : {}), dependencies };
}

function parseGoMod(text: string): GoManifest {
  const module = /^\s*module\s+(\S+)/m.exec(text)?.[1];
  return module !== undefined ? { module } : {};
}

function parseCargo(text: string): CargoManifest {
  const name = /^\s*name\s*=\s*"([^"]+)"/m.exec(text)?.[1];
  const dependencies: string[] = [];
  const block = /\[(?:dev-)?dependencies\]([\s\S]*?)(?:\n\[|$)/.exec(text)?.[1];
  if (block) {
    for (const line of block.split('\n')) {
      const match = /^\s*([A-Za-z0-9_-]+)\s*=/.exec(line);
      if (match?.[1]) dependencies.push(match[1]);
    }
  }
  return { ...(name !== undefined ? { name } : {}), dependencies };
}
