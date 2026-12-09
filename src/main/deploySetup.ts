// Puts yoji on a Convex deployment from the first run, with a deploy key the owner pasted, so a downloaded yoji needs no
// Node, git or terminal: the same steps as pnpm run setup (scripts/setup.mjs), run from here.
//
// 1. Pushes the backend this build carries (resources/backend, written by scripts/backendKit.mjs) with its own Convex
//    CLI, in a utility process: Electron's Node child, which works with the RunAsNode fuse off (scripts/fuses.mjs). A
//    deployment whose rows are stored under another canvas agent id (src/shared/canvasAgent.ts) gets a copy of the kit
//    that carries that id, so what it holds validates as it is (agentKit).
// 2. Sets YOJI_ENCRYPTION_KEY and FILE_PROXY_SECRET where they're missing, and drops a plain YOJI_CLAIM_CODE.
// 3. Sets Convex Auth's signing keys unless the deployment has them, as scripts/authKeys.mjs does.
// 4. Mints a claim code (convex/claim.ts) and spends it on this device's sign-in at once, so it lands signed in as the
//    owner with no code to copy and no y/N.
//
// Why step 4 keeps the claim model sound: a claim code proves the owner holds the deployment's admin access, which is
// why pnpm run setup can mint one through the CLI. A deploy key that can push code and set environment variables is that
// access, so the device holding it may claim the deployment. The code is made here, only its SHA-256 goes to the
// deployment, it never leaves this process, and it's spent seconds later. It's minted without the y/N confirmation,
// because the one who would answer it is the one signing in. Minting replaces any earlier claim code, as setup's does.
//
// The key lives in memory for one setup only. It reaches the CLI in its environment, never its arguments, and every
// error the window sees has it taken out (shared/deploySetup.ts redact). It is never saved, logged or sent anywhere but
// the deployment and, for a Convex Cloud key, Convex's own API that tells the CLI where the deployment is.
import { app, utilityProcess } from 'electron';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deploymentUrl, deploymentUrlProblem } from '../shared/accounts';
import { NEUTRAL_CANVAS } from '../shared/canvasAgent';
import { cloudName, redact, setupTarget, type SetupStep, type SetupTarget } from '../shared/deploySetup';
import { t } from '../shared/i18n';
import { checkServer, signIn } from './session';

/** The deployment secrets pnpm run setup creates (scripts/setup.mjs SECRETS), made the same way. */
export const SECRETS = [
  { name: 'YOJI_ENCRYPTION_KEY', make: () => randomBytes(32).toString('base64') },
  { name: 'FILE_PROXY_SECRET', make: () => randomBytes(32).toString('hex') },
];

/** Where older yojis kept the claim code in plain text. */
const LEGACY_CLAIM_VAR = 'YOJI_CLAIM_CODE';

/** How long a push may take before setup gives up on it. */
const PUSH_MS = 5 * 60_000;

/** Convex Auth's signing keys, as scripts/authKeys.mjs makes them: the private key PEM on one line, and its JWKS. */
export function authKeys(): { JWT_PRIVATE_KEY: string; JWKS: string } {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    JWT_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trimEnd().replace(/\n/g, ' '),
    JWKS: JSON.stringify({ keys: [{ use: 'sig', alg: 'RS256', ...publicKey.export({ format: 'jwk' }) }] }),
  };
}

/** The backend this build carries: resources/backend when packaged, out/backend (pnpm build) when run from source. */
export const kitDir = (): string => (app.isPackaged ? join(process.resourcesPath, 'backend') : join(app.getAppPath(), 'out', 'backend'));

/**
 * The CLI's environment: this app's, minus any Convex or Node settings it has, plus the one deployment to act on. A deploy
 * key goes in CONVEX_DEPLOY_KEY; a self-hosted backend takes its URL and admin key.
 */
