// What a chat with a model in yoji (a plain chat in Agents › Chats, or yoji Agent) can attach, and which models read it.
// Text files (.md, .txt, .json, .csv, code and the like) go to every model as text inside the message, so they attach on
// any model. Images and PDFs go to the model with the message in its provider's own format (convex/providers/models.ts):
// your own Anthropic or OpenAI key takes both, an OpenAI-compatible server takes images (its model has to read them),
// and the deployment's house model takes text only. The Mac, the phone and Convex share this file, so the composer
// refuses what the backend would.
import type { AgentModelRef, AgentModelStatus } from './agentModels';

export type ChatFileKind = 'text' | 'image' | 'pdf';

const MIB = 1024 * 1024;
/** Anthropic refuses an image over 5 MB, so that's every provider's limit here. */
export const CHAT_IMAGE_MAX = 5 * MIB;
/**
 * One message's files together, and the most of the chat's files (newest first) a reply sends again. Convex reads them
 * and writes the request as base64 inside its 64 MB action memory, so this stays well under every provider's own limit.
 */
export const CHAT_FILES_MAX = 8 * MIB;
export const CHAT_PDF_MAX = CHAT_FILES_MAX;
/** A text file goes into the message as its words, so it stays small enough to leave the model room to answer. */
export const CHAT_TEXT_MAX = 1 * MIB;

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
/** Media types outside text/* that are text all the same. */
const TEXT_TYPES = ['application/json', 'application/ld+json', 'application/x-ndjson', 'application/xml', 'application/yaml', 'application/x-yaml', 'application/toml', 'application/javascript', 'application/x-javascript', 'application/typescript', 'application/x-sh', 'application/sql', 'application/graphql', 'application/x-tex'];
/** Extensions that are text whatever type the system gave the file: a browser calls a .ts video/mp2t, and a .md often has none. */
export const TEXT_EXTENSIONS = [
  'md', 'markdown', 'mdx', 'txt', 'text', 'log', 'csv', 'tsv', 'json', 'jsonl', 'ndjson', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'xml', 'html', 'htm', 'css', 'scss', 'less',
  'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'kts', 'swift', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'php', 'pl', 'lua', 'r', 'scala', 'dart', 'ex', 'exs', 'erl', 'hs', 'clj', 'elm',
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'sql', 'graphql', 'gql', 'proto', 'vue', 'svelte', 'astro', 'tex', 'rst', 'org', 'adoc', 'diff', 'patch', 'srt', 'vtt', 'ics', 'tf', 'hcl', 'nix', 'gradle',
];
const extOf = (name: string): string => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

/** Whether a file is words a model can read in the message: a text media type, or an extension that is text. */
export const isTextFile = (f: { name?: string; type: string }): boolean =>
  (f.type.startsWith('text/') && f.type !== 'text/rtf') || TEXT_TYPES.includes(f.type) || /\+(json|xml)$/.test(f.type) || TEXT_EXTENSIONS.includes(extOf(f.name ?? ''));

/** Which kind of attachment a file is, or null when no model here reads it. */
export const chatFileKind = (f: { name?: string; type: string }): ChatFileKind | null =>
  IMAGE_TYPES.includes(f.type) ? 'image' : f.type === 'application/pdf' ? 'pdf' : isTextFile(f) ? 'text' : null;

/** What a model on this kind of provider reads: text files always, and images and PDFs when its provider sends them. */
export function chatTakes(kind: string, model: string): ChatFileKind[] {
  const m = model.toLowerCase();
  if (kind === 'anthropic') return /claude-(2|instant)/.test(m) ? ['text'] : ['text', 'image', 'pdf'];
  if (kind === 'openai') return /^(gpt-3\.5|o1-mini|o1-preview|o3-mini|davinci|babbage)/.test(m) ? ['text'] : ['text', 'image', 'pdf'];
  if (kind === 'openaiCompatible') return ['text', 'image'];
  return ['text'];
}

/** Whether a model that reads `takes` reads anything besides text files. */
export const takesMedia = (takes: readonly ChatFileKind[]): boolean => takes.some((k) => k !== 'text');

/** The picker's filter for what a model reads, HEIC and AVIF included since yoji converts them to JPEG. */
export const chatAccept = (takes: readonly ChatFileKind[]): string =>
  [
    ...(takes.includes('text') ? ['text/*', 'application/json', 'application/xml', 'application/yaml', ...TEXT_EXTENSIONS.map((e) => `.${e}`)] : []),
    ...(takes.includes('image') ? ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/heic', 'image/heif', '.heic', '.heif'] : []),
    ...(takes.includes('pdf') ? ['application/pdf'] : []),
  ].join(',');

const KIND_WORDS: Record<ChatFileKind, string> = { text: 'text files', image: 'PNG, JPEG, GIF and WebP images', pdf: 'PDFs' };
const kinds = (takes: readonly ChatFileKind[]): string => {
  const words = takes.map((k) => KIND_WORDS[k]);
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0] ?? 'text';
};
const LIMITS: Record<ChatFileKind, [number, string]> = { text: [CHAT_TEXT_MAX, 'a text file'], image: [CHAT_IMAGE_MAX, 'an image'], pdf: [CHAT_PDF_MAX, 'a PDF'] };

/** Why this file can't go to a model that reads `takes`, or null when it can. `model` names the model the chat runs on. */
export function chatFileRefusal(takes: readonly ChatFileKind[], f: { name: string; type: string; size: number }, model?: string): string | null {
  const kind = chatFileKind(f);
  if (!kind || !takes.includes(kind)) return `${f.name} can’t go to ${model || 'this model'}: it reads ${kinds(takes)}.`;
  if (f.size < 1) return `${f.name} is empty.`;
  const [max, what] = LIMITS[kind];
  if (f.size > max) return `${f.name} is over the ${max / MIB} MB limit for ${what}.`;
  return null;
}

/**
 * The model a chat with a model runs on, as Convex resolves it (convex/models.ts chatRuns): the first pick whose key or
 * sign-in is still there (the chat's own, then Settings › Chats' default), else the model in use; null when nothing
 * answers. `provider` is the connected provider's id, or the house model's.
 */
export function chatRunsOn(status: AgentModelStatus | undefined, ...picks: (AgentModelRef | null | undefined)[]): { kind: string; model: string; provider: string | null } | null {
  if (!status) return null;
  for (const p of picks) {
    if (!p) continue;
    if (status.house && p.provider === status.house.id) return { kind: 'house', model: p.model, provider: p.provider };
    const row = status.providers.find((r) => r._id === p.provider);
    if (row) return { kind: row.kind, model: p.model, provider: p.provider };
  }
  if (!status.active) return null;
  const provider = status.active.kind === 'house' ? status.house?.id ?? null : status.providers.find((r) => r.active)?._id ?? null;
  return { kind: status.active.kind, model: status.active.model, provider };
}
