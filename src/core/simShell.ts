import { parseState, serializeState, type FactoryState } from './state.js';

/**
 * A Shell that lives in memory, so the simulator can drive the factory without
 * touching a disk. It keeps the one property the real Shell has that matters to
 * a state machine: a write is a temporary file renamed over the old one, so a
 * crash either leaves the old bytes or the new ones, never half a state.
 */
export interface SimShell {
  /** The bytes `.pippy/state.json` would hold, or undefined before the first write. */
  readonly bytes: string | undefined;
  readonly attempts: number;
  readonly crashes: number;
}

export type ShellCrash = 'none' | 'before-rename' | 'after-rename';

export const emptyShell: SimShell = { bytes: undefined, attempts: 0, crashes: 0 };

export function persist(shell: SimShell, state: FactoryState, crash: ShellCrash = 'none'): SimShell {
  const wrote = crash !== 'before-rename';
  return {
    bytes: wrote ? serializeState(state) : shell.bytes,
    attempts: shell.attempts + 1,
    crashes: shell.crashes + (crash === 'none' ? 0 : 1),
  };
}

/** What a fresh process would read back; undefined when the file is missing or illegal. */
export function recover(shell: SimShell): FactoryState | undefined {
  if (shell.bytes === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(shell.bytes) as unknown;
  } catch {
    return undefined;
  }
  return parseState(value);
}
