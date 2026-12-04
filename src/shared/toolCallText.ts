// Tool calls a model wrote as text instead of in the format it was asked for. A model reached without native tools (the
// house model, a server that refuses them, yoji Agent's JSON steps on every route) sometimes falls back to the markup it
// was trained to call tools with: Anthropic's invoke and parameter tags or any other tag in its own namespace (a tool's
// name in it, left open, is how the house model once asked for a page), the tool_call tag Qwen, Hermes and others use,
// or a call as a bare JSON object in one of the shapes providers send calls in. yoji reads those calls so they run
// (shared/agent.ts parseStep, providers/models.ts textTools and recoverLeak), and never shows the markup: every reply is
// saved (agent.finish) and drawn without it, even when the reply stops partway through a tag, and a reply that was only
// or mostly markup (toolCallsOnly) reads as one that couldn't finish, with Try again.
// Markup inside a code block or inline code is left alone, so an answer about the syntax still reads, and so are HTML and
// XML written in prose, other namespaces included: only Anthropic's own namespace and the tag names a caller passes count.

/** `body` is what an invoke with no parameter tags holds as plain text, such as <invoke name="web_search">a query</invoke>. */
export interface TextCall { name: string; args: Record<string, unknown>; body?: string }

/** Anthropic's tag namespace. Nothing in it is ever prose, so a tag in it is a call or part of one, whatever its name. */
const ANTHROPIC = 'antml';
const INVOKE = /<(?:[a-z]+:)?invoke\s+name\s*=\s*["']([^"']+)["']\s*>([\s\S]*?)<\/(?:[a-z]+:)?invoke\s*>/gi;
const PARAMETER = /<(?:[a-z]+:)?parameter\s+name\s*=\s*["']([^"']+)["']\s*>([\s\S]*?)<\/(?:[a-z]+:)?parameter\s*>/gi;
const TOOL_CALL = /<tool_call>([\s\S]*?)<\/tool_call>/gi;
/** Any whole invoke, named or not, for taking it out. */
const ANY_INVOKE = /<(?:[a-z]+:)?invoke\b[^>]*>[\s\S]*?<\/(?:[a-z]+:)?invoke\s*>/gi;
/** What's left once whole calls are gone: wrapper tags, stray parameters, a call cut off before it closed, stray closers, and any other tag in Anthropic's namespace, whole, left open or a stray closer. */
const LEFTOVERS = [
  /<\/?(?:[a-z]+:)?function_calls\s*>/gi,
  PARAMETER,
  /<(?:[a-z]+:)?invoke\b[\s\S]*$/i,
  /<(?:[a-z]+:)?parameter\b[\s\S]*$/i,
  /<tool_call>[\s\S]*$/i,
  /<\/(?:(?:[a-z]+:)?invoke|(?:[a-z]+:)?parameter|tool_call)\s*>/gi,
  new RegExp('<(' + ANTHROPIC + ':[\\w-]+)\\b[^<>]*>[\\s\\S]*?<\\/\\1\\s*>', 'gi'),
  new RegExp('<\\/' + ANTHROPIC + ':[\\w-]+\\s*>', 'gi'),
  new RegExp('<' + ANTHROPIC + ':[\\w-]+\\b[\\s\\S]*$', 'i'),
];
const MARKUP = new RegExp('<\\/?(?:(?:[a-z]+:)?(?:invoke|parameter|function_calls|tool_call)\\b|' + ANTHROPIC + ':[\\w-])', 'i');
/** A tag the reply stopped in the middle of, at its very end, such as "<", "</", "</inv" or '<parameter name="q'. */
const CUT_TAG = /<\/?(?:[a-z_][\w:.-]*(?:\s[^<>]*)?)?$/i;
/** Fenced code blocks (an unclosed one runs to the end) and inline code. */
const CODE = /(\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)|\x60[^\x60\n]+\x60)/;
/** A key only a JSON tool call has, checked before a paragraph is parsed. */
const JSON_HINT = /"(?:name|tool|tool_name|function|functionCall|function_call|tool_calls)"\s*:/;
/** The keys a JSON tool call may hold, so data that only has a name, such as {"name": "Ada", "age": 3}, is never a call. */
const CALL_KEYS = new Set(['name', 'tool', 'tool_name', 'arguments', 'args', 'parameters', 'input', 'tool_input', 'type', 'id', 'call_id']);
const ARG_KEYS = ['arguments', 'args', 'parameters', 'input', 'tool_input'];
/** The keys of a message that wraps its calls in tool_calls, as Chat Completions sends them. */
const LIST_KEYS = new Set(['tool_calls', 'role', 'content', 'type']);
/** A paragraph: text between blank lines. */
const PARAGRAPH = /(\n[ \t]*\n)/;

