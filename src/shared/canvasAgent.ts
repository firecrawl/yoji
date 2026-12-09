// The canvas agent a deployment's extensions sign in to (convex/extensions.ts `agent`): chats on canvases that come
// back as Inbox turns and Agents chats. Its id is what its rows are stored under: the connection's provider, the inbox
// field that holds a turn, its outbox, landed and peaks tables, its CLIENT_ID env var, its sign-in path and every chat
// key. A build without extensions/ has no such agent, and uses 'mcp' and a neutral name. The type follows the build, so a
// hardcoded id fails the typecheck of whichever build it doesn't match.
import stored from '@extensions/agent';

type Stored = typeof stored;
/** The id a build without extensions/ uses, and so the backend this app carries (scripts/backendKit.mjs). */
export const NEUTRAL_CANVAS = 'mcp';
export type CanvasId = Stored extends { id: infer I extends string } ? I : typeof NEUTRAL_CANVAS;
export const CANVAS = ((stored as { id?: string }).id ?? NEUTRAL_CANVAS) as CanvasId;
/** Its env vars' prefix: its OAuth client id is read from <prefix>_CLIENT_ID. */
export const CANVAS_ENV = CANVAS.toUpperCase();
/** What Settings, Agents and the Inbox call it. */
export const CANVAS_NAME: string = (stored as { name?: string }).name ?? 'Agent';
/** Whether a refusal code from its server names this failure: the server may prefix its codes, as it does its tools. */
export const isCode = (code: string | undefined, name: string): boolean => !!code && (code === name || code.endsWith(`_${name}`));
