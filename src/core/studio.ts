import { decideAdvance, type AdvanceGates } from './advance.js';
import { shortDigest } from './canonical.js';
import { countFindings, DEFAULT_STOPPING_RULES, type Finding } from './findings.js';
import type { IntentVerification } from './intent.js';
import { STATE_INVARIANTS, FACTORY_ACTIONS, type FactoryAction, type FactoryState, type StepStatus } from './state.js';
import { FACTORY_STEPS, stepDefinition, type FactoryStep } from './steps.js';
import type { OpenDecision } from './review.js';
import type { TraceMove } from './trace.js';

/** The proof facts the page needs, already read from a proof the CLI can run. */
export interface StudioProofView {
  readonly verdict: 'pass' | 'blocked' | 'error';
  readonly invariants: number;
  readonly transitions: { readonly declared: number; readonly covered: number };
  readonly states: number;
  readonly runs: number;
  readonly seed: string;
  readonly digest: string;
}

export interface StudioStepView {
  readonly id: FactoryStep;
  readonly title: string;
  readonly status: StepStatus;
  readonly index: number;
  readonly total: number;
}

/** Everything the page draws, derived from facts the other surfaces already read. */
export interface StudioView {
  readonly verdict: 'clean' | 'needs a look' | 'blocked';
  readonly complete: boolean;
  readonly step: StudioStepView;
  readonly revision: number;
  readonly files: number;
  readonly spec: string;
  readonly machine: readonly StudioStepView[];
  readonly allowedActions: readonly FactoryAction[];
  readonly change: {
    readonly blocking: number;
    readonly warnings: number;
    readonly findings: readonly Finding[];
    readonly stops: readonly string[];
  };
  readonly proof: StudioProofView;
  readonly trace: {
    readonly moves: readonly TraceMove[];
    readonly last: TraceMove | undefined;
  };
  readonly intent: IntentVerification;
  /** Findings still waiting on a person's ledger decision, with the latest word on each. */
  readonly decisions: readonly OpenDecision[];
}

export interface StudioInputs {
  readonly state: FactoryState;
  readonly gates: AdvanceGates;
  readonly findings: readonly Finding[];
  readonly files: number;
  readonly intent: IntentVerification;
  readonly proof: StudioProofView;
  readonly trace: readonly TraceMove[];
  /** The full spec digest; the view keeps only its short form for display. */
  readonly digest: string;
  /** The stopping policy in force; findings outside it advise instead of blocking. */
  readonly stops?: readonly string[];
  /** Open ledger decisions, when the caller read the scan facts. */
  readonly decisions?: readonly OpenDecision[];
}

const STATUS_MARKERS: Readonly<Record<StepStatus, string>> = {
  passed: '●',
  active: '◉',
  blocked: '✕',
  pending: '○',
};

/**
 * The studio view is a pure projection of the same facts the card, the scan and
 * the proof already compute. The allowed moves come from decideAdvance() itself,
 * so the page cannot offer a move the terminal would refuse. No I/O, clock or
 * randomness: the shell reads the world and hands the result in.
 */
export function studioView(input: StudioInputs): StudioView {
  const counts = countFindings(input.findings, input.stops ?? DEFAULT_STOPPING_RULES);
  const machine = FACTORY_STEPS.map((id, index) => ({
    id,
    title: stepDefinition(id).title,
    status: input.state.statuses[id],
    index,
    total: FACTORY_STEPS.length,
  }));
  const allowedActions = FACTORY_ACTIONS.filter((action) => decideAdvance(input.state, action, input.gates).ok);
  const current: StudioStepView = {
    id: input.state.step,
    title: stepDefinition(input.state.step).title,
    status: input.state.statuses[input.state.step],
    index: FACTORY_STEPS.indexOf(input.state.step),
    total: FACTORY_STEPS.length,
  };

  return {
    verdict: counts.verdict,
    complete: machine.every((node) => node.status === 'passed'),
    step: current,
    revision: input.state.revision,
    files: input.files,
    spec: shortDigest(input.digest),
    machine,
    allowedActions,
    change: { blocking: counts.blocking, warnings: counts.warnings, findings: input.findings, stops: input.stops ?? DEFAULT_STOPPING_RULES },
    proof: input.proof,
    trace: { moves: input.trace, last: input.trace.at(-1) },
    intent: input.intent,
    decisions: input.decisions ?? [],
  };
}

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

