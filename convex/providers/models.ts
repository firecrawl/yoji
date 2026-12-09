// Model providers for task drafts, Captain summaries and yoji Agent: the user's own Anthropic or OpenAI key, or any
// OpenAI-compatible server (Ollama, LM Studio, OpenRouter). Each adapter turns one list of chat turns into one reply.
// The extensions' model is a provider too, but it runs on the agent connection's token (convex/ai.ts generate).
// A turn's images and PDFs (a plain chat's) go in each API's own format: base64 blocks for Anthropic, data URLs for OpenAI.
import { fetchText, MB } from '../net';
import { ProviderError } from './shared';
import type { ReasoningMode } from '../../src/shared/capyModels';
import type { FunctionSpec } from '../../src/shared/webSearch';
import { toolCallsInText, toolCallsOnly, withoutToolCalls } from '../../src/shared/toolCallText';

export type ModelKind = 'anthropic' | 'openai' | 'openaiCompatible';
/** An image or PDF going to the model with its turn (a plain chat's, src/shared/chatFiles.ts), its bytes as base64. */
export interface TurnFile { type: string; name: string; data: string }
export interface ChatTurn { role: 'system' | 'user' | 'assistant'; content: string; files?: TurnFile[] }
/** `effort`: the reasoning effort a plain chat picked, in Capy's names; each provider gets its own field for it (generate). */
export interface GenerateOptions { effort?: ReasoningMode; maxTokens?: number }
/** `claude`: a Claude model wrote it, so a task draft can say so. `cost` in USD when the provider reports it. */
export interface Generated { text: string | null; claude: boolean; finish: string | null; cost: number | null }
export interface ModelEndpoint { kind: ModelKind; apiKey: string; baseUrl?: string; model: string }
/**
 * Functions a reply may call (a plain chat's web tools): `run` answers one call as the text the model reads next, and
 * `rounds` is how many model turns may call them before the next one has to answer.
 */
export interface ToolKit { specs: FunctionSpec[]; rounds: number; run(name: string, args: Record<string, unknown>): Promise<string> }

/** An OpenAI-compatible server that refused a request carrying tools, so the reply runs on the text protocol instead (textTools). */
export class ToolsRefused extends Error {}

export const KIND_NAMES: Record<ModelKind, string> = { anthropic: 'Anthropic', openai: 'OpenAI', openaiCompatible: 'OpenAI-compatible' };

const ANTHROPIC = 'https://api.anthropic.com/v1';
const OPENAI = 'https://api.openai.com/v1';
const MAX_TOKENS = 4096;
/** Room for a reply that thinks first: thinking counts toward the output limit. */
const THINKING_TOKENS = 16_384;

/** An OpenAI-compatible base URL as typed (https, or http for a local server: see urlRefusal; no trailing slash), or null when it isn't one. */
export function cleanBaseUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString().replace(/\/+$/, '') : null;
  } catch {
    return null;
  }
}

