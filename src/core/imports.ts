export type Language = 'typescript' | 'javascript' | 'python' | 'go' | 'rust' | 'java' | 'ruby' | 'csharp' | 'php' | 'other';

const EXTENSIONS: Readonly<Record<string, Language>> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.rb': 'ruby',
  '.cs': 'csharp',
  '.php': 'php',
};

export function languageOf(path: string): Language {
  const dot = path.lastIndexOf('.');
  if (dot === -1) return 'other';
  return EXTENSIONS[path.slice(dot).toLowerCase()] ?? 'other';
}

export function isCodeFile(path: string): boolean {
  return languageOf(path) !== 'other';
}

/**
 * Import specifiers of one source file, read without a compiler.
 * This is the cheap index; the AST sensors in the next build part refine it.
 */
export function extractImports(path: string, content: string): string[] {
  const language = languageOf(path);
  const found: string[] = [];
  const push = (value: string | undefined): void => {
    if (value !== undefined && value.length > 0) found.push(value);
  };

  if (language === 'typescript' || language === 'javascript') {
    for (const match of content.matchAll(/^\s*import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm)) push(match[1]);
    for (const match of content.matchAll(/^\s*export\s+(?:\*|\{[^}]*\})\s+from\s+['"]([^'"]+)['"]/gm)) push(match[1]);
    for (const match of content.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) push(match[1]);
    for (const match of content.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) push(match[1]);
  } else if (language === 'python') {
    for (const match of content.matchAll(/^\s*from\s+([.\w]+)\s+import\b/gm)) push(match[1]);
    for (const match of content.matchAll(/^\s*import\s+([.\w]+)/gm)) push(match[1]);
  } else if (language === 'go') {
    for (const match of content.matchAll(/^\s*(?:import\s+)?(?:[\w.]+\s+)?"([^"]+)"/gm)) push(match[1]);
  } else if (language === 'rust') {
    for (const match of content.matchAll(/^\s*(?:pub\s+)?use\s+([\w:]+)/gm)) push(match[1]);
  }

  return [...new Set(found)];
}