export function cliEnv(target: SetupTarget, base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env = plainEnv(base);
  if (target.kind === 'cloud') env.CONVEX_DEPLOY_KEY = target.key;
  else Object.assign(env, { CONVEX_SELF_HOSTED_URL: target.url, CONVEX_SELF_HOSTED_ADMIN_KEY: target.key });
  return env;
}

/** This app's environment minus any Convex or Node settings it has, which would point the CLI somewhere else. */
export function plainEnv(base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) if (v !== undefined && !/^(CONVEX_|NODE_OPTIONS$|ELECTRON_RUN_AS_NODE$)/.test(k)) env[k] = v;
  return env;
}

/** The words for a step that failed, from what the CLI or the deployment said (already redacted). */
export function failure(text: string): string {
  if (/Schema validation failed|does not match the schema/i.test(text)) return t('shell.setup.err.schema');
  if (/permission|forbidden|not authorized to|does not have access/i.test(text)) return t('shell.setup.err.permission');
  if (/\b401\b|\b403\b|unauthori[sz]ed|BadAdminKey|BadDeployKey|InvalidDeployKey|invalid (?:deploy|admin) key|new key which you can find/i.test(text)) return t('shell.setup.err.key');
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|network|socket hang up|timed out/i.test(text)) return t('shell.setup.err.network');
  const last = text.trim().split(/\r?\n/).map((l) => l.replace(/^[\s✖✘›>-]+/, '').trim()).filter(Boolean).pop();
  return last ? t('shell.setup.err.other', { detail: last.slice(0, 240) }) : t('shell.setup.err.unknown');
}

/** Pushes the carried backend to the deployment. Answers null, or what the CLI said when it failed (with the key in it). */
function push(target: SetupTarget, kit: string): Promise<string | null> {
  return new Promise((resolve) => {
    const child = utilityProcess.fork(join(kit, 'node_modules', 'convex', 'bin', 'main.js'), ['deploy', '--yes', '--typecheck', 'disable', '--codegen', 'disable'], {
      cwd: kit,
      env: cliEnv(target),
      stdio: 'pipe',
      serviceName: 'yoji setup',
    });
    let said = '';
    const hear = (d: Buffer) => (said = (said + d.toString()).slice(-8000));
    child.stdout?.on('data', hear);
    child.stderr?.on('data', hear);
    const timer = setTimeout(() => {
      said += '\ntimed out';
      child.kill();
    }, PUSH_MS);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? null : said || `exit ${code}`);
    });
  });
}

