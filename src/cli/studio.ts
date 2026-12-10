import { join } from 'node:path';
import {
  intentPrompt,
  parseIntent,
  parseTrace,
  shortDigest,
  studioHtml,
  studioView,
  verifyIntent,
  type AdvanceGates,
  type FactoryAction,
  type FactoryState,
  type StudioProofView,
  type StudioView,
} from '../core/index.js';
import {
  htmlReply,
  jsonReply,
  openInBrowser,
  pippyPaths,
  readJson,
  readText,
  startStudioServer,
  STUDIO_DEFAULT_PORT,
  treeDigest,
  writeJson,
  type StudioHandler,
  type StudioReply,
  type StudioRoute,
  type StudioServer,
} from '../shell/index.js';
import { DEFAULT_RUNS, DEFAULT_SEED, DEFAULT_STEPS, checkRecordedTrace, prove } from './prove.js';
import { readFactoryState, readVerifiedSpec } from './project.js';
import { collectFindings } from './scan.js';

export interface StudioOptions {
  /** Zero asks the OS for a free port, which scripts and tests can read back. */
  readonly port: number;
  readonly open: boolean;
  readonly json: boolean;
}

interface StudioPayloads {
  readonly state: { readonly state: FactoryState; readonly verdict: string; readonly allowedActions: readonly FactoryAction[]; readonly gates: AdvanceGates };
  readonly scan: { readonly verdict: string; readonly files: number; readonly blocking: number; readonly warnings: number; readonly openDecisions: number };
  readonly proof: unknown;
  readonly trace: { readonly moves: number; readonly last: unknown };
  readonly spec: { readonly digest: string };
}

interface StudioData {
  readonly view: StudioView;
  readonly payloads: StudioPayloads;
}

export function studioPort(raw: string | null | undefined): number | undefined {
  if (raw === undefined) return STUDIO_DEFAULT_PORT;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 && value <= 65535 ? value : undefined;
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function stringOf(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function numberOf(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function proofViewOf(payload: unknown, digest: string): StudioProofView {
  const record = recordOf(payload);
  const transitions = recordOf(record['transitions']);
  const spec = recordOf(record['spec']);
  const verdict = record['verdict'];
  return {
    verdict: verdict === 'pass' ? 'pass' : verdict === 'blocked' ? 'blocked' : 'error',
    invariants: numberOf(record['invariants'], 0),
    transitions: { declared: numberOf(transitions['declared'], 0), covered: numberOf(transitions['covered'], 0) },
    states: numberOf(record['states'], 0),
    runs: numberOf(record['runs'], DEFAULT_RUNS),
    seed: stringOf(record['seed'], DEFAULT_SEED),
    digest: stringOf(spec['digest'], shortDigest(digest)),
  };
}

/**
 * Reads the project exactly as the CLI commands do and projects it into the
 * page model. Nothing here writes except the address file the command prints.
 */
function loadStudioData(root: string): StudioData | { readonly error: string } {
  const paths = pippyPaths(root);
  const read = readVerifiedSpec(paths);
  if ('error' in read) return { error: read.error };
  const saved = readFactoryState(paths);
  if ('error' in saved) return { error: saved.error };

  const collected = collectFindings(root, { diff: false, staged: false, base: undefined });
  if ('error' in collected) return { error: collected.error };

  const prompt = intentPrompt(read.spec.layers.kind);
  const intent = verifyIntent(parseIntent(readJson(paths.intent)), read.digest, prompt, treeDigest(root));
  const proof = prove(root, { seed: DEFAULT_SEED, runs: DEFAULT_RUNS, steps: DEFAULT_STEPS, json: true });
  const moves = parseTrace(readText(paths.trace) ?? '') ?? [];
  const gates: AdvanceGates = {
    traceClear: checkRecordedTrace(root, read.spec).length === 0,
    scanClear: collected.facts.verdict !== 'blocked' && collected.facts.verdict !== 'refuse',
    proofClear: proof.code === 0,
    intentClear: intent.confirmed,
  };
  const view = studioView({
    state: saved.state,
    gates,
    findings: collected.facts.findings,
    files: collected.facts.files,
    intent,
    proof: proofViewOf(proof.payload, read.digest),
    trace: moves,
    digest: read.digest,
    stops: collected.facts.stops,
    decisions: collected.facts.open,
  });

  return {
    view,
    payloads: {
      state: { state: saved.state, verdict: view.verdict, allowedActions: view.allowedActions, gates },
      scan: {
        verdict: view.verdict,
        files: view.files,
        blocking: view.change.blocking,
        warnings: view.change.warnings,
        openDecisions: view.decisions.length,
      },
      proof: proof.payload,
      trace: { moves: moves.length, last: moves.at(-1) },
      spec: { digest: shortDigest(read.digest) },
    },
  };
}

function routeReply(root: string, route: StudioRoute): StudioReply {
  const data = loadStudioData(root);
  if ('error' in data) return jsonReply(500, { error: data.error });
  if (route === '/') return htmlReply(200, studioHtml(data.view));
  if (route === '/api/state') return jsonReply(200, data.payloads.state);
  if (route === '/api/scan') return jsonReply(200, data.payloads.scan);
  if (route === '/api/proof') return jsonReply(200, data.payloads.proof);
  if (route === '/api/trace') return jsonReply(200, data.payloads.trace);
  return jsonReply(200, data.payloads.spec);
}

export function studioHandler(root: string): StudioHandler {
  return (route) => routeReply(root, route);
}

function write(text: string): void {
  process.stdout.write(`${text}\n`);
}

function writeLine(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function writeError(text: string): void {
  process.stderr.write(`pippy: ${text}\n`);
}

/** Starts the loopback server and prints where it is; the address file is local. */
export function studioCommand(root: string, options: StudioOptions): Promise<number> {
  return startStudioServer({ port: options.port, handler: studioHandler(root) }).then(
    (server: StudioServer) => {
      writeJson(join(pippyPaths(root).dir, 'studio.json'), {
        schema: 'pippy.studio/v1',
        url: server.url,
        port: server.port,
      });
      if (options.json) writeLine({ url: server.url, port: server.port, readOnly: true });
      else write(`pippy studio · ${server.url} · read-only · Ctrl+C to stop`);
      if (options.open) write(openInBrowser(server.url));

      return new Promise<number>((resolve) => {
        const stop = (): void => {
          void server.close().then(() => resolve(0));
        };
        process.once('SIGINT', stop);
        process.once('SIGTERM', stop);
      });
    },
    (error: unknown) => {
      writeError(error instanceof Error ? error.message : 'could not start pippy studio');
      return 1;
    },
  );
}
