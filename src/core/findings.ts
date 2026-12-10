/**
 * A finding advises by default; only a rule the effective stopping policy names
 * stops the factory. The policy, not the table's severity, decides that, so a
 * project can stop more rules by naming them and --strict can restore every
 * rule that once blocked. Severity now only records which rules blocked before
 * the advice-first default, which is what --strict restores.
 */
export type Severity = 'block' | 'warn';

export type RuleTier = 'integrity' | 'structure' | 'cognitive' | 'proof';

/** When the cost of a finding lands: now, in a debug session, on every read, or on the next change. */
export type RuleHorizon = 'breaks now' | 'costs a debug session' | 'slows every read' | 'costs the next change';

/** The rules the prover can raise, named once so its violations cannot drift from RULES. */
export const PROOF_RULES = [
  'proof/transition',
  'proof/trace',
  'proof/invariant',
  'proof/recovery',
  'proof/engine',
] as const;

export type ProofRule = (typeof PROOF_RULES)[number];

export interface RuleDefinition {
  readonly id: string;
  readonly severity: Severity;
  readonly tier: RuleTier;
  readonly title: string;
  /** One imperative line an agent can act on without reading the full sentence. */
  readonly fix: string;
  /** Why the shape costs, in one plain sentence a first reader can follow. */
  readonly why: string;
  /** What it becomes later if it is left in place. */
  readonly later: string;
  /** When that cost lands. */
  readonly horizon: RuleHorizon;
  /** The question only a person who knows the intent can answer. */
  readonly ask: string;
  /** The shape done well, as one short example. */
  readonly goodExample: string;
  /** The shape as flagged, as one short example. */
  readonly badExample: string;
}

/** The voice of one rule: the reason, the later cost, the horizon, the question and the two examples. */
export interface RuleVoice {
  readonly why: string;
  readonly later: string;
  readonly horizon: RuleHorizon;
  readonly ask: string;
  readonly goodExample: string;
  readonly badExample: string;
}

/**
 * Every rule the sensors can report and the shortest repair that clears it. The severity, the fix and the voice live here and nowhere else
 * so one place answers "which rules blocked historically?", "what do I do next?" and
 * "why does this matter?". Whether a finding stops a change is the stopping
 * policy's answer (see effectiveStoppingRules), not this table's: by default
 * only a secret in source stops, plus boundary/import when a profile is declared
 * in .pippy/layers.json, and --strict restores the severity answer.
 * Cognitive load and accumulated debt were always warn-tier style and size.
 */
