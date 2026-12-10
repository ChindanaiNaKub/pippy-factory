import { finding, type Finding } from './findings.js';
import { isTestPath, type Layer, type LayerModel } from './layers.js';
import { scanImports } from './importStatements.js';
import type { LexedSource } from './lexer.js';
import { resolveSpecifier, type PathAlias } from './resolve.js';

/**
 * The Dependency Rule: an import may only point at the importer's own layer or
 * an inner one, where inner means a lower rank. This is the rule Clean
 * Architecture and the Core/Shell split both reduce to, so one check serves both.
 */
export function checkBoundaries(sources: readonly LexedSource[], model: LayerModel, aliases: readonly PathAlias[] = []): Finding[] {
  const layers = new Map<string, Layer>();
  for (const layer of model.layers) for (const path of layer.files) layers.set(path, layer);
  const known = new Set(sources.map((source) => source.path));
  const findings: Finding[] = [];

  for (const source of sources) {
    const importer = layers.get(source.path);
    if (importer === undefined || isTestPath(source.path)) continue;
    for (const statement of scanImports(source)) {
      const target = resolveSpecifier(source.path, statement.specifier, known, aliases);
      if (target === undefined) continue;
      const imported = layers.get(target);
      if (imported === undefined) continue;
      if (imported.rank <= importer.rank) continue;
      findings.push(
        finding(
          'boundary/import',
          source.path,
          statement.line,
          `${importer.name} imports ${imported.name} (${statement.specifier}); ${importer.name} -> ${imported.name} is an edge the ${model.kind} profile forbids, so move the call out or depend on an interface it owns.`,
        ),
      );
    }
  }

  return findings;
}
