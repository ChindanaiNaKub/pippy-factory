import { rankHotspots } from './hotspots.js';
import type { Finding, FindingCounts } from './findings.js';
import { refusalReasons, type GateEvidence } from './gate.js';
import type { IntentVerification } from './intent.js';
import { isComplete, type FactoryState, type StepStatus } from './state.js';
import { FACTORY_STEPS, stepDefinition } from './steps.js';

/**
 * A person holds about four things at once, so the glance card is four chunks:
 * where the factory is, what the change must keep true, where to look first and
 * what to do next. Nothing else fits, and nothing else earns a line.
 */
export const CARD_CHUNKS = 4;
/** A wide terminal still holds every chunk; a longer one is cut rather than wrapped. */
export const CARD_WIDTH = 160;
/** The watch strip is repainted in place, so it stays shorter than a card line. */
export const WATCH_WIDTH = 120;

export type CardVerdict = 'needs a look' | 'blocked' | 'clean' | 'done' | 'refuse';

export interface CardInput {
  readonly state: FactoryState;
  readonly counts: FindingCounts;
  readonly files: number;
  readonly findings: readonly Finding[];
  readonly invariants: number;
  readonly transitions: number;
  readonly specDigest: string;
  readonly intent: IntentVerification;
  readonly evidence?: GateEvidence;
  /** Open ledger decisions waiting on a person, when the caller read them. */
  readonly openDecisions?: number;
}

export type CardChunkId = 'status' | 'intent' | 'hotspots' | 'next';

export interface CardChunk {
  readonly id: CardChunkId;
  readonly text: string;
}

export interface Card {
  readonly verdict: CardVerdict;
  /** Always exactly four chunks, in reading order. */
  readonly chunks: readonly CardChunk[];
}

export interface WatchInput {
  readonly state: FactoryState;
  readonly counts: FindingCounts;
  readonly files: number;
  readonly evidence?: GateEvidence;
  /** Local wall-clock time, stamped by the shell; Core never reads a clock. */
  readonly at: string;
}

export function cardVerdict(state: FactoryState, counts: FindingCounts, evidence?: GateEvidence): CardVerdict {
  // An unread or capped tree can never be called clean: the card and the scan
  // must give the same answer for the same evidence.
  if (evidence !== undefined && refusalReasons(evidence).length > 0) return 'refuse';
  // A stopping finding still stops a project whose five steps already passed,
  // because the agent can edit after Ship and the card has to say so. Advisory
  // findings ask for a look; they never mark the card blocked.
  if (counts.blocking > 0 || state.statuses[state.step] === 'blocked') return 'blocked';
  if (counts.verdict === 'needs a look') return 'needs a look';
  return isComplete(state) ? 'done' : 'clean';
}

/** The whole 2-second view: four chunks and the verdict they add up to. */
export function glanceCard(input: CardInput): Card {
  const verdict = cardVerdict(input.state, input.counts, input.evidence);
  const chunks: readonly CardChunk[] = [
    { id: 'status', text: statusChunk(input, verdict) },
    { id: 'intent', text: intentChunk(input.intent) },
    { id: 'hotspots', text: hotspotsChunk(input.findings) },
    { id: 'next', text: nextChunk(input, verdict) },
  ];
  return { verdict, chunks };
}

/** One line that a terminal can repaint in place: step, blockers, change size and time. */
export function watchStrip(input: WatchInput): string {
  const reasons = input.evidence === undefined ? [] : refusalReasons(input.evidence);
  const complete = isComplete(input.state);
  const mark = reasons.length > 0 ? '✕' : complete ? '✓' : stepMark(input.state.statuses[input.state.step]);
  const step = reasons.length > 0 ? 'refuse' : complete ? 'shipped' : stepDefinition(input.state.step).title;
  const counts = reasons.length > 0
    ? reasons.join(' · ')
    : `${input.counts.blocking} stopping · ${input.counts.warnings} advisory`;
  return fit(`pippy watch · ${mark} ${step} · ${counts} · ${input.files} files · ${input.at}`, WATCH_WIDTH);
}

