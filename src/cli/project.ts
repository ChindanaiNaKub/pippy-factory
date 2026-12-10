import { basename, resolve } from 'node:path';
import {
  hashSpec,
  inferContext,
  initialState,
  parseSpec,
  parseSpecLock,
  parseState,
  resolveLayers,
  validateSpec,
  verifySpecLock,
  type FactorySpec,
  type FactoryState,
  type LayerModel,
  type RepoContext,
} from '../core/index.js';
import { pippyPaths, readJson, readManifests, scanProject, type PippyPaths, type ScanResult } from '../shell/index.js';

export interface ProjectState {
  readonly root: string;
  readonly scan: ScanResult;
  readonly context: RepoContext;
  readonly layers: LayerModel;
}

/**
 * The built CLI an agent config should call. It is the file running now, so a
 * linked binary, a local checkout and a global install all name themselves
 * honestly instead of guessing an install path.
 */
export function pipScript(): string {
  return resolve(process.argv[1] ?? '');
}

/** Reads the repository the way every command does, so two commands never disagree about layers. */
export function loadProject(root: string): ProjectState {
  const scan = scanProject(root);
  const manifests = readManifests(root);
  const name = manifests.packageJson?.name ?? basename(root);
  const context = inferContext(name, scan.files, manifests);
  // A profile declared in .pippy/layers.json wins; otherwise the brief facts recommend one.
  const layers = resolveLayers(readJson(pippyPaths(root).layers), scan.files).model;
  return { root, scan, context, layers };
}

export type SpecRead =
  | { readonly spec: FactorySpec; readonly digest: string }
  | { readonly error: string; readonly code: 1 | 2 };

/** The locked spec, or why this command cannot read it. The digest is the full SHA-256. */
export function readVerifiedSpec(paths: PippyPaths): SpecRead {
  const spec = parseSpec(readJson(paths.spec));
  if (spec === undefined) return { error: 'no readable .pippy/spec.json; run pippy init', code: 1 };
  const verification = verifySpecLock(spec, parseSpecLock(readJson(paths.lock)));
  if (!verification.ok) return { error: verification.reason, code: 2 };
  const problems = validateSpec(spec);
  if (problems.length > 0) return { error: `the spec weakens the factory: ${problems.join('; ')}`, code: 2 };
  return { spec, digest: hashSpec(spec) };
}

export type StateRead =
  | { readonly state: FactoryState }
  | { readonly error: string };

/** The saved factory state, or the legal state a project has before its first move. */
export function readFactoryState(paths: PippyPaths): StateRead {
  const saved = readJson(paths.state);
  if (saved === undefined) return { state: initialState() };
  const state = parseState(saved);
  return state === undefined
    ? { error: '.pippy/state.json is not a legal factory state; run pippy step restart' }
    : { state };
}