/** The text with each stretch outside code passed through change. */
const outsideCode = (text: string, change: (prose: string) => string): string => text.split(CODE).map((part, i) => (i % 2 ? part : change(part))).join('');

/** A parameter's value: JSON when it reads as an object, list, number or true/false/null, else the text. */
function value(raw: string): unknown {
  const s = raw.trim();
  if (/^(?:[[{]|-?\d+(?:\.\d+)?$|true$|false$|null$)/.test(s)) {
    try {
      return JSON.parse(s);
    } catch { /* text after all */ }
  }
  return s;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** An object, or a JSON string of one; anything else is no arguments. */
function record(v: unknown): Record<string, unknown> {
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return {};
    }
  }
  return isRecord(v) ? v : {};
}

/**
 * The calls a JSON value is, or null when it isn't only calls: {name, arguments} (and the tool, tool_name, args,
 * parameters, input spellings), Chat Completions' {type: "function", function: {name, arguments}} and a message's
 * {tool_calls: [...]}, Anthropic's {type: "tool_use", name, input}, Gemini's {functionCall: {name, args}}, or a list of them.
 */
function jsonCalls(v: unknown): TextCall[] | null {
  if (Array.isArray(v)) {
    const all = v.map(jsonCalls);
    return all.length && all.every((c) => c?.length) ? all.flat() as TextCall[] : null;
  }
  if (!isRecord(v)) return null;
  const keys = Object.keys(v);
  if (Array.isArray(v.tool_calls) && keys.every((k) => LIST_KEYS.has(k))) return jsonCalls(v.tool_calls);
  const inner = [v.function, v.functionCall, v.function_call].find(isRecord);
  if (inner && keys.every((k) => k === 'function' || k === 'functionCall' || k === 'function_call' || k === 'type' || k === 'id' || k === 'call_id')) return jsonCalls(inner);
  const name = [v.name, v.tool, v.tool_name].find((n): n is string => typeof n === 'string' && /^[\w.-]{1,64}$/.test(n));
  const arg = ARG_KEYS.find((k) => k in v);
  if (!name || !arg || !keys.every((k) => CALL_KEYS.has(k))) return null;
  return [{ name, args: record(v[arg]) }];
}

/** The calls a paragraph of prose is when the whole paragraph is a JSON tool call, else null. */
function paragraphCalls(paragraph: string): TextCall[] | null {
  const s = paragraph.trim();
  if (!/^[[{][\s\S]*[\]}]$/.test(s) || !JSON_HINT.test(s)) return null;
  try {
    return jsonCalls(JSON.parse(s));
  } catch {
    return null;
  }
}

/** The calls a reply wrote as markup or as JSON, in order, outside code. */
export function toolCallsInText(text: string): TextCall[] {
  const markup = MARKUP.test(text), json = JSON_HINT.test(text);
  if (!markup && !json) return [];
  const out: TextCall[] = [];
  outsideCode(text, (prose) => {
    if (json) for (const p of prose.split(PARAGRAPH)) out.push(...(paragraphCalls(p) ?? []));
    if (!markup) return prose;
    for (const m of prose.matchAll(new RegExp(INVOKE.source + '|' + TOOL_CALL.source, 'gi'))) {
      if (m[1] !== undefined) {
        const params = [...m[2]!.matchAll(PARAMETER)].map((p) => [p[1]!, value(p[2]!)] as const);
        if (!params.length) {
          const body = m[2]!.trim(), json = record(body);
          out.push(Object.keys(json).length ? { name: m[1].trim(), args: json } : { name: m[1].trim(), args: {}, ...(body ? { body } : {}) });
          continue;
        }
        const [only] = params, wrapped = params.length === 1 && /^(?:args|arguments|input)$/.test(only![0]) && record(only![1]);
        out.push({ name: m[1].trim(), args: wrapped && Object.keys(wrapped).length ? wrapped : Object.fromEntries(params) });
        continue;
      }
      const o = record(m[3]!.trim()), name = typeof o.name === 'string' ? o.name : typeof o.tool === 'string' ? o.tool : '';
      if (name) out.push({ name, args: record(o.arguments ?? o.args ?? o.parameters) });
    }
    return prose;
  });
  return out;
}

/**
 * The fields a model put in parameter tags of no named call (an invoke with no tool name, or parameters on their own),
 * outside code, such as {calls, note}: the answer it was asked for, wrapped in markup. Null when there are none.
 */
export function fieldsInMarkup(text: string): Record<string, unknown> | null {
  if (!MARKUP.test(text)) return null;
  let out: Record<string, unknown> | null = null;
  outsideCode(text, (prose) => {
    for (const p of prose.replace(INVOKE, '').matchAll(PARAMETER)) (out ??= {})[p[1]!] = value(p[2]!);
    return prose;
  });
  return out;
}

/**
 * A reply without any tool-call markup or JSON tool call outside code, and without a tag it stopped partway through;
 * empty when the calls were all it had. `tags` are more tag names to take out the same way, whole, left open or a
 * stray closer, with or without a namespace: a plain chat's web tools, which its text protocol calls as
 * <web_search>query</web_search> (convex/providers/models.ts textTools).
 */
export function withoutToolCalls(text: string, tags: readonly string[] = []): string {
  const names = tags.map((t) => t.replace(/[^\w-]/g, '')).filter(Boolean).join('|');
  const tag = '<(?:[a-z]+:)?(?:' + names + ')\\b';
  const own = names
    ? [new RegExp('<(?:[a-z]+:)?(' + names + ')\\b[^<>]*>[\\s\\S]*?<\\/(?:[a-z]+:)?\\1\\s*>', 'g'), new RegExp(tag + '[^<>]*>[\\s\\S]*$'), new RegExp('<\\/(?:[a-z]+:)?(?:' + names + ')\\s*>', 'g')]
    : [];
  const parts = text.split(CODE), last = parts.length - 1;
  const cut = last % 2 === 0 && CUT_TAG.test(parts[last]!), json = JSON_HINT.test(text);
  if (!MARKUP.test(text) && !cut && !json && !(names && new RegExp('<\\/?(?:[a-z]+:)?(?:' + names + ')\\b').test(text))) return text;
  return parts
    .map((part, i) => {
      if (i % 2) return part;
      const prose = json ? part.split(PARAGRAPH).map((p) => (paragraphCalls(p) ? '' : p)).join('') : part;
      return [ANY_INVOKE, TOOL_CALL, ...LEFTOVERS, ...own, ...(i === last ? [CUT_TAG] : [])].reduce((s, re) => s.replace(re, ''), prose);
    })
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Whether a reply was only, or mostly, tool calls it wrote as text: once they're taken out (withoutToolCalls, with the
 * same `tags`), nothing is left, or less than a quarter of it. Such a reply never ran its calls and has no real answer,
 * so it's tried again or ends as one that couldn't finish, never shown as an answer.
 */
export function toolCallsOnly(text: string, tags: readonly string[] = []): boolean {
  const all = text.trim();
  if (!all) return false;
  const kept = withoutToolCalls(all, tags);
  return kept !== all && kept.length * 4 < all.length;
}

/** Where each top-level JSON object in a text starts and ends, and what it parses to; text that isn't JSON is skipped. Strings are read with their escapes, so a brace inside one never counts. */
export function jsonObjects(text: string): { start: number; end: number; value: Record<string, unknown> }[] {
  const out: { start: number; end: number; value: Record<string, unknown> }[] = [];
  for (let i = text.indexOf('{'); i >= 0; i = text.indexOf('{', i + 1)) {
    let depth = 0, quoted = false, j = i;
    for (; j < text.length; j++) {
      const ch = text[j];
      if (quoted) {
        if (ch === '\\') j++;
        else if (ch === '"') quoted = false;
      } else if (ch === '"') quoted = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) break;
    }
    if (depth !== 0) continue;
    try {
      const value: unknown = JSON.parse(text.slice(i, j + 1));
      if (isRecord(value)) {
        out.push({ start: i, end: j + 1, value });
        i = j;
      }
    } catch { /* not JSON from this brace; try the next one */ }
  }
  return out;
}

