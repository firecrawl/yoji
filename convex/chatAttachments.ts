// The files on your messages in a chat with a model: a plain chat's (plainChats.ts) and yoji Agent's (agent.ts). The app
// uploads each to Convex storage first (plainChats:uploadUrl), and send checks them against the model the chat runs on
// (src/shared/chatFiles.ts). Each reply sends the chat's newest ones again within CHAT_FILES_MAX: a text file as its
// words in the message, which every model reads, and an image or PDF as bytes; an older one is named in its message's
// text instead.
import { ConvexError } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import type { ActionCtx, MutationCtx } from './_generated/server';
import { chatRuns, type AgentPick } from './models';
import type { TurnFile } from './providers/models';
import { CHAT_FILES_MAX, chatFileKind, chatFileRefusal, chatTakes } from '../src/shared/chatFiles';
import { mediaTypeOf, UPLOAD_MAX } from '../src/shared/uploads';

export type MessageFile = NonNullable<Doc<'agentMessages'>['files']>[number];

/**
 * Uploaded files as a message keeps them, each checked against the model a chat on `pick` runs on: refused when it can't
 * read one, when one never uploaded, or when there are too many or they add up past CHAT_FILES_MAX.
 */
export async function attachedFiles(ctx: MutationCtx, pick: AgentPick | null | undefined, files: readonly { storageId: Id<'_storage'>; name: string }[]): Promise<MessageFile[]> {
  if (!files.length) return [];
  if (files.length > UPLOAD_MAX) throw new ConvexError(`Attach at most ${UPLOAD_MAX} files to one message`);
  const runs = await chatRuns(ctx, pick), takes = runs ? chatTakes(runs.kind, runs.model) : chatTakes('', '');
  const out: MessageFile[] = [];
  for (const f of files) {
    const meta = await ctx.db.system.get(f.storageId);
    if (!meta) throw new ConvexError(`${f.name} didn’t upload. Attach it again.`);
    const type = meta.contentType || mediaTypeOf({ name: f.name }), why = chatFileRefusal(takes, { name: f.name, type, size: meta.size }, runs?.model);
    if (why) throw new ConvexError(why);
    out.push({ storageId: f.storageId, name: f.name, type, bytes: meta.size });
  }
  if (out.reduce((n, f) => n + f.bytes, 0) > CHAT_FILES_MAX) throw new ConvexError(`One message’s files can add up to ${CHAT_FILES_MAX / 1024 / 1024} MB`);
  return out;
}

function base64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** A text file as the model reads it inside the message: its name, then its words. */
export const textFileBlock = (name: string, text: string): string => `<file name="${name.replace(/"/g, "'")}">\n${text.replace(/\s+$/, '')}\n</file>`;

/**
 * Each message's files as the model gets them, in the order given, within CHAT_FILES_MAX for the newest: an image's or
 * a PDF's bytes, and a text file's words, which go in `note` for the message's text. A line in `note` names the rest
 * (or any no longer in storage).
 */
export async function turnFiles(ctx: ActionCtx, messages: readonly { files?: readonly MessageFile[] }[]): Promise<{ files: TurnFile[]; note: string }[]> {
  let room = CHAT_FILES_MAX;
  const sent = new Set<string>();
  for (const m of [...messages].reverse()) for (const f of m.files ?? []) if (f.bytes <= room) (room -= f.bytes), sent.add(f.storageId);
  return Promise.all(messages.map(async (m) => {
    const files: TurnFile[] = [], texts: string[] = [], left: string[] = [];
    for (const f of m.files ?? []) {
      const blob = sent.has(f.storageId) ? await ctx.storage.get(f.storageId) : null;
      if (!blob) left.push(f.name);
      else if (chatFileKind(f) === 'text') texts.push(textFileBlock(f.name, await blob.text()));
      else files.push({ type: f.type, name: f.name, data: base64(await blob.arrayBuffer()) });
    }
    return { files, note: [...texts, left.length ? `(Attached ${left.join(', ')} earlier, not sent again with this message.)` : ''].filter(Boolean).join('\n\n') };
  }));
}

/** Deletes a message's files from storage, skipping any already gone (a Try again sends the same files in a new message). */
export async function deleteFiles(ctx: MutationCtx, files: readonly MessageFile[] | undefined): Promise<void> {
  for (const f of files ?? []) if (await ctx.db.system.get(f.storageId)) await ctx.storage.delete(f.storageId);
}
