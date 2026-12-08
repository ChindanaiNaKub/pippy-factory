import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { CargoManifest, GoManifest, ManifestFacts, PackageManifest, PythonManifest } from '../core/index.js';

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