export const RULES: readonly RuleDefinition[] = [
  {
    id: 'boundary/import', severity: 'block', tier: 'integrity',
    title: 'inner layer imports an outer layer',
    fix: 'move the import outward or depend on an interface you own',
    why: 'the Core depends on Shell details, so a Shell change can break logic that should stand alone',
    later: 'every Shell refactor risks Core behaviour, and Core can no longer be tested or reused without the Shell',
    horizon: 'costs the next change',
    ask: 'what does Core need here, and can Shell provide it through an interface Core owns?',
    goodExample: 'core: `findings: readonly Finding[]` in, verdict out; shell does the reading',
    badExample: 'core/order.ts: `import { readFile } from "../shell/db.js"`',
  },
  {
    id: 'purity/clock', severity: 'block', tier: 'integrity',
    title: 'Core reads the clock',
    fix: 'pass the instant in from the shell',
    why: 'a result that depends on the real clock cannot be replayed, so the same input gives a different answer each run',
    later: 'a failing test passes on retry, and nobody can say which run was right',
    horizon: 'breaks now',
    ask: 'which instant should this decision use, and who owns supplying it?',
    goodExample: '`priceAt(item, soldAt)` with soldAt passed in by the caller',
    badExample: '`const soldAt = new Date()` inside the pricing function',
  },
  {
    id: 'purity/random', severity: 'block', tier: 'integrity',
    title: 'Core uses unseeded randomness',
    fix: 'take a seeded source as an argument',
    why: 'unseeded randomness cannot be reproduced, so a failure cannot be replayed to be understood',
    later: 'the bug report says "sometimes", and the trail to reproduce it is gone',
    horizon: 'breaks now',
    ask: 'does this choice need real randomness, or a seeded source a test can replay?',
    goodExample: '`pick(seed, items)` derives the choice from the given seed',
    badExample: '`items[Math.floor(Math.random() * items.length)]` in Core',
  },
  {
    id: 'purity/io', severity: 'block', tier: 'integrity',
    title: 'Core touches the world',
    fix: 'move the call to the shell and pass its result in',
    why: 'Core that reads files or the network cannot run without the world attached, so its logic cannot be tested alone',
    later: 'tests need real files and network, and run differently on every machine',
    horizon: 'costs a debug session',
    ask: 'what result does Core need from outside, and can Shell fetch it first?',
    goodExample: 'shell reads the file; Core receives the text as an argument',
    badExample: 'Core calls `readFileSync` deep inside a decision function',
  },
  {
    id: 'purity/db', severity: 'block', tier: 'integrity',
    title: 'Core reaches a database or browser store',
    fix: 'call it through a repository the shell implements',
    why: 'storage details leak into decisions, so the decision cannot be checked without a real store',
    later: 'swapping the store means rewriting logic, and tests need a database to run',
    horizon: 'costs a debug session',
    ask: 'what question is Core asking the store, and what answer shape does it really need?',
    goodExample: 'Core asks a `Repository` interface; Shell implements it over the database',
    badExample: 'Core builds a SQL query string inside a pricing function',
  },
  {
    id: 'escape/as-any', severity: 'block', tier: 'integrity',
    title: 'cast silences the compiler',
    fix: 'narrow the type instead of casting',
    why: 'a cast tells the compiler to stop checking, so a wrong shape passes until it fails at runtime far from here',
    later: 'the value is not what the type promises, and the crash names neither the cast nor the data',
    horizon: 'costs a debug session',
    ask: 'what shape do you actually expect, and what check would prove it?',
    goodExample: '`if (isFinding(value)) { use(value) }` narrows to the real shape',
    badExample: '`const f = value as Finding` with no check at all',
  },
  {
    id: 'escape/ts-ignore', severity: 'block', tier: 'integrity',
    title: 'compiler error suppressed',
    fix: 'fix the error the comment hides',
    why: 'the suppression hides a real mismatch between the code and the types, and the compiler can no longer warn anyone',
    later: 'the hidden error becomes a runtime failure in the exact place the comment stopped you looking',
    horizon: 'costs a debug session',
    ask: 'what error is being hidden, and is the code or the type the one that is wrong?',
    goodExample: 'fix the call site so the types agree, no comment needed',
    badExample: '`// @ts-ignore` above a call with the wrong argument shape',
  },
  {
    id: 'escape/type-ignore', severity: 'block', tier: 'integrity',
    title: 'type checker suppressed',
    fix: 'fix the error the comment hides',
    why: 'the suppression switches off the type checker for that line, so a wrong shape is discovered by users instead',
    later: 'a contributor trusts the types, and the untyped value breaks their code three calls later',
    horizon: 'costs a debug session',
    ask: 'what would the checker complain about here, and who is right?',
    goodExample: 'type the value properly so the checker accepts it as-is',
    badExample: '`# type: ignore` left over a call the checker was right to refuse',
  },
  {
    id: 'escape/non-exhaustive-switch', severity: 'warn', tier: 'structure',
    title: 'switch has no default',
    fix: 'add a default that names the unhandled case',
    why: 'a new case added to the type silently does nothing here, with no error anywhere',
    later: 'someone adds a status and the feature quietly ignores it, and the missing work looks like a data problem',
    horizon: 'breaks now',
    ask: 'what should happen for a case this switch does not name yet?',
    goodExample: 'default throws naming the unhandled value, so new cases fail loudly',
    badExample: 'switch over status with no default; a new status falls through silently',
  },
  {
    id: 'cognition/nesting', severity: 'warn', tier: 'cognitive',
    title: 'nested too deep',
    fix: 'return early to flatten the nesting',
    why: 'a reader must hold every outer condition in mind to reach the inner line, and the happy path is buried',
    later: 'the next contributor adds one more level instead of restructuring, and the function becomes unreadable',
    horizon: 'slows every read',
    ask: 'what is the normal path here, and which guards could return early?',
    goodExample: 'guard clauses first, then the real work at one level of nesting',
    badExample: 'four nested `if` blocks around the one line that matters',
  },
  {
    id: 'cognition/compound-condition', severity: 'warn', tier: 'cognitive',
    title: 'unnamed compound condition',
    fix: 'name the condition in a predicate',
    why: 'several tests joined inline hide which combination the code is really waiting for',
    later: 'a reader argues about one clause without seeing the whole, and changes the wrong one',
    horizon: 'slows every read',
    ask: 'what single idea do these clauses add up to, in words?',
    goodExample: '`const isShippedAndPaid = order.shipped && order.paid`',
    badExample: '`if (a && b && c && d)` with no name for the combination',
  },
  {
    id: 'cognition/deep-inheritance', severity: 'warn', tier: 'cognitive',
    title: 'inheritance too deep',
    fix: 'use composition instead of another subclass',
    why: 'behaviour spread over many parent classes cannot be read in one place, so nobody knows what really runs',
    later: 'a change to a grandparent silently alters every descendant, and debugging means climbing the whole tree',
    horizon: 'costs the next change',
    ask: 'what behaviour is really being reused, and can it be a composed part instead?',
    goodExample: 'a class holding a `Logger` it delegates to',
    badExample: '`class C extends B extends A extends Base` to reuse one method',
  },
  {
    id: 'structure/shallow-wrapper', severity: 'warn', tier: 'cognitive',
    title: 'wrapper adds nothing',
    fix: 'inline the wrapper and call the real function',
    why: 'a pass-through layer costs a reader a hop and gives no place where a decision is made',
    later: 'wrappers pile up, and the real function hides behind a trail of names that all look alike',
    horizon: 'costs the next change',
    ask: 'what does this layer decide or translate? If nothing, why does it exist?',
    goodExample: 'call the real function directly; add a wrapper when it adapts or guards',
    badExample: '`export const load = (p) => readFile(p)` and nothing more',
  },
  {
    id: 'integrity/phantom-import', severity: 'block', tier: 'integrity',
    title: 'import points at nothing',
    fix: 'remove the import or add the module',
    why: 'the code claims a dependency that does not exist, so it cannot run as written',
    later: 'the build fails on a clean machine, or resolvers silently load a different module than the author meant',
    horizon: 'breaks now',
    ask: 'was this module meant to exist, or is the import leftover from an earlier shape?',
    goodExample: 'every import resolves to a file that is really there',
    badExample: '`import { price } from "./pricing.js"` with no pricing module',
  },
  {
    id: 'integrity/swallowed-error', severity: 'block', tier: 'integrity',
    title: 'error swallowed',
    fix: 'rethrow the error with context or handle it',
    why: 'the failure disappears, so the caller believes the work succeeded',
    later: 'a missing row turns up three calls away, with no trail back to the real cause',
    horizon: 'costs a debug session',
    ask: 'who should find out when this fails, and how will they know?',
    goodExample: 'catch, add context, and rethrow: `save failed for order 7: ...`',
    badExample: '`try { await save() } catch {}` with an empty handler',
  },
  {
    id: 'integrity/stub', severity: 'block', tier: 'integrity',
    title: 'stub left in runtime code',
    fix: 'implement the path or remove it',
    why: 'placeholder code in a real path pretends the work is done, so callers build on behaviour that is not there',
    later: 'a user meets the placeholder in production, or a feature ships that silently does nothing',
    horizon: 'breaks now',
    ask: 'is this path meant to work today? If not, who is allowed to reach it?',
    goodExample: 'the function does the work, or the path is removed until it does',
    badExample: '`return []; // TODO: implement` on a path users already reach',
  },
  {
    id: 'integrity/secret', severity: 'block', tier: 'integrity',
    title: 'secret in source',
    fix: 'read the secret from the environment and revoke this value',
    why: 'anyone who can read the source owns the secret, and source outlives every rotation of the value',
    later: 'the value is in history and backups; changing it later does not unshare it',
    horizon: 'breaks now',
    ask: 'how did this value get here, and who else has already seen this copy?',
    goodExample: '`process.env.API_KEY` read at the shell, revoked if ever committed',
    badExample: '`const key = "sk-live-..."` written into a source file',
  },
  {
    id: 'hook/bypass', severity: 'block', tier: 'integrity',
    title: 'command bypasses a git hook',
    fix: 'run the command without the bypass and let the hook check the change',
    why: 'the bypass switches off the check that would have read this change, so a failing hook never reaches anyone',
    later: 'the unchecked change lands, and the failure it would have named surfaces in review, in CI, or in production',
    horizon: 'breaks now',
    ask: 'is there a reason this change must skip its hook, and who agreed to that skip?',
    goodExample: '`git commit -m "fix the leak"` with the pre-commit hook running',
    badExample: '`git commit --no-verify -m "fix the leak"` skips the hook entirely',
  },
  {
    id: 'test/hollow', severity: 'block', tier: 'proof',
    title: 'test asserts nothing',
    fix: 'assert the outcome the brief promised',
    why: 'a test with no assertion passes whatever the code does, so green means nothing',
    later: 'a regression ships under a passing suite, and the team trusts a test that never checked anything',
    horizon: 'costs a debug session',
    ask: 'what outcome would prove this test is watching the right thing?',
    goodExample: '`assert.equal(price(item), 42)` for the promised total',
    badExample: 'call the function and assert nothing about the result',
  },
  {
    id: 'test/focused', severity: 'block', tier: 'proof',
    title: 'only or skip left in a test',
    fix: 'remove .only or .skip',
    why: 'a focused test quietly stops the rest of the suite from running, or a skipped test stops watching its behaviour',
    later: 'the suite is green while most of it never ran, and a breakage is found by users',
    horizon: 'costs a debug session',
    ask: 'was this narrowed to debug one case? What turns the whole suite back on?',
    goodExample: 'all tests run; narrow locally during debugging, then restore',
    badExample: '`it.only(...)` committed, silently skipping every other test',
  },
  {
    id: 'test/deleted', severity: 'block', tier: 'proof',
    title: 'test file deleted',
    fix: 'restore the test file or say what now covers it',
    why: 'the behaviour this file watched is now watched by nothing, and the deletion may be the only sign',
    later: 'the covered behaviour breaks with no failing test to point at the change that caused it',
    horizon: 'costs a debug session',
    ask: 'what covered this behaviour before, and what covers it now?',
    goodExample: 'the file is rewritten or replaced by coverage of the same behaviour',
    badExample: 'a test file removed in a change that never mentions it',
  },
  {
    id: 'test/weakened', severity: 'block', tier: 'proof',
    title: 'assertions removed from a test',
    fix: 'restore the removed assertions',
    why: 'removing assertions lowers what the test can catch while keeping its reassuring name',
    later: 'the test keeps passing as the code drifts, and nobody notices the promise was quietly dropped',
    horizon: 'costs a debug session',
    ask: 'which behaviour stopped being checked here, and was that a decision or a convenience?',
    goodExample: 'assertions change because the promised behaviour changed on purpose',
    badExample: 'three assertions deleted so a changed result passes again',
  },
  {
    id: 'spec/tampered', severity: 'block', tier: 'proof',
    title: 'locked spec changed',
    fix: 'review the edit, then run pippy spec lock',
    why: 'the locked spec is the agreed statement of what must stay true; editing it without review rewrites the agreement',
    later: 'the factory proves the change against rules nobody actually approved',
    horizon: 'breaks now',
    ask: 'who agreed to this spec change, and where is that agreement recorded?',
    goodExample: 'review the diff, then `pippy spec lock` records the new agreement',
    badExample: 'edit the locked spec by hand so the checks pass again',
  },
  {
    id: 'proof/transition', severity: 'block', tier: 'proof',
    title: 'the spec and the engine allow different moves',
    fix: 'align the engine and the locked spec',
    why: 'two sources of truth for the same moves means the proof and the factory can disagree about what is legal',
    later: 'a move the engine allows is refused by the spec, or the reverse, and every surface argues differently',
    horizon: 'breaks now',
    ask: 'which side is wrong about this move, the locked spec or the engine?',
    goodExample: 'one transition table, read by both the spec and the engine',
    badExample: 'a transition added to the engine that the locked spec never agreed to',
  },
  {
    id: 'proof/trace', severity: 'block', tier: 'proof',
    title: 'a recorded move is not one the spec allows',
    fix: 'run pippy step restart, then replay the moves',
    why: 'the record claims the factory moved in a way its own rules forbid, so the history cannot be trusted',
    later: 'every later proof replays a run that should never have happened',
    horizon: 'breaks now',
    ask: 'which recorded move broke the rules, and what should the run have done instead?',
    goodExample: 'restart the step and replay only moves the spec allows',
    badExample: 'leave the illegal move in the trace and prove on top of it',
  },
  {
    id: 'proof/invariant', severity: 'block', tier: 'proof',
    title: 'a simulated state broke an invariant',
    fix: 'fix the move, then replay the failing seed',
    why: 'an invariant is a promise that must hold in every reachable state; one break means the promise is false',
    later: 'the breaking state arrives in real use, where there is no seed to replay',
    horizon: 'breaks now',
    ask: 'what promise did this state break, and which move let it happen?',
    goodExample: 'fix the move, then replay the failing seed until it clears',
    badExample: 'note the broken invariant and ship the move anyway',
  },
  {
    id: 'proof/recovery', severity: 'block', tier: 'proof',
    title: 'the saved state file holds no legal state',
    fix: 'run pippy step restart',
    why: 'the factory rebuilds its position from saved state; an illegal state there means every reading after it is suspect',
    later: 'steps are reported from a state that was never reachable, and proofs replay fiction',
    horizon: 'breaks now',
    ask: 'how did an unreachable state get saved, and is anything else in the file trustworthy?',
    goodExample: 'restart the step to a legal state, then replay the record',
    badExample: 'keep reading the illegal state as if it were a real position',
  },
  {
    id: 'proof/engine', severity: 'block', tier: 'proof',
    title: 'the engine rejects a recorded action',
    fix: 'fix the action the engine rejects',
    why: 'the engine is the referee for every move; a recorded action it rejects means the record and the rules disagree',
    later: 'the factory cannot replay its own history, so no proof built on it means anything',
    horizon: 'breaks now',
    ask: 'is the recorded action wrong, or has the engine forgotten a legal move?',
    goodExample: 'correct the action, or teach the engine the move the spec allows',
    badExample: 'skip the rejected action silently during replay',
  },
  {
    id: 'debt/function-length', severity: 'warn', tier: 'structure',
    title: 'function over 40 lines',
    fix: 'split the function into named steps',
    why: 'a reader cannot hold a long function in mind at once, so the steps inside it stay hidden',
    later: 'every new branch lands in the same function, and one change risks breaking unrelated behaviour in it',
    horizon: 'slows every read',
    ask: 'what are the named steps inside this function, and which of them could stand alone?',
    goodExample: '`checkout` calls `charge`, then `reserve`, then `notify`',
    badExample: '`checkout` is 90 lines holding charging, reserving and notifying together',
  },
  {
    id: 'debt/file-length', severity: 'warn', tier: 'structure',
    title: 'file over 300 lines',
    fix: 'split the file by the responsibility each part carries',
    why: 'a file past one screenful hides its own shape, so a reader cannot tell where one job ends and the next begins',
    later: 'unrelated changes keep landing in the same file and collide, review by review',
    horizon: 'slows every read',
    ask: 'what jobs does this file do, and which one could move out first?',
    goodExample: 'one module per job, each short enough to read whole',
    badExample: 'orders, pricing and emails all living in one 500-line file',
  },
  {
    id: 'debt/repeated-block', severity: 'warn', tier: 'structure',
    title: 'six-line block repeated',
    fix: 'extract the repeated block into one named helper',
    why: 'the same steps written twice must be kept in step by hand, and copies written by hand drift apart',
    later: 'a fix lands in one copy and the other keeps the bug, or the copies quietly stop agreeing',
    horizon: 'costs the next change',
    ask: 'what do these copies do together, and what name would the shared step carry?',
    goodExample: '`assertShipped(order)` called from both paths instead of copied lines',
    badExample: 'the same six validation lines copied into two functions',
  },
  {
    id: 'debt/magic-number', severity: 'warn', tier: 'structure',
    title: 'magic number',
    fix: 'name the number for what it stands for',
    why: 'a bare number gives the reader nothing to check it against, so what it means has to be guessed',
    later: 'the number changes in one place while the matching value elsewhere is missed, or it is copied where it means something else',
    horizon: 'slows every read',
    ask: 'what does this number stand for, and where should its name live?',
    goodExample: '`MAX_RETRIES = 3` named once and used by name',
    badExample: '`setTimeout(fn, 30000)` with no name for the wait',
  },
  {
    id: 'debt/hub-module', severity: 'warn', tier: 'structure',
    title: 'module many files import',
    fix: 'split the hub so each importer takes only the part it uses',
    why: 'when many files depend on one module, a single change there can break every importer at once',
    later: 'nobody dares touch the hub, so unrelated jobs pile into it and it grows more central still',
    horizon: 'costs the next change',
    ask: 'what do all these importers really share, and what could each take separately?',
    goodExample: 'small modules per job, so a pricing change reaches only pricing',
    badExample: 'one `utils` module imported by forty files for twelve unrelated jobs',
  },
  {
    id: 'debt/untested-module', severity: 'warn', tier: 'structure',
    title: 'changed module has no test beside it',
    fix: 'add a test beside the module or say what covers it',
    why: 'a module with no test beside it can break and nothing fails, so the breakage is found by people using it',
    later: 'each change to it is a surprise risk, and refactoring it means watching every call by hand',
    horizon: 'costs a debug session',
    ask: 'what behaviour of this module would you want a failing test to name?',
    goodExample: '`pricing.ts` beside `pricing.test.ts` asserting the promised totals',
    badExample: '`pricing.ts` changed with no test file naming pricing at all',
  },
];