/** The keys of a yoji Agent step: {note, calls, propose} or {reply, choices, sources}. */
const STEP_KEYS = new Set(['note', 'calls', 'propose', 'reply', 'choices', 'sources']);
/** A key only a yoji Agent step has, in text that may hold one that didn't parse. */
export const STEP_HINT = /"(?:calls|propose|reply)"\s*:/;
/** Where a step object starts, for one cut off before it closed. */
const STEP_OPEN = /\{\s*"(?:note|calls|propose|reply)"\s*:/;

/** Whether a JSON value is a whole yoji Agent step: calls to tools by name, or a reply, and no other keys. */
export function isAgentStep(v: unknown): boolean {
  if (!isRecord(v) || !Object.keys(v).every((k) => STEP_KEYS.has(k))) return false;
  const calls = Array.isArray(v.calls) && v.calls.some((c) => isRecord(c) && typeof c.tool === 'string');
  return calls || typeof v.reply === 'string';
}

/** A fenced block that holds nothing but one JSON object. */
const FENCED_OBJECT = /\x60\x60\x60[\w-]*[ \t]*\n?(\s*\{[\s\S]*?\}\s*)\x60\x60\x60/g;

/**
 * A yoji Agent reply without the step objects the model wrote into it as text (shared/agent.ts parseStep reads them),
 * fenced or not, one cut off before it closed included, and without the tool-call markup withoutToolCalls takes out. A step is never an answer to show, so a
 * fence that holds only one goes too; any other code block stays.
 */
export function withoutAgentSteps(text: string): string {
  const fenced = text.replace(FENCED_OBJECT, (block, body: string) => (jsonObjects(body).some((o) => isAgentStep(o.value)) ? '' : block));
  const unfenced = withoutToolCalls(fenced);
  if (!STEP_HINT.test(unfenced)) return fenced === text ? unfenced : unfenced.replace(/\n{3,}/g, '\n\n').trim();
  let out = '', at = 0;
  for (const o of jsonObjects(unfenced)) {
    if (!isAgentStep(o.value)) continue;
    out += unfenced.slice(at, o.start);
    at = o.end;
  }
  out += unfenced.slice(at);
  const open = STEP_OPEN.exec(out);
  if (open && STEP_HINT.test(out.slice(open.index))) out = out.slice(0, open.index);
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Whether a yoji Agent reply was only or mostly step objects and tool calls written as text, like toolCallsOnly. */
export function agentStepsOnly(text: string): boolean {
  const all = text.trim();
  if (!all) return false;
  const kept = withoutAgentSteps(all);
  return kept !== all && kept.length * 4 < all.length;
}
