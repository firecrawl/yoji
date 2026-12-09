// The cards module loads none of yoji's app runtime, so another app can import it by path: walks every import that
// survives compilation (type-only ones don't) from cards/index.tsx and checks what it reaches.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const yoji = resolve(__dirname, '../../../..');
const entry = resolve(__dirname, 'index.tsx');

/** The modules a file loads at run time: every import and re-export except the type-only ones, which compile away. */
function runtimeImports(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const out: string[] = [];
  for (const m of text.matchAll(/^(import|export)\s+(type\s+)?([^;]*?)\s+from\s+['"]([^'"]+)['"]/gm)) {
    const [, , typeOnly, what, spec] = m;
    const named = /^\{([\s\S]*)\}$/.exec(what!.trim())?.[1];
    const allTypes = named !== undefined && named.split(',').map((n) => n.trim()).filter(Boolean).every((n) => n.startsWith('type '));
    if (!typeOnly && !allTypes) out.push(spec!);
  }
  for (const m of text.matchAll(/^import\s+['"]([^'"]+)['"]/gm)) out.push(m[1]!);
  for (const m of text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]/g)) out.push(m[1]!);
  return out;
}

function resolveFrom(file: string, spec: string): string {
  const base = resolve(dirname(file), spec);
  const hit = [base, base + '.ts', base + '.tsx', resolve(base, 'index.ts'), resolve(base, 'index.tsx')].find((p) => existsSync(p) && statSync(p).isFile());
  if (!hit || !/\.(tsx?|css)$/.test(hit)) throw new Error(`can't resolve ${spec} from ${file}`);
  return hit;
}

function walk(): { files: string[]; packages: Set<string>; extensions: Set<string> } {
  const seen = new Set<string>(), packages = new Set<string>(), extensions = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (file.endsWith('.css')) continue;
    for (const spec of runtimeImports(file)) {
      if (spec.startsWith('.')) queue.push(resolveFrom(file, spec));
      else if (spec.startsWith('@extensions/')) extensions.add(spec);
      else packages.add(spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]!);
    }
  }
  return { files: [...seen].map((f) => relative(yoji, f).replaceAll('\\', '/')).sort(), packages, extensions };
}

describe('the cards module', () => {
  const graph = walk();

  it('reaches none of yoji\'s app runtime', () => {
    const forbidden = [/^src\/renderer\/src\/(store|integrationsData|platform|drafts|Markdown|actions|Captains|Inbox)\.tsx?$/, /^src\/shared\/(integrations|convexClient)\.ts$/, /^src\/(main|preload)\//, /^convex\//];
    expect(graph.files.filter((f) => forbidden.some((r) => r.test(f)))).toEqual([]);
    expect(graph.files).toContain('src/renderer/src/cards/index.tsx');
  });

  it('needs no package but React', () => {
    expect([...graph.packages]).toEqual(['react']);
  });

  it('reads at most the i18n and agent extensions, which a checkout without extensions/ resolves to nothing', () => {
    expect([...graph.extensions].every((o) => ['@extensions/i18n', '@extensions/agent'].includes(o))).toBe(true);
  });

  it('never touches the window bridge', () => {
    for (const f of graph.files.filter((f) => !f.endsWith('.css'))) {
      const text = readFileSync(resolve(yoji, f), 'utf8');
      expect(text, f).not.toMatch(/window\.yoji|\bbridge\b|['"]\.\/platform['"]/);
    }
  });
});
