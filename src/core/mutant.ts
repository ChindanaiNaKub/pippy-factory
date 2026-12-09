/**
 * One deliberate break in one core file. A test suite that tells the truth
 * must fail when the break lands; a suite that stays green has asserted
 * nothing about that behavior. The break is a single exact text swap, so
 * the mutant either applies cleanly or is reported as not applied.
 */
export interface Mutant {
  readonly id: string;
  readonly file: string;
  readonly find: string;
  readonly replace: string;
}

export interface MutantOutcome {
  readonly id: string;
  /** The exact text was found once in the named file. */
  readonly applied: boolean;
  /** The test command failed with the break in place. */
  readonly killed: boolean;
}

/** Breaks aimed at this factory's own core rules. A project without these files simply skips them. */
export const BUILTIN_MUTANTS: readonly Mutant[] = [
  { id: 'boundary/same-layer', file: 'src/core/boundaries.ts', find: 'imported.rank <= importer.rank', replace: 'imported.rank < importer.rank' },
  { id: 'purity/clock-pattern', file: 'src/core/purity.ts', find: '\\bDate\\.now', replace: '\\bDate\\.no' },
  { id: 'state/revision-floor', file: 'src/core/state.ts', find: 'state.revision < 0', replace: 'state.revision < -999' },
];

/** One config entry is a mutant only when all four fields are non-empty strings. */
function isMutantEntry(value: unknown): value is Mutant {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Record<string, unknown>;
  return [entry['id'], entry['file'], entry['find'], entry['replace']].every((field) => typeof field === 'string' && field.length > 0);
}

/** A project's own mutants from parsed JSON, or undefined when the shape is wrong. First entry wins per id. */
export function parseMutantConfig(value: unknown): readonly Mutant[] | undefined {
  if (!Array.isArray(value) || !value.every((entry) => isMutantEntry(entry))) return undefined;
  const seen = new Set<string>();
  return value.filter((entry) => {
    if (seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  });
}

/** The text with the one occurrence swapped, or undefined when the swap is not exact. */
export function applyMutant(text: string, mutant: Mutant): string | undefined {
  const first = text.indexOf(mutant.find);
  if (first === -1) return undefined;
  if (text.indexOf(mutant.find, first + mutant.find.length) !== -1) return undefined;
  return `${text.slice(0, first)}${mutant.replace}${text.slice(first + mutant.find.length)}`;
}
