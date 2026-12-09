import { dirname, posix } from 'node:path';

const CODE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.d.ts'];

/** Assets are imported on purpose and are not a phantom module; only code is resolved. */
const NON_CODE_EXTENSIONS = ['.json', '.css', '.scss', '.svg', '.png', '.jpg', '.webp', '.wasm', '.txt', '.yaml', '.yml', '.toml', '.md'];

export function isRelativeSpecifier(specifier: string): boolean {
  return specifier.startsWith('.');
}

/** One tsconfig `paths` mapping: a wildcard prefix rewritten to a project path. */
export interface PathAlias {
  readonly prefix: string;
  readonly target: string;
  /** Exact mappings match only the whole specifier; wildcard mappings match by prefix. */
  readonly exact?: boolean;
}

export function isCodeSpecifier(specifier: string): boolean {
  const lower = specifier.toLowerCase();
  return !NON_CODE_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/**
 * The file a specifier points at, or undefined when nothing in the project
 * matches it. Resolution is textual on purpose: the sensor runs before a
 * compiler and on repositories it does not build, so it must not need one.
 */
export function resolveSpecifier(
  fromPath: string,
  specifier: string,
  known: ReadonlySet<string>,
  aliases: readonly PathAlias[] = [],
): string | undefined {
  for (const candidate of candidatePaths(fromPath, specifier, aliases)) {
    if (known.has(candidate)) return candidate;
  }
  return undefined;
}

function candidatePaths(fromPath: string, specifier: string, aliases: readonly PathAlias[]): string[] {
  const candidates: string[] = [];
  const push = (base: string): void => {
    const clean = posix.normalize(base);
    if (clean.startsWith('..')) return;
    candidates.push(clean);
    for (const extension of CODE_EXTENSIONS) candidates.push(`${clean}${extension}`);
    for (const [from, to] of [
      ['.js', '.ts'],
      ['.js', '.tsx'],
      ['.jsx', '.tsx'],
      ['.mjs', '.ts'],
      ['.cjs', '.ts'],
    ] as const) {
      if (clean.endsWith(from)) {
        const stem = clean.slice(0, -from.length);
        candidates.push(`${stem}${to}`);
      }
    }
    for (const index of ['/index.ts', '/index.tsx', '/index.js', '/__init__.py', '/mod.rs']) candidates.push(`${clean}${index}`);
  };

  if (isRelativeSpecifier(specifier)) {
    if (specifier.startsWith('.') && !specifier.includes('/') && /^\.+[A-Za-z_]/.test(specifier)) {
      // Python: `.domain.order` means "this package, then domain/order".
      const dots = /^\.+/.exec(specifier)?.[0].length ?? 0;
      let base = dirname(fromPath);
      for (let step = 1; step < dots; step += 1) base = dirname(base);
      push(posix.join(base, specifier.slice(dots).replace(/\./g, '/')));
      return candidates;
    }
    push(posix.join(dirname(fromPath), specifier));
    return candidates;
  }

  for (const alias of aliases) {
    if (alias.exact === true) {
      if (specifier === alias.prefix) push(alias.target);
    } else if (specifier.startsWith(alias.prefix)) {
      push(`${alias.target}${specifier.slice(alias.prefix.length)}`);
    }
  }

  // Rust module paths name a path from the crate root.
  if (specifier.startsWith('crate::')) push(specifier.replace(/^crate::/, '').replace(/::/g, '/'));
  else if (specifier.includes('::')) push(specifier.replace(/::/g, '/'));
  // A bare specifier with slashes is already a project path (tsconfig baseUrl style).
  else if (specifier.includes('/')) push(specifier);
  else {
    // Python absolute imports: dotted names from the root, or from a src layout.
    const dotted = specifier.replace(/\./g, '/');
    push(dotted);
    push(`src/${dotted}`);
  }
  return candidates;
}
