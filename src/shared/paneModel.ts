// The model a Captain's chat or a plain Capy chat runs on, for its composer's pill on the Mac and the phone alike. A
// Captain's pill sets the agent's default (its crew follows it in Capy); a plain Capy chat's sets that chat's own pick.
// Both are kept on the deployment (convex/capyModels.ts), so a change on one device is what every other one shows and
// sends with. A pick that is what the levels under it already run goes back to following them, as in the picker.
import { resolveModel, sameChoice, type CapyModelList, type ModelChoice, type ModelDefaults } from './capyModels';

/** The default a pane's pill writes: `agent:<captain id>`, or `chat:<thread id>` for a plain Capy chat. */
export const paneTarget = (id: string, thread: boolean): string => `${thread ? 'chat' : 'agent'}:${id}`;

/** The pane's own pick (null follows the workspace's, then Capy's), and the levels under it. */
export function paneLevels(defaults: ModelDefaults | null | undefined, id: string, thread: boolean): { value: ModelChoice | null; inherit: { workspace: ModelChoice | null } } {
  const value = (thread ? defaults?.chats?.[id] : defaults?.agents[id]) ?? null;
  return { value, inherit: { workspace: defaults?.workspace ?? null } };
}

/** The model a send from this pane carries: its pick, else the workspace's, else Capy's own, fitted to the model. */
export function paneSend(list: CapyModelList, defaults: ModelDefaults | null | undefined, id: string, thread: boolean): ModelChoice {
  const { value, inherit } = paneLevels(defaults, id, thread);
  return resolveModel({ chat: thread ? value : null, agent: thread ? null : value, ...inherit, list }).choice;
}

/** What picking `next` stores at a level: the pick fitted to its model, or null when the levels under it already run exactly that. */
export function levelPick(list: CapyModelList, inherit: { agent?: ModelChoice | null; workspace?: ModelChoice | null } | undefined, next: ModelChoice): ModelChoice | null {
  const fitted = resolveModel({ chat: next, list }).choice, fallback = resolveModel({ ...inherit, list }).choice;
  return sameChoice(fitted, fallback) ? null : fitted;
}

/**
 * A plain Capy chat's pick an older Mac build kept on that Mac only: `write` it to the deployment while the deployment has
 * none for the chat, `clear` it when the deployment already has one (which always wins), `wait` until the defaults load.
 */
export function moveLocalPick(defaults: ModelDefaults | null | undefined, id: string): 'write' | 'clear' | 'wait' {
  if (!defaults) return 'wait';
  return defaults.chats?.[id] ? 'clear' : 'write';
}
