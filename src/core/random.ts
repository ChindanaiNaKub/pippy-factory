/**
 * Seeded randomness for the simulator. The Core may not call Math.random, so a
 * run takes a seed and carries its own state: the same seed always draws the
 * same numbers on every machine, which is what makes a failing seed replayable.
 */
export interface Rng {
  readonly seed: number;
  readonly state: number;
}

/** FNV-1a over the seed's text, so `--seed pippy` and `--seed 42` both name a run. */
export function seedOf(seed: string | number): number {
  const text = String(seed);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function rngOf(seed: string | number): Rng {
  const value = seedOf(seed);
  return { seed: value, state: value };
}

/** mulberry32: small, fast and exactly reproducible from its 32-bit state. */
export function nextUint32(rng: Rng): { readonly value: number; readonly rng: Rng } {
  const state = (rng.state + 0x6d2b79f5) | 0;
  let mixed = Math.imul(state ^ (state >>> 15), state | 1);
  mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
  const value = (mixed ^ (mixed >>> 14)) >>> 0;
  return { value, rng: { seed: rng.seed, state } };
}

/** A number in `[0, bound)`; a bound of zero or less yields zero rather than a broken draw. */
export function nextInt(rng: Rng, bound: number): { readonly value: number; readonly rng: Rng } {
  const draw = nextUint32(rng);
  if (!Number.isInteger(bound) || bound <= 0) return { value: 0, rng: draw.rng };
  return { value: draw.value % bound, rng: draw.rng };
}
