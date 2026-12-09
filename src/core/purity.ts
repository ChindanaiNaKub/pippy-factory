import { finding, type Finding } from './findings.js';
import type { LayerId, LayerModel } from './layers.js';
import { scanImports } from './importStatements.js';
import type { LexedSource } from './lexer.js';

interface PurityPattern {
  readonly rule: string;
  readonly pattern: RegExp;
  readonly message: string;
}

/**
 * The Core must be decidable from its arguments alone: same inputs, same answer,
 * on every machine at every hour. Each pattern below is a way that stops being true.
 */
const CODE_PATTERNS: readonly PurityPattern[] = [
  { rule: 'purity/clock', pattern: /\bDate\.now\s*\(/, message: 'reads the clock (Date.now); pass the time in from the shell' },
  { rule: 'purity/clock', pattern: /\bnew\s+Date\s*\(\s*\)/, message: 'reads the clock (new Date()); pass the instant in from the shell' },
  { rule: 'purity/clock', pattern: /\btime\.(?:time|monotonic)\s*\(/, message: 'reads the clock (time.time); pass the instant in from the shell' },
  { rule: 'purity/clock', pattern: /\bdatetime\.(?:now|utcnow|today)\s*\(/, message: 'reads the clock (datetime.now); pass the instant in from the shell' },
  { rule: 'purity/clock', pattern: /\bperformance\.now\s*\(/, message: 'reads the clock (performance.now); pass the instant in from the shell' },
  { rule: 'purity/random', pattern: /\bMath\.random\s*\(/, message: 'uses unseeded randomness (Math.random); take a seeded source as an argument' },
  { rule: 'purity/random', pattern: /\brandom\.(?:random|randint|choice|shuffle|sample|uniform)\s*\(/, message: 'uses unseeded randomness (random module); take a seeded source as an argument' },
  { rule: 'purity/random', pattern: /\b(?:randomUUID|randomBytes|randomInt)\s*\(/, message: 'uses unseeded randomness; take a seeded source as an argument' },
  { rule: 'purity/io', pattern: /\bfetch\s*\(/, message: 'calls the network (fetch); move the call to the shell and pass the answer in' },
  { rule: 'purity/io', pattern: /\beval\s*\(/, message: 'evaluates code text (eval); keep dynamic execution in the shell' },
  { rule: 'purity/io', pattern: /\bFunction\s*\(/, message: 'builds a function from text (Function); keep dynamic execution in the shell' },
  { rule: 'purity/io', pattern: /\b__import__\s*\(/, message: 'imports a module by name at run time (__import__); import it statically in the shell' },
  { rule: 'purity/io', pattern: /\bimportlib\.import_module\s*\(/, message: 'imports a module by name at run time (importlib.import_module); import it statically in the shell' },
  { rule: 'purity/io', pattern: /\bprocess\.env\b/, message: 'reads the environment (process.env); read it in the shell and pass the value in' },
  { rule: 'purity/io', pattern: /\bos\.environ\b/, message: 'reads the environment (os.environ); read it in the shell and pass the value in' },
  { rule: 'purity/db', pattern: /\b(?:localStorage|sessionStorage|indexedDB)\b/, message: 'reaches a browser store; keep it behind a repository interface the shell implements' },
];

/** Modules that reach the world. A Core file may import neither directly. */
const IO_MODULES = new Set([
  'fs',
  'fs/promises',
  'node:fs',
  'node:fs/promises',
  'node:child_process',
  'child_process',
  'node:net',
  'net',
  'node:http',
  'http',
  'node:https',
  'https',
  'node:dgram',
  'dgram',
  'node:os',
  'os',
  'node:worker_threads',
  'worker_threads',
  'node:cluster',
  'node:tls',
  'node:dns',
  'node:readline',
  'requests',
  'httpx',
  'subprocess',
  'socket',
  'urllib',
  'urllib3',
]);

const DB_MODULES = new Set([
  'pg',
  'mysql',
  'mysql2',
  'sqlite3',
  'better-sqlite3',
  '@prisma/client',
  'prisma',
  'drizzle-orm',
  'sequelize',
  'typeorm',
  'mongodb',
  'redis',
  'ioredis',
  'knex',
  'sqlalchemy',
  'psycopg',
  'psycopg2',
  'pymongo',
]);

export function deterministicLayerIds(model: LayerModel): LayerId[] {
  return model.kind === 'core-shell' ? ['core'] : ['entities', 'use-cases'];
}

export function deterministicFiles(model: LayerModel): ReadonlySet<string> {
  const ids = new Set<LayerId>(deterministicLayerIds(model));
  const files = new Set<string>();
  for (const layer of model.layers) if (ids.has(layer.id)) for (const path of layer.files) files.add(path);
  return files;
}

/**
 * A Core file that reads the clock, random, the network, the environment or a
 * database can answer differently on two runs of the same input, and a factory
 * that cannot replay a decision cannot verify it.
 */
export function checkPurity(sources: readonly LexedSource[], model: LayerModel): Finding[] {
  const deterministic = deterministicFiles(model);
  const findings: Finding[] = [];

  for (const source of sources) {
    if (!deterministic.has(source.path)) continue;

    for (const line of source.lines) {
      for (const entry of CODE_PATTERNS) {
        if (!entry.pattern.test(line.code)) continue;
        findings.push(finding(entry.rule, source.path, line.number, `Core ${entry.message}.`));
      }
    }

    for (const statement of scanImports(source)) {
      if (DB_MODULES.has(statement.specifier)) {
        findings.push(
          finding(
            'purity/db',
            source.path,
            statement.line,
            `Core imports the database client ${statement.specifier}; keep it behind a repository interface the shell implements.`,
          ),
        );
        continue;
      }
      if (IO_MODULES.has(statement.specifier)) {
        findings.push(
          finding(
            'purity/io',
            source.path,
            statement.line,
            `Core imports ${statement.specifier}, which touches the world; move the call to the shell and pass the result in.`,
          ),
        );
      }
    }
  }

  return findings;
}