const STYLES = `
:root { color-scheme: light dark; --fg: #1b1f27; --muted: #626b7a; --line: #d5dae2; --panel: #f7f8fb; --ok: #0a7b4a; --bad: #b42318; --accent: #3457d5; }
@media (prefers-color-scheme: dark) { :root { --fg: #e8ecf4; --muted: #9aa5b8; --line: #333b49; --panel: #1b2029; --ok: #4ade80; --bad: #f87171; --accent: #8fa6ff; } }
* { box-sizing: border-box; }
body { margin: 0 auto; padding: 24px; max-width: 1040px; font: 14px/1.5 system-ui, sans-serif; color: var(--fg); background: var(--panel); }
h1 { margin: 0 0 4px; font-size: 20px; }
h2 { margin: 0 0 12px; font-size: 12px; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); }
code { font: 12px/1.4 ui-monospace, monospace; }
a { color: var(--accent); }
.muted { color: var(--muted); }
.ok { color: var(--ok); }
.bad { color: var(--bad); }
.head { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; padding-bottom: 16px; border-bottom: 1px solid var(--line); }
.badge { padding: 3px 10px; border-radius: 14px; font-size: 12px; font-weight: 600; border: 1px solid currentColor; }
.grid { display: grid; grid-template-columns: minmax(220px, 1fr) 2fr; gap: 16px; margin-top: 16px; }
.panel { background: transparent; border: 1px solid var(--line); border-radius: 10px; padding: 16px; }
.panel.machine { grid-column: 1; grid-row: 1 / span 2; }
.panel.change, .panel.proof { grid-column: 2; }
.panel.trace, .panel.decisions { grid-column: 1 / -1; }
.steps, .findings { list-style: none; margin: 0; padding: 0; }
.steps li { display: flex; gap: 10px; align-items: baseline; padding: 5px 0; border-bottom: 1px solid var(--line); }
.steps li:last-child { border-bottom: 0; }
.steps li.current { font-weight: 600; }
.steps li .muted { margin-left: auto; font-size: 12px; }
.findings li { display: grid; grid-template-columns: auto 1fr; gap: 10px; align-items: start; padding: 6px 0; border-bottom: 1px solid var(--line); }
.findings li:last-child { border-bottom: 0; }
.fl { display: flex; flex-wrap: wrap; gap: 8px; }
.fl code { white-space: nowrap; }
.fm { margin-top: 2px; font-size: 12px; }
.dot { width: 16px; text-align: center; }
.dot.passed { color: var(--ok); }
.dot.active { color: var(--accent); }
.dot.blocked { color: var(--bad); }
.badge.block { color: var(--bad); font-size: 11px; padding: 1px 6px; border-radius: 8px; }
.badge.warn { color: var(--muted); font-size: 11px; padding: 1px 6px; border-radius: 8px; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; }
.chip { border: 1px solid var(--ok); color: var(--ok); border-radius: 14px; padding: 2px 10px; font: 11px ui-monospace, monospace; }
.chip.off { border-color: var(--line); color: var(--muted); }
.foot { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--line); }
`;

function panel(title: string, body: string, placement = ''): string {
  const className = placement === '' ? 'panel' : `panel ${placement}`;
  return `<section class="${className}"><h2>${escapeHtml(title)}</h2>${body}</section>`;
}

function machinePanel(view: StudioView): string {
  const rows = view.machine
    .map((node) => {
      const current = node.id === view.step.id ? ' class="current"' : '';
      return `<li${current}><span class="dot ${node.status}">${STATUS_MARKERS[node.status]}</span><span>${escapeHtml(node.title)}</span><span class="muted">${node.status}</span></li>`;
    })
    .join('');
  const moves = view.allowedActions.map((action) => `<code>${escapeHtml(action)}</code>`).join(' ');
  return panel('Machine', `<ol class="steps">${rows}</ol><p class="muted">Allowed now: ${moves || 'none'}</p>`, 'machine');
}

