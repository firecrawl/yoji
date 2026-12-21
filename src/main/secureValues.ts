// Value request cards (src/shared/valueRequest.ts) hand their value to this module and nothing else: it saves it in
// the build's secret store (valueStore.ts) and sets a route token from its SHA-256 (convex/routeTokens.ts), then lets
// go of it. It never logs, returns or stores the value; a store's error message is scrubbed of it before a window
// sees it. The store's settings (where to save, none of them secret) live in userData/value-store.json.
import { generateValue, ROUTE_NAME, sha256Hex, VALUE_MAX, VALUE_NAME, type ValueInput, type ValueResult, type ValueTargets } from '../shared/valueRequest';
import type { ValueStore } from './valueStore';

export interface SecureValueDeps {
  store: ValueStore | null;
  /** Sets a route token's SHA-256 on the deployment, as its owner; throws when it can't. */
  setRouteToken: ((name: string, sha256: string) => Promise<void>) | null;
  readConfig(): Record<string, string>;
  writeConfig(config: Record<string, string>): void;
}

/** An error's message with every copy of the given strings blanked, for showing in a window. */
export function scrub(e: unknown, secrets: readonly string[]): string {
  let msg = e instanceof Error ? e.message : typeof e === 'string' ? e : 'Something went wrong';
  for (const s of secrets) if (s) msg = msg.split(s).join('•••');
  return msg.slice(0, 300);
}

export function secureValues(deps: SecureValueDeps) {
  const config = () => {
    const saved = deps.readConfig();
    return Object.fromEntries((deps.store?.fields ?? []).map((f) => [f.key, typeof saved[f.key] === 'string' ? saved[f.key]! : '']));
  };
  const targets = async (): Promise<ValueTargets> => {
    const store = deps.store;
    if (!store) return { store: null, routes: !!deps.setRouteToken };
    const c = config();
    const signedIn = await store.signedIn().catch(() => false);
    return { store: { name: store.name, where: store.where(c), signedIn, fields: store.fields.map((f) => ({ ...f, value: c[f.key] ?? '' })) }, routes: !!deps.setRouteToken };
  };
  return {
    targets,
    async configure(fields: Record<string, string>): Promise<ValueTargets> {
      const known = new Set((deps.store?.fields ?? []).map((f) => f.key));
      const next = { ...config() };
      for (const [k, v] of Object.entries(fields ?? {})) if (known.has(k) && typeof v === 'string') next[k] = v.trim().slice(0, 200);
      deps.writeConfig(next);
      return targets();
    },
    async signIn(): Promise<string | null> {
      if (!deps.store) return 'This build has no secret store.';
      try {
        await deps.store.signIn(config());
        return null;
      } catch (e) {
        return scrub(e, []);
      }
    },
    async save(input: ValueInput): Promise<ValueResult> {
      const name = typeof input?.name === 'string' ? input.name : '', route = typeof input?.route === 'string' && input.route ? input.route : undefined;
      if (!VALUE_NAME.test(name)) return { placed: {}, error: 'That isn\'t a variable name.' };
      if (route && !ROUTE_NAME.test(route)) return { placed: {}, error: 'That isn\'t a route token name.' };
      if (!input.store && !route) return { placed: {}, error: 'The card names nowhere to put the value.' };
      let value = input.generate === true ? generateValue() : typeof input.value === 'string' ? input.value : '';
      if (!value) return { placed: {}, error: 'Enter a value first.' };
      if (value.length > VALUE_MAX) return { placed: {}, error: 'That value is too long.' };
      let hash = '';
      const placed: ValueResult['placed'] = {};
      try {
        if (input.store) {
          const store = deps.store;
          if (!store) throw new Error('This build has no secret store.');
          const c = config(), where = store.where(c);
          if (!where) throw new Error(`Choose where ${store.name} saves first.`);
          if (!(await store.signedIn().catch(() => false))) await store.signIn(c);
          await store.save(name, value, c);
          placed.store = `${store.name} (${where})`;
        }
        if (route) {
          if (!deps.setRouteToken) throw new Error('Route tokens can\'t be set from this device.');
          hash = await sha256Hex(value);
          await deps.setRouteToken(route, hash);
          placed.route = route;
        }
        return { placed };
      } catch (e) {
        return { placed, error: scrub(e, [value, hash]) };
      } finally {
        value = '';
        hash = '';
      }
    },
  };
}
