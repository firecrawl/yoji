import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { parseAst, transformWithEsbuild } from 'vite';
import { describe, expect, it } from 'vitest';

// Convex evaluates schema.ts with no environment: a module the schema imports, however indirectly, that reads
// process.env while it loads fails the deploy ("Environment variables unsupported when evaluating schema"). auth.ts is
// such a module, since convexAuth() reads its settings as it runs. #733 broke a prod deploy that way: integrations.ts
// imported from auth.ts, and the extensions (models.ts → extensions.ts → @extensions/convex) put integrations.ts in the
// schema's graph. This walks the graph the way the bundler does, type-only imports dropped.

const ROOT = resolve(__dirname, '..');

/** A path from ROOT with / on every platform, as the expectations write it. */
const rel = (file: string): string => relative(ROOT, file).split(sep).join('/');

type Node = { type: string; [key: string]: unknown };

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith('.')
    ? resolve(dirname(from), spec)
    : spec.startsWith('@extensions/')
      ? join(ROOT, 'extensions', spec.slice('@extensions/'.length))
      : spec.startsWith('@shared/')
        ? join(ROOT, 'src/shared', spec.slice('@shared/'.length))
        : null;
  if (!base) return null;
  return [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, join(base, 'index.ts')].find((f) => existsSync(f) && statSync(f).isFile()) ?? null;
}

const isFunction = (n: Node): boolean => n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression';

const isProcessEnv = (n: Node | null | undefined): boolean =>
  n?.type === 'MemberExpression' && (n.object as Node).type === 'Identifier' && (n.object as Node).name === 'process' && (n.property as Node).name === 'env';

/**
 * Whether the module reads a variable from process.env outside every function, so while it loads. Holding process.env
 * itself is fine (_generated/server.js exports it); reading a name from it is what Convex refuses.
 */
function readsEnvOnLoad(node: Node): boolean {
  if (node.type === 'MemberExpression' && isProcessEnv(node.object as Node)) return true;
  if (node.type === 'VariableDeclarator' && (node.id as Node).type === 'ObjectPattern' && isProcessEnv(node.init as Node)) return true;
  if (node.type === 'SpreadElement' && isProcessEnv(node.argument as Node)) return true;
  if (node.type === 'PropertyDefinition' && !node.static) return false;
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) {
      if (child && typeof child === 'object' && typeof (child as Node).type === 'string' && !isFunction(child as Node) && readsEnvOnLoad(child as Node)) return true;
    }
  }
  return false;
}

const parse = async (source: string, file: string): Promise<Node> =>
  parseAst(file.endsWith('.js') ? source : (await transformWithEsbuild(source, file, { loader: file.endsWith('x') ? 'tsx' : 'ts' })).code) as unknown as Node;

async function schemaGraph(): Promise<{ modules: string[]; envOnLoad: string[] }> {
  const seen = new Set<string>(), envOnLoad: string[] = [], queue = [join(ROOT, 'convex/schema.ts')];
  while (queue.length) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const ast = await parse(readFileSync(file, 'utf8'), file);
    if (readsEnvOnLoad(ast)) envOnLoad.push(rel(file));
    for (const stmt of ast.body as Node[]) {
      const from = (stmt.source as { value?: unknown } | null | undefined)?.value;
      if (typeof from !== 'string') continue;
      const next = resolveImport(file, from);
      if (next) queue.push(next);
    }
  }
  return { modules: [...seen].map(rel).sort(), envOnLoad };
}

describe("schema.ts's import graph", () => {
  it('never loads auth.ts or a module that reads process.env as it loads', async () => {
    const { modules, envOnLoad } = await schemaGraph();
    expect(modules).toContain('convex/models.ts');
    if (existsSync(join(ROOT, 'extensions/convex.ts'))) expect(modules).toEqual(expect.arrayContaining(['extensions/convex.ts', 'convex/integrations.ts']));
    expect(modules).not.toContain('convex/auth.ts');
    expect(envOnLoad).toEqual([]);
  });

  it('tells a process.env read on load from one inside a function', async () => {
    expect(readsEnvOnLoad(await parse("export const url = process.env.CONVEX_SITE_URL ?? '';", 'x.ts'))).toBe(true);
    expect(readsEnvOnLoad(await parse('export const settings = { key: process.env.KEY };', 'x.ts'))).toBe(true);
    expect(readsEnvOnLoad(await parse('const { KEY } = process.env;\nexport const key = KEY;', 'x.ts'))).toBe(true);
    expect(readsEnvOnLoad(await parse('export const env = process.env;', 'x.ts'))).toBe(false);
    expect(readsEnvOnLoad(await parse("export const url = (): string => process.env.CONVEX_SITE_URL ?? '';", 'x.ts'))).toBe(false);
    expect(readsEnvOnLoad(await parse('export function key(): string | undefined { return process.env.KEY; }', 'x.ts'))).toBe(false);
  });
});
