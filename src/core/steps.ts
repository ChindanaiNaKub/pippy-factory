/**
 * The five factory steps, in order. The order is the factory's contract:
 * every rule about state transitions is derived from this list.
 */
export const FACTORY_STEPS = ['brief', 'build', 'clean', 'prove', 'ship'] as const;

export type FactoryStep = (typeof FACTORY_STEPS)[number];

export interface StepDefinition {
  readonly id: FactoryStep;
  readonly title: string;
  readonly purpose: string;
}

/** What each step is for, in one sentence a person can read in under two seconds. */
export const STEP_DEFINITIONS: readonly StepDefinition[] = [
  {
    id: 'brief',
    title: 'Brief',
    purpose: 'Read the repository and lock what this project is, how it is layered and what must stay true.',
  },
  {
    id: 'build',
    title: 'Build',
    purpose: 'Guard every edit against the dependency rule, core purity and compiler escapes.',
  },
  {
    id: 'clean',
    title: 'Clean',
    purpose: 'Strip slop: duplicated helpers, hollow tests, dead exports and needless complexity.',
  },
  {
    id: 'prove',
    title: 'Prove',
    purpose: 'Run seeded simulation and every allowed state transition against the locked spec.',
  },
  {
    id: 'ship',
    title: 'Ship',
    purpose: 'Confirm an untampered spec and a readable intent check before the change leaves the factory.',
  },
];

export function stepDefinition(step: FactoryStep): StepDefinition {
  const found = STEP_DEFINITIONS.find((definition) => definition.id === step);
  if (!found) throw new Error(`unknown factory step: ${String(step)}`);
  return found;
}

export function isFactoryStep(value: unknown): value is FactoryStep {
  return typeof value === 'string' && (FACTORY_STEPS as readonly string[]).includes(value);
}
