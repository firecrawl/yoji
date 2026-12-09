// How the Vite builds and vitest resolve `@extensions/<name>`: yoji/extensions/<name>.ts when this checkout has it,
// otherwise an empty module of its own, so a test can mock each one apart. The tsconfigs say the same with a `paths`
// fallback to src/shared/noExtensions.ts.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

const MISSING = '\0yoji-extension-missing:';

export function extensionsPlugin(root: string): Plugin {
  return {
    name: 'yoji-extensions',
    enforce: 'pre',
    resolveId(id) {
      const name = /^@extensions\/(.+)$/.exec(id)?.[1];
      if (!name) return null;
      const file = resolve(root, 'extensions', `${name}.ts`);
      return existsSync(file) ? file : `${MISSING}${name}`;
    },
    load: (id) => (id.startsWith(MISSING) ? 'export default {};' : null),
  };
}