function headers(e: Pick<ModelEndpoint, 'kind' | 'apiKey'>): Record<string, string> {
  if (e.kind === 'anthropic') return { 'x-api-key': e.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
  return { 'content-type': 'application/json', ...(e.apiKey ? { authorization: `Bearer ${e.apiKey}` } : {}) };
}

const root = (e: Pick<ModelEndpoint, 'kind' | 'baseUrl'>): string => (e.kind === 'anthropic' ? ANTHROPIC : e.kind === 'openai' ? OPENAI : e.baseUrl ?? '');

const REPLY_MS = 120_000;
/** A reply at High effort or above can think for minutes, inside Convex's ten-minute action limit. */
const DEEP_REPLY_MS = 480_000;

/**
 * A reply can take a while to write, so a request has two minutes (eight at High effort and above); listing models gets `timeoutMs` instead. An error
 * from Anthropic or OpenAI keeps their message; one from a server at a user's URL says only its status.
 */
async function send<T>(e: Pick<ModelEndpoint, 'kind' | 'apiKey' | 'baseUrl'>, path: string, body?: unknown, timeoutMs = REPLY_MS): Promise<T> {
  const name = KIND_NAMES[e.kind];
  const init = body === undefined ? { headers: headers(e) } : { method: 'POST', headers: headers(e), body: JSON.stringify(body) };
  const { res, text } = await fetchText(`${root(e)}${path}`, init, { name, timeoutMs, maxBytes: 4 * MB, userUrl: e.kind === 'openaiCompatible' });
  if (!res.ok) {
    let message = '';
    if (e.kind !== 'openaiCompatible') {
      message = text.slice(0, 200);
      try {
        const j = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
        message = (typeof j.error === 'string' ? j.error : j.error?.message) ?? j.message ?? message;
      } catch { /* not JSON */ }
    }
    const what = res.status === 401 || res.status === 403 ? 'refused the key' : `answered ${res.status}`;
    throw new ProviderError(`${name} ${what}${message ? `: ${message}` : ''}`, res.status, undefined, Number(res.headers.get('retry-after')) || undefined);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ProviderError(`${name} sent an unreadable reply`, 502);
  }
}

/** Turns with their files as a line of text instead, for a model that reads text only. */
export const textOnly = (messages: ChatTurn[], kinds: (f: TurnFile) => boolean = () => true): ChatTurn[] =>
  messages.map(({ files, ...m }) => {
    const kept = files?.filter((f) => !kinds(f)) ?? [], gone = files?.filter(kinds) ?? [];
    const note = gone.length ? `(Attached ${gone.map((f) => f.name).join(', ')}, which this model can’t read.)` : '';
    return { ...m, content: [m.content, note].filter(Boolean).join('\n\n'), ...(kept.length ? { files: kept } : {}) };
  });

const dataUrl = (f: TurnFile) => `data:${f.type};base64,${f.data}`;
const isPdf = (f: TurnFile) => f.type === 'application/pdf';

type AnthropicBlock = { type: 'text'; text: string } | { type: 'image' | 'document'; source: { type: 'base64'; media_type: string; data: string } };
const blocks = (c: string | AnthropicBlock[]): AnthropicBlock[] => (typeof c === 'string' ? (c ? [{ type: 'text', text: c }] : []) : c);

/** A turn as Anthropic's content: its text, or with files its images and PDFs as base64 blocks ahead of the text. */
const anthropicContent = (m: ChatTurn): string | AnthropicBlock[] =>
  m.files?.length ? [...m.files.map((f): AnthropicBlock => ({ type: isPdf(f) ? 'document' : 'image', source: { type: 'base64', media_type: f.type, data: f.data } })), ...blocks(m.content)] : m.content;

/** Anthropic takes the system prompt apart and wants user and assistant turns to alternate, starting with the user. */
function anthropicTurns(messages: ChatTurn[]): { system: string; turns: { role: 'user' | 'assistant'; content: string | AnthropicBlock[] }[] } {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const turns: { role: 'user' | 'assistant'; content: string | AnthropicBlock[] }[] = [];
  for (const m of messages) {
    if (m.role === 'system') continue;
    const last = turns[turns.length - 1], content = anthropicContent(m);
    if (last?.role !== m.role) turns.push({ role: m.role, content });
    else if (typeof last.content === 'string' && typeof content === 'string') last.content += `\n\n${content}`;
    else last.content = [...blocks(last.content), ...blocks(content)];
  }
  if (turns[0]?.role !== 'user') turns.unshift({ role: 'user', content: '(start)' });
  return { system, turns };
}

/** A turn as OpenAI's Responses input: its text, or with files its images and PDFs as data URLs ahead of the text. */
const openaiContent = (m: ChatTurn) =>
  m.files?.length
    ? [...m.files.map((f) => (isPdf(f) ? { type: 'input_file', filename: f.name, file_data: dataUrl(f) } : { type: 'input_image', image_url: dataUrl(f) })), ...(m.content ? [{ type: 'input_text', text: m.content }] : [])]
    : m.content;

/** A turn as Chat Completions takes it: images as image_url parts; a PDF, which that API has no part for, is named in the text. */
function compatTurn(turn: ChatTurn) {
  const [m] = textOnly([turn], isPdf);
  return m.files?.length ? { role: m.role, content: [...(m.content ? [{ type: 'text', text: m.content }] : []), ...m.files.map((f) => ({ type: 'image_url', image_url: { url: dataUrl(f) } }))] } : { role: m.role, content: m.content };
}

/** Reasoning models take an effort; others refuse the field. Only for a request that picked none. */
const reasons = (model: string) => /^(o\d|gpt-5)/.test(model);

/**
 * An effort in the provider's own words. Anthropic's output_config.effort takes low to max, so the levels below low run
 * at low; OpenAI's reasoning.effort and reasoning_effort take Capy's names, with none for instant.
 */
export function providerEffort(kind: ModelKind, effort: ReasoningMode): string {
  if (kind === 'anthropic') return effort === 'none' || effort === 'instant' || effort === 'minimal' ? 'low' : effort;
  return effort === 'instant' ? 'none' : effort;
}

const deep = (effort: ReasoningMode | undefined) => effort === 'high' || effort === 'xhigh' || effort === 'max';

const argsOf = (raw: unknown): Record<string, unknown> => {
  if (raw && typeof raw === 'object') return raw as Record<string, unknown>;
  try {
    const j = JSON.parse(String(raw ?? '{}')) as unknown;
    return j && typeof j === 'object' ? (j as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/**
 * One reply. With `tools`, each provider calls them in its own format until the model answers or `tools.rounds` model
 * turns have called them, and the turn after that may not: Anthropic's tool_use and tool_result blocks, the Responses
 * API's function_call and function_call_output items, Chat Completions' tool_calls and tool messages. An
 * OpenAI-compatible server that refuses the tools field throws ToolsRefused.
 */
export async function generate(e: ModelEndpoint, messages: ChatTurn[], o: GenerateOptions = {}, tools?: ToolKit): Promise<Generated> {
  const effort = o.effort && providerEffort(e.kind, o.effort);
  const maxTokens = effort ? Math.max(o.maxTokens ?? MAX_TOKENS, THINKING_TOKENS) : o.maxTokens ?? MAX_TOKENS;
  const timeout = deep(o.effort) ? DEEP_REPLY_MS : REPLY_MS;
  const rounds = tools ? tools.rounds : 0;
  if (e.kind === 'anthropic') {
    const { system, turns } = anthropicTurns(messages);
    const thinking = effort === 'xhigh' || effort === 'max' ? { thinking: { type: 'adaptive' } } : {};
    const convo: { role: 'user' | 'assistant'; content: unknown }[] = [...turns];
    const specs = tools?.specs.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
    for (let round = 0; ; round++) {
      const last = round >= rounds;
      const r = await send<{ content?: { type: string; text?: string; id?: string; name?: string; input?: unknown }[]; stop_reason?: string | null }>(e, '/messages', { model: e.model, max_tokens: maxTokens, ...(system ? { system } : {}), messages: convo, ...(specs ? { tools: specs, tool_choice: { type: last ? 'none' : 'auto' } } : {}), ...(effort ? { output_config: { effort }, ...thinking } : {}) }, timeout);
      const content = r.content ?? [], uses = content.filter((c) => c.type === 'tool_use');
      if (tools && !last && uses.length) {
        convo.push({ role: 'assistant', content });
        convo.push({ role: 'user', content: await Promise.all(uses.map(async (u) => ({ type: 'tool_result', tool_use_id: u.id, content: await tools.run(u.name ?? '', argsOf(u.input)) }))) });
        continue;
      }
      const text = content.filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
      return { text: text || null, claude: true, finish: r.stop_reason ?? null, cost: null };
    }
  }
  if (e.kind === 'openai') {
    const instructions = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const reasoning = effort ? { reasoning: { effort } } : reasons(e.model) ? { reasoning: { effort: 'low' } } : {};
    const input: unknown[] = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: openaiContent(m) }));
    const specs = tools?.specs.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters }));
    for (let round = 0; ; round++) {
      const last = round >= rounds;
      const r = await send<{ status?: string; incomplete_details?: { reason?: string } | null; output?: { type: string; call_id?: string; name?: string; arguments?: string; content?: { type: string; text?: string }[] }[] }>(e, '/responses', {
        model: e.model,
        ...(instructions ? { instructions } : {}),
        input,
        max_output_tokens: maxTokens,
        ...reasoning,
        ...(specs ? { tools: specs, tool_choice: last ? 'none' : 'auto', ...('reasoning' in reasoning ? { include: ['reasoning.encrypted_content'] } : {}) } : {}),
        store: false,
      }, timeout);
      const output = r.output ?? [], calls = output.filter((x) => x.type === 'function_call');
      if (tools && !last && calls.length) {
        input.push(...output, ...(await Promise.all(calls.map(async (c) => ({ type: 'function_call_output', call_id: c.call_id, output: await tools.run(c.name ?? '', argsOf(c.arguments)) })))));
        continue;
      }
      const text = output.filter((x) => x.type === 'message').flatMap((x) => x.content ?? []).filter((c) => c.type === 'output_text').map((c) => c.text ?? '').join('');
      return { text: text || null, claude: false, finish: r.incomplete_details?.reason ?? r.status ?? null, cost: null };
    }
  }
  const convo: unknown[] = messages.map(compatTurn);
  const specs = tools?.specs.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
  let cost: number | null = null;
  for (let round = 0; ; round++) {
    const last = round >= rounds;
    type Call = { id?: string; type?: string; function?: { name?: string; arguments?: string } };
    let r: { choices?: { message?: { content?: string | null; tool_calls?: Call[] }; finish_reason?: string | null }[]; usage?: { cost?: number } };
    try {
      r = await send(e, '/chat/completions', { model: e.model, messages: convo, max_tokens: maxTokens, ...(effort ? { reasoning_effort: effort } : {}), ...(specs ? { tools: specs, tool_choice: last ? 'none' : 'auto' } : {}) }, timeout);
    } catch (err) {
      if (specs && round === 0 && err instanceof ProviderError && (err.status === 400 || err.status === 404 || err.status === 422)) throw new ToolsRefused(err.message);
      throw err;
    }
    if (typeof r.usage?.cost === 'number') cost = (cost ?? 0) + r.usage.cost;
    const choice = r.choices?.[0], calls = choice?.message?.tool_calls ?? [];
    if (tools && !last && calls.length) {
      convo.push({ role: 'assistant', content: choice?.message?.content ?? '', tool_calls: calls });
      for (const c of calls) convo.push({ role: 'tool', tool_call_id: c.id, content: await tools.run(c.function?.name ?? '', argsOf(c.function?.arguments)) });
      continue;
    }
    return { text: choice?.message?.content || null, claude: /claude/i.test(e.model), finish: choice?.finish_reason ?? null, cost };
  }
}