export interface Finding {
  readonly rule: string;
  readonly severity: Severity;
  readonly path: string;
  readonly line: number;
  /** One plain sentence naming what is wrong and where to move it, for a person and an agent. */
  readonly message: string;
}

export function ruleSeverity(rule: string): Severity {
  const definition = RULES.find((candidate) => candidate.id === rule);
  if (definition === undefined) throw new Error(`unknown rule: ${rule}`);
  return definition.severity;
}

/** The rule's repair in one line; an unknown rule still asks for a fix rather than hiding the finding. */
export function ruleFix(rule: string): string {
  return RULES.find((candidate) => candidate.id === rule)?.fix ?? 'fix the finding before the next step';
}

const UNKNOWN_VOICE: RuleVoice = {
  why: 'this shape usually costs more than it saves',
  later: 'a reader meets it without knowing why it is there',
  horizon: 'costs the next change',
  ask: 'why is this shape here, and what would break if it changed?',
  goodExample: 'name the intent in code a reader can check',
  badExample: 'leave the shape unexplained for the next reader',
};

/** The voice of one rule; an unknown rule still explains itself rather than hiding the finding. */
export function ruleVoice(rule: string): RuleVoice {
  const definition = RULES.find((candidate) => candidate.id === rule);
  if (definition === undefined) return UNKNOWN_VOICE;
  return {
    why: definition.why,
    later: definition.later,
    horizon: definition.horizon,
    ask: definition.ask,
    goodExample: definition.goodExample,
    badExample: definition.badExample,
  };
}