/** Calls the deployment's own HTTP API as its admin. Answers the value, or throws with what the deployment said. */
async function admin(target: SetupTarget, path: string, body: unknown): Promise<unknown> {
  const r = await fetch(new URL(path, `${target.url}/`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Convex ${target.key}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await r.text();
  if (!r.ok && r.status !== 560) throw new Error(`${r.status} ${text}`);
  if (!text) return null;
  const json = JSON.parse(text) as { status?: string; value?: unknown; errorMessage?: string };
  if (json.status === 'error') throw new Error(json.errorMessage ?? 'error');
  return json.value ?? null;
}

const run = (target: SetupTarget, kind: 'query' | 'mutation', fn: string, args: Record<string, unknown>) => admin(target, `api/${kind}`, { path: fn, args: [args], format: 'convex_encoded_json' });
const setEnv = (target: SetupTarget, changes: { name: string; value: string | null }[]) => admin(target, 'api/update_environment_variables', { changes });

/**
 * The URL of the Convex Cloud deployment a deploy key is for, from Convex's own API: the call the CLI makes with the key
 * on every push. Lets first run take the key alone. Answers the URL, or why not in words for the window, never with the key.
 */
export async function deploymentForKey(pasted: string, api = 'https://api.convex.dev'): Promise<{ url: string } | { error: string }> {
  const key = pasted.trim();
  try {
    const r = await fetch(`${api}/api/deployment/url_for_key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deployKey: key }),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await r.text();
    if (r.status === 401 || r.status === 403 || /AuthenticationFailed|Invalid Convex deploy key/.test(text)) return { error: t('shell.setup.err.key') };
    if (!r.ok) return { error: failure(redact(`${r.status} ${text}`, key)) };
    const url = deploymentUrl(String(JSON.parse(text)));
    if (deploymentUrlProblem(url) || !cloudName(url)) return { error: t('shell.setup.err.unknown') };
    return { url };
  } catch (e) {
    return { error: failure(redact(e instanceof Error ? `${e.message} ${String((e as { cause?: unknown }).cause ?? '')}` : String(e), key)) };
  }
}

let running = false;

/**
 * Puts yoji on the deployment at `url` with `key` and signs this device in as its owner, telling `step` as each part
 * starts. Answers null when it's signed in, or why not, in words for the window, with the key never in them.
 */
export async function setUpDeployment(input: { url: string; key: string }, step: (s: SetupStep) => void): Promise<string | null> {
  const target = setupTarget(deploymentUrl(input.url), input.key);
  if ('problem' in target) return t(`shell.setup.key.${target.problem}`, { name: target.keyFor ?? '' });
  const kit = kitDir();
  if (!existsSync(join(kit, 'node_modules', 'convex', 'package.json'))) return t('shell.setup.err.noKit');
  if (running) return t('shell.setup.err.busy');
  running = true;
  const clean = (e: unknown) => failure(redact(e instanceof Error ? e.message : String(e), target.key));
  try {
    const said = await install(target, kit, step);
    if (said !== null) return failure(redact(said, target.key));
    return await claimAndSignIn(target, step);
  } catch (e) {
    return clean(e);
  } finally {
    running = false;
  }
}

/**
 * Steps 1 to 3: pushes the backend this build carries, then adds the secrets and sign-in keys the deployment is missing,
 * leaving any it has. Answers null, or what the CLI said when the push failed (with the key in it). Throws what the
 * deployment said otherwise.
 */
async function install(target: SetupTarget, kit: string, step: (s: SetupStep) => void): Promise<string | null> {
  step('push');
  const id = storedCanvas(await deployedTables(target));
  const said = await push(target, id && id !== NEUTRAL_CANVAS ? agentKit(kit, id, join(app.getPath('userData'), 'backend-kit')) : kit);
  if (said !== null) return said;

  step('secrets');
  const vars = (await run(target, 'query', '_system/cli/queryEnvironmentVariables', {})) as { name: string }[];
  const names = new Set(vars.map((v) => v.name));
  const changes: { name: string; value: string | null }[] = SECRETS.filter((s) => !names.has(s.name)).map((s) => ({ name: s.name, value: s.make() }));
  if (names.has(LEGACY_CLAIM_VAR)) changes.push({ name: LEGACY_CLAIM_VAR, value: null });
  if (changes.length) await setEnv(target, changes);

  step('keys');
  if (!names.has('JWT_PRIVATE_KEY')) await setEnv(target, Object.entries(authKeys()).map(([name, value]) => ({ name, value })));
  return null;
}

/** The tables the deployment's schema has now, or none when it has no schema or won't say. */
async function deployedTables(target: SetupTarget): Promise<string[]> {
  try {
    const r = (await run(target, 'query', '_system/frontend/getSchemas', {})) as { active?: string | null } | null;
    const schema = r?.active ? (JSON.parse(r.active) as { tables?: { tableName?: unknown }[] }) : null;
    return (schema?.tables ?? []).map((t) => t.tableName).filter((n): n is string => typeof n === 'string');
  } catch {
    return [];
  }
}

/**
 * The canvas agent id a deployment stores its rows under, from its schema's tables: the prefix of its <id>Outbox and
 * <id>Landed tables (convex/integrationsSchema.ts). A deployment set up from a checkout with extensions/, or from code
 * older than that, has its own id there, and a push of the neutral kit is refused once it holds a row for that agent.
 */
export function storedCanvas(tables: string[]): string | null {
  const names = new Set(tables);
  for (const name of names) {
    const id = /^([a-z][a-z0-9]{0,31})Outbox$/.exec(name)?.[1];
    if (id && names.has(`${id}Landed`)) return id;
  }
  return null;
}

/**
 * A copy of the kit at `out` whose canvas agent is `id`, as the deployment stores it, with the kit's own packages linked
 * in rather than copied. Only that id changes: every other `@extensions/<name>` still resolves to noExtensions.ts.
 */
export function agentKit(kit: string, id: string, out: string): string {
  rmSync(out, { recursive: true, force: true });
  for (const part of ['convex', 'src', 'package.json', 'tsconfig.json']) cpSync(join(kit, part), join(out, part), { recursive: true });
  symlinkSync(join(kit, 'node_modules'), join(out, 'node_modules'), 'junction');
  mkdirSync(join(out, 'extensions'));
  writeFileSync(join(out, 'extensions', 'agent.ts'), `export default ${JSON.stringify({ id, name: id[0].toUpperCase() + id.slice(1) })} as const;\n`);
  for (const [file, up] of [['tsconfig.json', '.'], [join('convex', 'tsconfig.json'), '..']]) {
    const config = JSON.parse(readFileSync(join(out, file), 'utf8')) as { compilerOptions?: Record<string, unknown> };
    config.compilerOptions = { ...config.compilerOptions, paths: { '@extensions/agent': [`${up}/extensions/agent.ts`], '@extensions/*': [`${up}/src/shared/noExtensions.ts`] } };
    writeFileSync(join(out, file), `${JSON.stringify(config, null, 2)}\n`);
  }
  return out;
}

/**
 * Signs this device in as the owner of a deployment yoji is already on, with a deploy key for it: step 4 of setup alone,
 * when the deployment runs this app's backend or a newer one. Connect with Convex finds an earlier yoji project this
 * way, so a person whose other devices are gone, or who never had another, gets in with their Convex sign-in instead of
 * a pairing code they can't get. The key proves the same admin access a claim code does (see the top of this file).
 *
 * A deployment on an older backend (session.ts checkServer) is updated first, with steps 1 to 3, because the app would
 * otherwise call functions it doesn't have: the key that may sign in as its owner may push to it too, and it's theirs.
 * Answers null once signed in, or why not.
 */
export async function signInAsOwner(input: { url: string; key: string }, step: (s: SetupStep) => void): Promise<string | null> {
  const target = setupTarget(deploymentUrl(input.url), input.key);
  if ('problem' in target) return t(`shell.setup.key.${target.problem}`, { name: target.keyFor ?? '' });
  if (running) return t('shell.setup.err.busy');
  running = true;
  try {
    const check = await checkServer(target.url);
    if (check.ok && check.outdated) {
      const kit = kitDir();
      if (!existsSync(join(kit, 'node_modules', 'convex', 'package.json'))) return t('shell.setup.err.noKit');
      const said = await install(target, kit, step);
      if (said !== null) return failure(redact(said, target.key));
    }
    return await claimAndSignIn(target, step);
  } catch (e) {
    return failure(redact(e instanceof Error ? e.message : String(e), target.key));
  } finally {
    running = false;
  }
}

/** Mints a claim code with the deploy key and spends it on this device's sign-in at once. Throws what the deployment said. */
async function claimAndSignIn(target: SetupTarget, step: (s: SetupStep) => void): Promise<string | null> {
  step('claim');
  const code = randomBytes(32).toString('hex');
  await run(target, 'mutation', 'claim:mint', { hash: createHash('sha256').update(code).digest('hex'), confirm: false });

  step('signIn');
  const r = await signIn({ url: target.url, code });
  if (r === null) return null;
  return typeof r === 'string' ? r : t('shell.signIn.unfinished');
}