/**
 * What an agent needs to repair, at most four lines: where, which rule, the
 * one move that clears it, why it matters, what it becomes later, when that
 * lands, and the question only a person can answer. A clean change prints
 * nothing, so silence is success.
 */
export function agentDiagnostics(findings: readonly Finding[], limit = 4): string[] {
  return rankHotspots(findings, limit).map(
    (hotspot) =>
      `${hotspot.finding.path}:${hotspot.finding.line} ${hotspot.finding.rule} · ${hotspot.fix} · why: ${hotspot.why} · later: ${hotspot.later} · ${hotspot.horizon} · ask: ${hotspot.ask}`,
  );
}

function statusChunk(input: CardInput, verdict: CardVerdict): string {
  const bar = FACTORY_STEPS.map((step) => stepMark(input.state.statuses[step])).join('─');
  const where = isComplete(input.state) ? 'all five passed' : stepDefinition(input.state.step).title;
  const held = (input.openDecisions ?? 0) > 0 ? ` · ${input.openDecisions} open decision${input.openDecisions === 1 ? '' : 's'}` : '';
  return fit(
    `pippy · ${verdict} · ${bar} · ${where} · ${input.counts.blocking} stopping · ${input.counts.warnings} advisory · ${input.files} files${held}`,
    CARD_WIDTH,
  );
}

function stepMark(status: StepStatus): string {
  if (status === 'passed') return '●';
  if (status === 'active') return '◉';
  if (status === 'blocked') return '✕';
  return '○';
}

function intentChunk(intent: IntentVerification): string {
  if (intent.answer === 'yes') return fit(`Intent ✓ ${intent.prompt.statement} · confirmed`, CARD_WIDTH);
  if (intent.answer === 'no') {
    return fit(`Intent ✕ ${intent.prompt.statement} · not true yet · pippy intent --yes`, CARD_WIDTH);
  }
  return fit(`Intent ? ${intent.prompt.question} · pippy intent --yes`, CARD_WIDTH);
}

function hotspotsChunk(findings: readonly Finding[]): string {
  if (findings.length === 0) return 'Hotspots none · no boundary, invariant or slop finding to look at';
  const hotspots = rankHotspots(findings);
  const shown = hotspots
    .map((hotspot) =>
      `${hotspot.rank} ${hotspot.finding.path}:${hotspot.finding.line} ${hotspot.finding.rule}` +
      (hotspot.rank === 1 ? ` (${hotspot.horizon})` : ''),
    )
    .join(' · ');
  const rest = findings.length - hotspots.length;
  return fit(`Hotspots ${shown}${rest > 0 ? ` · +${rest} more` : ''}`, CARD_WIDTH);
}

function nextChunk(input: CardInput, verdict: CardVerdict): string {
  const lock = `${input.invariants} invariants · ${input.transitions} transitions · spec ${input.specDigest}`;
  const reasons = input.evidence === undefined ? [] : refusalReasons(input.evidence);
  if (reasons.length > 0) {
    return fit(`Next supply readable source files · ${reasons.join('; ')} · ${lock}`, CARD_WIDTH);
  }
  const top = rankHotspots(input.findings, 1)[0];
  if (top !== undefined) {
    return fit(
      `Next ${top.finding.path}:${top.finding.line} ${top.finding.rule} · ${top.fix} · ${top.ask} · ${lock}`,
      CARD_WIDTH,
    );
  }
  if (input.state.statuses[input.state.step] === 'blocked') {
    return fit(`Next pippy step retry at ${stepDefinition(input.state.step).title} · ${lock}`, CARD_WIDTH);
  }
  if (input.state.step === 'ship' && !input.intent.confirmed) {
    return fit(`Next answer the intent check · pippy intent --yes · ${lock}`, CARD_WIDTH);
  }
  if (verdict === 'done') return fit(`Next ship the change · ${lock}`, CARD_WIDTH);
  return fit(`Next pippy step pass at ${stepDefinition(input.state.step).title} · ${lock}`, CARD_WIDTH);
}

/** Keeps a chunk to one terminal row; the finding's file and line always come first. */
function fit(text: string, width: number): string {
  return text.length <= width ? text : `${text.slice(0, width - 1)}…`;
}