/** The text protocol's call for a function: its one argument between tags named for it, <web_search>query</web_search>. */
const callTag = (t: FunctionSpec) => `<${t.name}>${t.parameters.required[0] ?? 'input'}</${t.name}>`;

/** A body a model wrote where the argument goes when it had nothing to put there. */
const PLACEHOLDER = /^(?:undefined|null|value|query|url|input|\.\.\.)$/i;

/**
 * The calls in a reply on the text protocol, each function's one argument by name, at most 3. A call's tag may carry a
 * namespace, as Claude writes its own (<ns:web_fetch>url), and may be left open in a reply that is only (or mostly)
 * calls: then its argument is the rest of that line, which is how the house model asked for a page on Dec 2. An answer
 * that trails off into an open tag keeps its answer instead. A model that calls them in its own tool-call markup or
 * as JSON instead (shared/toolCallText.ts) gets those calls run too. An invoke that holds its argument as bare text,
 * <invoke name="web_search">query>rogue gear cost</invoke>, runs only when the reply has no better call: Claude writes
 * that form first and then the call properly about a third of the time on the house route.
 */
export function textCalls(text: string, specs: FunctionSpec[]): { name: string; args: Record<string, unknown> }[] {
  const out: { name: string; args: Record<string, unknown> }[] = [];
  const keyOf = (name: string) => specs.find((s) => s.name === name)?.parameters.required[0] ?? 'input';
  const add = (name: string, arg: unknown) => {
    const spec = specs.find((s) => s.name === name);
    if (spec && typeof arg === 'string' && arg.trim() && out.length < 3) out.push({ name: spec.name, args: { [keyOf(name)]: arg.trim() } });
  };
  const names = specs.map((s) => s.name.replace(/[^\w-]/g, '')).join('|');
  const tag = new RegExp('<(?:[a-z]+:)?(' + names + ')(?:\\s[^<>]*)?>([\\s\\S]*?)(<\\/(?:[a-z]+:)?\\1\\s*>|(?=<(?:[a-z]+:)?(?:' + names + ')\\b)|$)', 'g');
  const open = toolCallsOnly(text, specs.map((s) => s.name));
  for (const m of text.matchAll(tag)) if (m[3] || open) add(m[1]!, m[3] ? m[2] : m[2]!.trim().split('\n')[0]);
  const bare: { name: string; body: string }[] = [];
  for (const c of toolCallsInText(text)) {
    if (c.body !== undefined) bare.push({ name: c.name, body: c.body });
    else add(c.name, c.args[keyOf(c.name)] ?? Object.values(c.args)[0]);
  }
  if (!out.length) {
    for (const b of bare) {
      const arg = b.body.replace(new RegExp('^' + keyOf(b.name) + '["\']?\\s*>\\s*'), '').trim();
      if (!PLACEHOLDER.test(arg)) add(b.name, arg);
    }
  }
  return out;
}