/** One rule made teachable: its voice plus the title, severity and fix a person needs to judge it. */
export interface RuleExplanation {
  readonly id: string;
  readonly title: string;
  readonly severity: Severity;
  readonly tier: RuleTier;
  readonly fix: string;
  readonly why: string;
  readonly later: string;
  readonly horizon: RuleHorizon;
  readonly ask: string;
  readonly goodExample: string;
  readonly badExample: string;
}

/** The explanation of one rule from the one table; an unknown id has no explanation to invent. */
export function ruleExplanation(rule: string): RuleExplanation | undefined {
  const definition = RULES.find((candidate) => candidate.id === rule);
  if (definition === undefined) return undefined;
  return {
    id: definition.id,
    title: definition.title,
    severity: definition.severity,
    tier: definition.tier,
    fix: definition.fix,
    why: definition.why,
    later: definition.later,
    horizon: definition.horizon,
    ask: definition.ask,
    goodExample: definition.goodExample,
    badExample: definition.badExample,
  };
}

/**
 * The sections every surface prints for one rule, in the order a reader learns
 * to judge it: the bad shape, why it hurts, what it costs later, the good shape,
 * then the question only a person can answer. One formatter serves the CLI and
 * the MCP prompt, so neither can drift from the table the card reads.
 */
export function formatRuleExplanation(explanation: RuleExplanation): readonly string[] {
  return [
    `pippy explain ${explanation.id} · ${explanation.title} · ${explanation.severity} · ${explanation.tier}`,
    `  Bad example: ${explanation.badExample}`,
    `  Why it hurts: ${explanation.why}`,
    `  What it costs later: ${explanation.later} (${explanation.horizon})`,
    `  Good example: ${explanation.goodExample}`,
    `  Ask: ${explanation.ask}`,
    `  Fix: ${explanation.fix}`,
  ];
}

