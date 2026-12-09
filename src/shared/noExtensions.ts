// What `@extensions/<name>` resolves to in a checkout without extensions/: no extension values. The tsconfigs fall back
// to it through `paths` (which Convex's bundler follows too), the Vite builds and vitest through scripts/extensions.ts.
export default {};