/**
 * Tools for a model that has no tool calling (the house model, a server that refused them): the system prompt says
 * how to call each one as a tag, a reply that holds calls gets their results back as the next user turn, and the turn
 * after `tools.rounds` such replies is told to answer. Notes like that go in the system prompt for that one call, never
 * in a user turn, so the model can't take them for the person's words. Works on any model that follows instructions. A reply that only
 * (or mostly) tried to call one, in a form that can't run, is told the form once and goes again, instead of becoming the
 * answer. A reply that was still only markup comes back as it is, for the chat to end as one that couldn't finish.
 */
export async function textTools(ask: (messages: ChatTurn[]) => Promise<Generated | null>, messages: ChatTurn[], tools: ToolKit): Promise<Generated | null> {
  const how = [
    'You call a tool by replying with only the call, in this exact form, and nothing else:',
    ...tools.specs.map((t) => `${callTag(t)}  (${t.description})`),
    'You may put up to 3 calls in one reply, each on its own line. Their results come back in the next message. Once you have what you need, reply with your answer and no calls.',
  ].join('\n');
  const convo: ChatTurn[] = [{ role: 'system', content: [messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n'), how].filter(Boolean).join('\n\n') }, ...messages.filter((m) => m.role !== 'system')];
  const names = tools.specs.map((t) => t.name);
  const retry = `Note from yoji, not from the person: your last reply tried to call a tool, but that call wasn’t in the form asked for, so it didn’t run and nobody saw it. Call a tool exactly as ${tools.specs.map(callTag).join(' or ')}, or answer. Never mention this note.`;
  const stop = "Note from yoji, not from the person: answer now from what you have. Don't call any more tools, and never mention this note.";
  const withNote = (note: string): ChatTurn[] => [{ ...convo[0]!, content: `${convo[0]!.content}\n\n${note}` }, ...convo.slice(1)];
  let retried = false, retrying = false;
  for (let round = 0; ; round++) {
    const last = round >= tools.rounds;
    const r = await ask(last ? withNote(stop) : retrying ? withNote(retry) : convo);
    retrying = false;
    const calls = r?.text ? textCalls(r.text, tools.specs) : [];
    const shown = r?.text && !toolCallsOnly(r.text, names) ? withoutToolCalls(r.text, names) : '';
    if (r?.text && !last && !calls.length && !shown && !retried) {
      retried = retrying = true;
      continue;
    }
    if (!r || last || !calls.length) return r && r.text ? { ...r, text: shown || r.text } : r;
    convo.push({ role: 'assistant', content: r.text! });
    convo.push({ role: 'user', content: await toolResults(calls, tools) });
  }
}

/** The user turn that hands a model the results of calls it wrote as text. */
const toolResults = async (calls: { name: string; args: Record<string, unknown> }[], tools: ToolKit): Promise<string> =>
  `Tool results:\n\n${(await Promise.all(calls.map(async (c) => `${c.name}(${JSON.stringify(Object.values(c.args)[0])}):\n${await tools.run(c.name, c.args)}`))).join('\n\n')}`;

/**
 * One recovery for a reply on a provider's own tool calls that wrote a call as text instead, so it was only or mostly
 * markup (shared/toolCallText.ts toolCallsOnly) and nothing ran. When the markup names one of `tools` (all read-only:
 * a plain chat's web_search and web_fetch), that call runs and its result goes back for the answer; otherwise the model
 * is asked once more with a note in the system prompt, never in a user turn. That's the only recovery: a reply that
 * slips again comes back as it is, and the chat ends it as one that couldn't finish instead of showing the markup.
 */
export async function recoverLeak(r: Generated, messages: ChatTurn[], tools: ToolKit, ask: (messages: ChatTurn[]) => Promise<Generated>): Promise<Generated> {
  const names = tools.specs.map((t) => t.name);
  if (!r.text || !toolCallsOnly(r.text, names)) return r;
  const calls = textCalls(r.text, tools.specs);
  const note = 'Note from yoji, not from the person: your last reply wrote a tool call as text, so it didn’t run and nobody saw it. Call tools only through your tool calls, or answer. Never mention this note.';
  return calls.length
    ? ask([...messages, { role: 'assistant', content: r.text }, { role: 'user', content: await toolResults(calls, tools) }])
    : ask(messages[0]?.role === 'system' ? [{ ...messages[0], content: `${messages[0].content}\n\n${note}` }, ...messages.slice(1)] : [{ role: 'system', content: note }, ...messages]);
}

/** The models the key can use, newest first as the provider lists them. Also proves the key and the URL work. */
export async function listModels(e: Pick<ModelEndpoint, 'kind' | 'apiKey' | 'baseUrl'>): Promise<string[]> {
  const r = await send<{ data?: { id?: string }[] }>(e, e.kind === 'anthropic' ? '/models?limit=100' : '/models', undefined, 20_000);
  const ids = (r.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === 'string' && !!id);
  return e.kind === 'openai' ? ids.filter((id) => /^(gpt-|o\d|chatgpt-)/.test(id) && !/(audio|realtime|transcribe|tts|image|search)/.test(id)) : ids;
}

/** The model a new connection starts on: a Sonnet or a mainstream GPT when the list has one, else the first listed. */
export function suggestModel(kind: ModelKind, models: string[]): string | null {
  const like = kind === 'anthropic' ? /sonnet/ : kind === 'openai' ? /^gpt-\d(\.\d)?$/ : null;
  return (like && models.find((m) => like.test(m))) || models[0] || null;
}