export function finding(rule: string, path: string, line: number, message: string): Finding {
  return { rule, severity: ruleSeverity(rule), path, line, message };
}

export type FindingVerdict = 'clean' | 'needs a look' | 'blocked';

export interface FindingCounts {
  /** Findings whose rule the stopping policy names; these stop the move. */
  readonly blocking: number;
  /** Every other finding: advice to consider, never a refusal by itself. */
  readonly warnings: number;
  readonly verdict: FindingVerdict;
}

/** The one rule that stops a change when a project names no policy of its own. */
export const DEFAULT_STOPPING_RULES: readonly string[] = ['integrity/secret'];

/** Every rule that blocked before the advice-first default; what --strict restores. */
export const STRICT_STOPPING_RULES: readonly string[] = RULES.filter((rule) => rule.severity === 'block').map((rule) => rule.id);

/**
 * The stopping list a `.pippy/review.json` value declares: `{ stops: [...] }`
 * or a bare array of rule ids. Unknown ids are dropped rather than trusted,
 * duplicates collapse, and anything else is undefined so the caller falls
 * back to the default instead of stopping on a guess.
 */
export function parseStoppingRules(value: unknown): readonly string[] | undefined {
  const list = Array.isArray(value)
    ? value
    : typeof value === 'object' && value !== null && Array.isArray((value as { stops?: unknown }).stops)
      ? ((value as { stops: unknown[] }).stops)
      : undefined;
  if (list === undefined) return undefined;
  const known = new Set(RULES.map((rule) => rule.id));
  const stops: string[] = [];
  for (const entry of list) {
    if (typeof entry === 'string' && known.has(entry) && !stops.includes(entry)) stops.push(entry);
  }
  return stops;
}