function changePanel(view: StudioView): string {
  if (view.change.findings.length === 0) {
    return panel('Change', `<p class="ok">clean · ${view.files} files</p>`);
  }
  const shown = view.change.findings.slice(0, 12);
  const rows = shown
    .map(
      (entry) =>
        `<li><span class="badge ${view.change.stops.includes(entry.rule) ? 'block' : 'warn'}">${view.change.stops.includes(entry.rule) ? 'stops' : 'advice'}</span><div><div class="fl"><code>${escapeHtml(entry.path)}:${entry.line}</code><strong>${escapeHtml(entry.rule)}</strong></div><div class="muted fm">${escapeHtml(entry.message)}</div></div></li>`,
    )
    .join('');
  const head = `<p>${view.change.blocking} stopping · ${view.change.warnings} advisory · ${view.files} files</p>`;
  const rest = view.change.findings.length > shown.length ? `<p class="muted">+${view.change.findings.length - shown.length} more · pippy scan --json</p>` : '';
  return panel('Change', `${head}<ul class="findings">${rows}</ul>${rest}`, 'change');
}

function decisionsPanel(view: StudioView): string {
  if (view.decisions.length === 0) {
    return panel('Decisions', '<p class="muted">no open decisions · decide one with <code>pippy review</code></p>', 'decisions');
  }
  const rows = view.decisions
    .map((decision) => {
      const state = decision.decision === 'ask' ? `asked${decision.reason === '' ? '' : `: ${decision.reason}`}` : 'undecided';
      return `<li><span class="dot active">?</span><div><div class="fl"><code>${escapeHtml(decision.finding.path)}:${decision.finding.line}</code><strong>${escapeHtml(decision.finding.rule)}</strong></div><div class="muted fm">${escapeHtml(decision.finding.message)} · ${escapeHtml(state)} · decide with <code>pippy review</code></div></div></li>`;
    })
    .join('');
  return panel('Decisions', `<p>${view.decisions.length} open · a person decides with <code>pippy review --accept|--fixed|--ask &lt;n&gt; --reason "…"</code></p><ul class="findings">${rows}</ul>`, 'decisions');
}

function proofPanel(view: StudioView): string {
  const on = view.proof.verdict === 'pass';
  const chips = STATE_INVARIANTS.map((invariant) => `<span class="chip${on ? '' : ' off'}">${escapeHtml(invariant.id)}</span>`).join('');
  const line = `${view.proof.invariants} invariants · ${view.proof.transitions.covered}/${view.proof.transitions.declared} transitions · ${view.proof.runs} seeds · ${view.proof.states} states · spec ${escapeHtml(view.proof.digest)}`;
  const result = `<span class="${on ? 'ok' : 'bad'}">${escapeHtml(view.proof.verdict)}</span>`;
  return panel('Proof', `<p>${line} · ${result}</p><div class="chips">${chips}</div>`, 'proof');
}

function tracePanel(view: StudioView): string {
  const last = view.trace.last;
  const label = last === undefined ? 'no recorded moves' : `rev ${last.revision} · ${last.step} ${last.action} to ${last.to}`;
  const head = `<p><span class="ok">${view.trace.moves.length}</span> moves · <span class="muted">${escapeHtml(label)}</span></p>`;
  return panel('Trace', `${head}<p class="muted">replay · pippy prove --seed ${escapeHtml(view.proof.seed)}</p>`, 'trace');
}

/** A full page, rendered from the view alone so the same model feeds JSON and HTML. */
export function studioHtml(view: StudioView): string {
  const verdictClass = view.verdict === 'clean' ? 'ok' : 'bad';
  const heading = view.complete ? 'all five steps passed' : `${view.step.title} · step ${view.step.index + 1} of ${view.step.total}`;
  const head = [
    `<h1>pippy studio</h1>`,
    `<div class="head"><span class="badge ${verdictClass}">${view.verdict}</span><strong>${escapeHtml(heading)}</strong>`,
    `<span class="muted">rev ${view.revision} · ${view.files} files · spec ${escapeHtml(view.spec)}</span>`,
    `<a href="/">Refresh</a></div>`,
  ].join('');
  const intent = `<p class="muted">Intent ${escapeHtml(view.intent.answer)} · ${escapeHtml(view.intent.prompt.question)}</p>`;
  const foot = `<div class="foot"><p class="muted">Read-only. Move steps with <code>pippy step pass|fail|retry|restart</code>; a person answers the intent gate with <code>pippy intent --yes</code> or <code>--no</code>.</p></div>`;
  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>pippy studio</title>',
    `<style>${STYLES}</style></head><body>`,
    head,
    intent,
    `<div class="grid">${machinePanel(view)}${changePanel(view)}${proofPanel(view)}${decisionsPanel(view)}${tracePanel(view)}</div>`,
    foot,
    '</body></html>',
  ].join('\n');
}
