import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

const root = new URL('../../', import.meta.url);
const srcDir = new URL('src/', root);

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (full.endsWith('.ts')) out.push(full);
  }
  return out;
}

describe('nothing leaves the machine', () => {
  it('keeps every request on the machine', () => {
    const files = walk(srcDir.pathname);
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      assert.ok(!/from ['"]node:https['"]/.test(content), `${file} imports node:https`);
      assert.ok(!/from ['"]node:net['"]/.test(content), `${file} imports node:net`);
      const code = content.replace(/"[^"]*"/g, '""').replace(/'[^']*'/g, "''").replace(/`[^`]*`/g, '``');
      assert.ok(!/\bfetch\s*\(/.test(code), `${file} calls fetch`);
    }
    const httpImporters = files.filter((f) => /from ['"]node:http['"]/.test(readFileSync(f, 'utf8')));
    assert.equal(httpImporters.length, 1, `expected one node:http importer, saw ${httpImporters.length}`);
    assert.ok(httpImporters[0]!.endsWith('src/shell/studio.ts'), 'the only node:http importer is src/shell/studio.ts');
    const studio = readFileSync(httpImporters[0]!, 'utf8');
    assert.ok(studio.includes('127.0.0.1'), 'studio binds 127.0.0.1');
  });
});