/** The stopping set in force: --strict wins, then the project's list, then the secret-only default. */
export function effectiveStoppingRules(reviewValue: unknown, strict = false): readonly string[] {
  if (strict) return STRICT_STOPPING_RULES;
  return parseStoppingRules(reviewValue) ?? DEFAULT_STOPPING_RULES;
}

/** Whether one finding's rule stops the factory under a stopping policy. */
export function isStoppingRule(rule: string, stops: readonly string[] = DEFAULT_STOPPING_RULES): boolean {
  return stops.includes(rule);
}

export function countFindings(
  findings: readonly Finding[],
  stops: readonly string[] = DEFAULT_STOPPING_RULES,
): FindingCounts {
  const blocking = findings.filter((entry) => isStoppingRule(entry.rule, stops)).length;
  // Advice from a rule that once blocked asks for a look; a warn-tier rule
  // alone still reads clean, exactly as it did before the stance changed.
  const advised = findings.some((entry) => entry.severity === 'block' && !isStoppingRule(entry.rule, stops));
  const verdict: FindingVerdict = blocking > 0 ? 'blocked' : advised ? 'needs a look' : 'clean';
  return { blocking, warnings: findings.length - blocking, verdict };
}

export function sortFindings(findings: readonly Finding[]): Finding[] {
  return [...findings].sort(
    (left, right) =>
      (left.severity === right.severity ? 0 : left.severity === 'block' ? -1 : 1) ||
      left.path.localeCompare(right.path) ||
      left.line - right.line ||
      left.rule.localeCompare(right.rule),
  );
}

export function dedupeFindings(findings: readonly Finding[]): Finding[] {
  const seen = new Set<string>();
  const kept: Finding[] = [];
  for (const entry of findings) {
    const key = `${entry.rule}\u0000${entry.path}\u0000${entry.line}\u0000${entry.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(entry);
  }
  return kept;
}
