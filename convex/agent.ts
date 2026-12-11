// yoji Agent: a chat that reads and changes yoji through the tools in src/shared/agent.ts. Models are called
// text-only, so every provider in Settings › Chats works: each model step is a JSON object naming tools; this file
// runs the loop, executes writes through the same runOp the apps use, and keeps each reply's change cards with their undo.
import { ConvexError, v, type Infer } from 'convex/values';
import type { WithoutSystemFields } from 'convex/server';
import { ATTACH_MAX, contextRefs, plainMentions, type Mention } from '../src/shared/agentMentions';
import { CallError, dateCheckNote, dateChecks, itemRef, needsApproval, parseStep, planCalls, planDraft, planHandoff, readsUntrusted, runRead, sourceLinks, sourceSpecs, systemPrompt, toolDraft, toolSpec, userTurn, type AgentCall, type Attached, type ChangeLine, type DocRef, type Plan, type SourceSpec, type ToolSpec, type WCaptain, type World } from '../src/shared/agent';
import { namedRefs, withoutFormatTalk } from '../src/shared/agentReply';
import { runsWithoutAsking } from '../src/shared/toolTrust';
import { TAG_COLORS } from '../src/shared/edits';
import { resolveTarget, SEND_MAX, targetLabel, type SlackTarget } from '../src/shared/slackSend';
import { callName } from '../src/shared/profile';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalAction, internalMutation, internalQuery, type ActionCtx, type MutationCtx, type QueryCtx } from './_generated/server';
import { generate, type ChatTurn } from './ai';
import { agentApplied, agentCard, agentContext, readBase, sourceLink } from './agentSchema';
import { loadGuidance } from './agentGuidance';
import { appliedInstructions, guidancePrompt, READ_SKILL, readSkill, readSkillSpec, slashSkill, type Applied } from '../src/shared/agentGuidance';
import { ownSlack, threadLines } from './inbox';
import { accessToken } from './integrations';
import { slack } from './providers';
import { convexExtensions } from './extensions';
import { compact } from './providers/shared';
import { runOp, userAction, userMutation, userQuery, type UndoEntry } from './lib';
import { profileName, userLanguage, userZone } from './prefs';
import { isLang } from '../src/shared/i18n';
import { restoreEntries } from './undo';
import * as mcp from './providers/mcp';
import { agentSources, openServer, type AgentSources } from './toolSources';
import { capyAdapter, capyConn, capyConnected } from './adapters/capy';
import { CANVAS } from '../src/shared/canvasAgent';
import { makePick } from './models';
import { agentStepsOnly, STEP_HINT, toolCallsOnly, withoutAgentSteps, withoutToolCalls } from '../src/shared/toolCallText';
import { WEB_NAMES } from '../src/shared/webSearch';
import { asRead, endStalled, stalled, startTurn, UNFINISHED } from './turns';
import { nudgePush } from './push';
import { isDocRead, isDocWrite, runDocCalls, type ReadBase } from './agentDocuments';
import { decideHunks, reviewNote, reviewOf, reviewSummary } from './agentReview';
import { fetchFile, findFiles, readFile, type FoundFile } from './agentFiles';
import { attachedFiles, deleteFiles, turnFiles, type MessageFile } from './chatAttachments';
import type { AgentPick } from './models';

/** A model the composer picked: a connected provider's id, or the house model's, and the model on it. */
const chatModel = v.object({ provider: v.string(), model: v.string() });

type Card = Infer<typeof agentCard>;
type Link = NonNullable<Card['links']>[number];
type PlaybookDoc = WithoutSystemFields<Doc<'playbooks'>>;

/**
 * The turns with a note from yoji added to the system prompt, for one call: never a user turn, so the model can't take
 * it for the person's words and answer it ("you're right, that wasn't JSON"). The system prompt, because every route
 * takes a system message at the start and not every one takes it later.
 */
const withNote = (msgs: ChatTurn[], note: string): ChatTurn[] => [{ ...msgs[0]!, content: `${msgs[0]!.content}\n\n${note}` }, ...msgs.slice(1)];

/** Per turn: model steps, tool calls, and wall time. The house model takes 50 messages, so history is kept short too. */
const MAX_STEPS = 8, MAX_CALLS = 30, MAX_MS = 150_000, HISTORY = 16;
/** The most of one source tool's answer the model sees. */
const SOURCE_CHARS = 4000;
/** The newest Inbox items the agent can see. */
const INBOX = 120;

async function loadWorld(ctx: QueryCtx, today: string): Promise<World> {
  const [tasks, sessions, projects, tags, playbooks, inbox] = await Promise.all([
    ctx.db.query('tasks').collect(),
    ctx.db.query('sessions').collect(),
    ctx.db.query('projects').collect(),
    ctx.db.query('tags').collect(),
    ctx.db.query('playbooks').collect(),
    ctx.db.query('inbox').withIndex('by_created').order('desc').filter((q) => q.eq(q.field('archived'), false)).take(INBOX),
  ]);
  return {
    tasks: tasks.map(({ _creationTime, ...t }) => t),
    sessions: sessions.map((s) => ({ _id: s._id, day: s.day, start: s.start, end: s.end, title: s.title })),
    projects: projects.map((p) => ({ _id: p._id, name: p.name, color: p.color, createdAt: p.createdAt })),
    tags: tags.map((t) => ({ name: t.name })),
    playbooks: playbooks.map((p) => ({ _id: p._id, name: p.name, instructions: p.instructions, steps: p.steps, updatedAt: p.updatedAt })),
    inbox: inbox.map((i) => ({
      _id: i._id, provider: i.provider, kind: i.kind, title: i.title.slice(0, 300), body: i.body.slice(0, 2000), author: i.author, context: i.context, url: i.url, createdAt: i.createdAt, read: i.read,
      ...(i.taskId ? { taskId: i.taskId } : {}),
      ...(i.due ? { due: i.due } : {}),
      ...(i.comments?.length ? { comments: i.comments.slice(-5).map((c) => ({ author: c.author, text: c.text.slice(0, 600) })) } : {}),
      ...(i.kind === 'question' && !i[CANVAS]?.answeredAt ? { asks: true } : {}),
    })),
    today,
    me: await profileName(ctx),
  };
}

/** Runs a plan's items in order. Returns the undo (newest change first) and the tasks it created, by call key. */
async function execute(ctx: MutationCtx, plan: Plan): Promise<{ undo: UndoEntry[]; playbooks: { id: string; before: PlaybookDoc | null }[]; links: Link[]; created: Map<string, { id: string; num: number }> }> {
  const groups: UndoEntry[][] = [], playbooks: { id: string; before: PlaybookDoc | null }[] = [], links: Link[] = [];
  const projects = new Map<string, string>(), created = new Map<string, { id: string; num: number }>();
  const project = (id: string | null | undefined) => (id?.startsWith('new:') ? projects.get(id.slice(4)) ?? null : id);
  for (const item of plan.items) {
    if (item.kind === 'project') {
      const all = await ctx.db.query('projects').collect();
      const id = await ctx.db.insert('projects', { name: item.name, color: TAG_COLORS[all.length % TAG_COLORS.length], order: all.reduce((m, p) => Math.max(m, p.order), -1) + 1, createdAt: Date.now() });
      projects.set(item.name, id);
      groups.push([{ table: 'projects', id, before: null }]);
      continue;
    }
    if (item.kind === 'playbook') {
      const prior = await ctx.db.query('playbooks').withIndex('by_name', (q) => q.eq('name', item.name)).first();
      const now = Date.now(), fields = { name: item.name, instructions: item.instructions, steps: item.steps, updatedAt: now };
      if (prior) {
        const { _id, _creationTime, ...before } = prior;
        await ctx.db.replace(prior._id, { ...fields, createdAt: prior.createdAt });
        playbooks.push({ id: _id, before });
      } else playbooks.push({ id: await ctx.db.insert('playbooks', { ...fields, createdAt: now }), before: null });
      continue;
    }
    const op = item.op;
    if (op.kind === 'createTask' && op.task.project) {
      const p = project(op.task.project);
      op.task = { ...op.task, ...(p ? { project: p } : { project: undefined }) };
      if (!p) delete op.task.project;
    }
    if (op.kind === 'updateTask' && op.patch.project !== undefined) op.patch = { ...op.patch, project: project(op.patch.project) ?? null };
    const r = await runOp(ctx, op, 'agent');
    groups.push(r.undo);
    if (op.kind === 'createTask' && r.taskId) {
      const t = await ctx.db.get(r.taskId as Id<'tasks'>);
      if (t) created.set(item.key, { id: t._id, num: t.num });
      const iid = item.item ? ctx.db.normalizeId('inbox', item.item) : null, source = iid && (await ctx.db.get(iid));
      if (source) {
        links.push({ item: source._id, ...(source.taskId ? { before: source.taskId } : {}) });
        await ctx.db.patch(source._id, { taskId: r.taskId, read: true });
      }
    }
  }
  return { undo: groups.reverse().flat(), playbooks, links, created };
}

/** The card's lines with the numbers of the tasks it created, so they read "+ YJ-52 …" and open. */
const labelled = (lines: ChangeLine[], created: Map<string, { id: string; num: number }>): ChangeLine[] =>
  lines.map((l) => {
    const c = created.get(l.key);
    return c && !l.sub ? { ...l, task: c.id, label: `YJ-${c.num}` } : l;
  });

/** Plans and runs calls as one applied card. */
async function applyCalls(ctx: MutationCtx, calls: AgentCall[], skip: string[], id: string, bases: ReadBase[] = []): Promise<Card> {
  if (calls.length && calls.every((c) => isDocWrite(c.tool))) {
    await runDocCalls(ctx, calls, bases, true, skip);
    const done = await runDocCalls(ctx, calls, bases, false, skip);
    return { id, kind: calls.some((c) => c.tool === 'deleteDocument') ? 'delete' : 'edit', state: 'applied', lines: done.lines, calls, undo: done.undo };
  }
  const plan = planCalls(await loadWorld(ctx, ''), calls, skip);
  const { undo, playbooks, links, created } = await execute(ctx, plan);
  return { id, kind: plan.deletes ? 'delete' : 'edit', state: 'applied', lines: labelled(plan.lines, created), calls, undo, ...(playbooks.length ? { playbooks } : {}), ...(links.length ? { links } : {}) };
}

async function cardOf(ctx: MutationCtx, messageId: string, cardId: string): Promise<{ m: Doc<'agentMessages'>; i: number }> {
  const id = ctx.db.normalizeId('agentMessages', messageId), m = id && (await ctx.db.get(id));
  const i = m ? m.cards.findIndex((c) => c.id === cardId) : -1;
  if (!m || i < 0) throw new ConvexError('That change card no longer exists');
  return { m, i };
}

const withCard = (m: Doc<'agentMessages'>, i: number, card: Card) => m.cards.map((c, j) => (j === i ? card : c));

/* ---------- what the apps call ---------- */

/**
 * The 40 newest chats, each with `working` (its last reply is still going), `stalled` (its run ended without finishing it,
 * convex/turns.ts) and `repliedAt` (when its last reply finished; none while it works, or when you stopped it), from its
 * last message. The Mac's tabs and History mark a chat
 * that's working or has a reply you haven't seen from these.
 */
export const chats = userQuery({
  args: {},
  handler: async (ctx) =>
    Promise.all((await ctx.db.query('agentChats').withIndex('by_updated').order('desc').filter((q) => q.neq(q.field('plain'), true)).take(40)).map(async (c) => {
      const last = await ctx.db.query('agentMessages').withIndex('by_chat', (q) => q.eq('chatId', c._id)).order('desc').first();
      const dead = !!last && (await stalled(ctx, last)), working = last?.status === 'working' && !dead;
      const repliedAt = last?.role === 'assistant' && !working && !dead && !last.stopped ? last.doneAt ?? last.createdAt : undefined;
      return { _id: c._id, title: c.title, updatedAt: c.updatedAt, working, ...(dead ? { stalled: true } : {}), ...(repliedAt ? { repliedAt } : {}), ...(c.model ? { model: { provider: c.model.provider, model: c.model.model } } : {}) };
    })),
});

export const messages = userQuery({
  args: { chatId: v.string() },
  handler: async (ctx, { chatId }) => {
    const id = ctx.db.normalizeId('agentChats', chatId);
    if (!id) return [];
    const rows = await ctx.db.query('agentMessages').withIndex('by_chat', (q) => q.eq('chatId', id)).collect();
    const read = await Promise.all(rows.map(async (m) => asRead(m, await stalled(ctx, m))));
    return Promise.all(read.map(async ({ cards, files, runId: _runId, ...m }) => ({
      ...m,
      cards: cards.map(({ undo, playbooks, links, calls, bases, reviewSteps, ...c }) => ({ ...c, undoable: !!(undo?.length || playbooks?.length || links?.length) })),
      ...(files ? { files: await Promise.all(files.map(async ({ storageId, ...f }) => ({ ...f, url: await ctx.storage.getUrl(storageId) }))), fileIds: files.map((f) => f.storageId as string) } : {}),
    })));
  },
});

/**
 * Adds your message and a reply that fills in as the agent works. Starts a chat when there's no chatId, on `model` when
 * the composer picked one. The apps keep
 * a message on the device until this answers and send it again after a relaunch, so a requestId already here answers
 * with the turn it made instead of making another. `files` are uploaded images and PDFs, checked as a plain chat's are
 * (chatAttachments.ts) against the model the chat runs on.
 */
export const send = userMutation({
  args: { chatId: v.optional(v.string()), text: v.string(), context: v.optional(agentContext), today: v.string(), timezone: v.string(), language: v.optional(v.string()), requestId: v.optional(v.string()), model: v.optional(chatModel), files: v.optional(v.array(v.object({ storageId: v.id('_storage'), name: v.string() }))) },
  handler: async (ctx, { chatId, text, context, today, timezone, language, requestId, model, files = [] }) => {
    if (requestId) {
      const had = await ctx.db.query('agentMessages').withIndex('by_request', (q) => q.eq('requestId', requestId)).first();
      if (had) {
        const reply = await ctx.db.query('agentMessages').withIndex('by_chat', (q) => q.eq('chatId', had.chatId)).filter((q) => q.and(q.eq(q.field('role'), 'assistant'), q.gt(q.field('_creationTime'), had._creationTime))).first();
        return { chatId: had.chatId as string, messageId: (reply?._id ?? had._id) as string };
      }
    }
    const body = text.trim();
    if (!body && !files.length) throw new ConvexError('Type a message');
    if (body.length > 8000) throw new ConvexError('That message is too long');
    const now = Date.now();
    let chat = chatId ? ctx.db.normalizeId('agentChats', chatId) : null;
    const row = chat ? await ctx.db.get(chat) : null;
    if (row?.plain) throw new ConvexError('That chat is a plain chat in Agents');
    const pick = row ? (row.model as AgentPick | undefined) : model ? await makePick(ctx, model.provider, model.model) : null;
    const attached = await attachedFiles(ctx, pick, files);
    if (chat) {
      const last = await ctx.db.query('agentMessages').withIndex('by_chat', (q) => q.eq('chatId', chat!)).order('desc').first();
      if (last?.status === 'working') {
        if (!(await stalled(ctx, last))) throw new ConvexError('yoji Agent is still answering');
        await endStalled(ctx, last);
      }
      await ctx.db.patch(chat, { updatedAt: now });
    } else {
      chat = await ctx.db.insert('agentChats', { title: (plainMentions(body) || files[0]!.name).replace(/\s+/g, ' ').slice(0, 60), createdAt: now, updatedAt: now, ...(pick ? { model: pick } : {}) });
    }
    await ctx.db.insert('agentMessages', { chatId: chat, role: 'user', text: body, status: 'done', steps: [], cards: [], ...(context ? { context } : {}), ...(attached.length ? { files: attached } : {}), ...(requestId ? { requestId } : {}), createdAt: now });
    const reply = await ctx.db.insert('agentMessages', { chatId: chat, role: 'assistant', text: '', status: 'working', steps: [], cards: [], today, timezone, ...(isLang(language) ? { language } : {}), createdAt: now + 1 });
    await startTurn(ctx, reply, internal.agent.run);
    return { chatId: chat as string, messageId: reply as string };
  },
});

/** Runs a proposal, minus the lines you unticked, as one undo step. */
export const applyCard = userMutation({
  args: { messageId: v.string(), cardId: v.string(), skip: v.array(v.string()) },
  handler: async (ctx, { messageId, cardId, skip }) => {
    const { m, i } = await cardOf(ctx, messageId, cardId), card = m.cards[i];
    if (card.state !== 'proposed') throw new ConvexError('That proposal was already handled');
    if (card.review) {
      const r = await decideHunks(ctx, m, i, 'accepted', undefined, undefined, true);
      return r.ok ? { ok: true as const } : { ok: false as const, error: 'part of it changed since yoji Agent read it' };
    }
    try {
      const done = await applyCalls(ctx, card.calls, skip, card.id, card.bases);
      await ctx.db.patch(m._id, { cards: withCard(m, i, { ...done, ...(card.after === undefined ? {} : { after: card.after }), appliedAt: Date.now() }) });
      return { ok: true as const };
    } catch (e) {
      if (!(e instanceof CallError)) throw e;
      await ctx.db.patch(m._id, { cards: withCard(m, i, { ...card, error: `Couldn’t apply: ${e.message}` }) });
      return { ok: false as const, error: e.message };
    }
  },
});

export const discardCard = userMutation({
  args: { messageId: v.string(), cardId: v.string() },
  handler: async (ctx, { messageId, cardId }) => {
    const { m, i } = await cardOf(ctx, messageId, cardId);
    if (m.cards[i].state !== 'proposed' && m.cards[i].state !== 'drafted') return null;
    if (m.cards[i].review) return void (await decideHunks(ctx, m, i, 'rejected', undefined, undefined, true)), null;
    await ctx.db.patch(m._id, { cards: withCard(m, i, { ...m.cards[i], state: 'discarded' }) });
    return null;
  },
});

/** Puts back what an applied card changed: the same restore ⌘Z uses, plus any playbook it saved and any Inbox link. */
async function revert(ctx: MutationCtx, card: Card): Promise<Card> {
  await restoreEntries(ctx, card.undo ?? []);
  for (const p of card.playbooks ?? []) {
    const id = ctx.db.normalizeId('playbooks', p.id), cur = id && (await ctx.db.get(id));
    if (!p.before) {
      if (cur) await ctx.db.delete(cur._id);
    } else if (cur) await ctx.db.replace(cur._id, p.before);
    else await ctx.db.insert('playbooks', p.before);
  }
  for (const l of card.links ?? []) {
    const id = ctx.db.normalizeId('inbox', l.item), cur = id && (await ctx.db.get(id));
    if (cur) await ctx.db.patch(cur._id, { taskId: l.before });
  }
  return { ...card, state: 'undone', undo: [], playbooks: [], links: [] };
}

export const undoCard = userMutation({
  args: { messageId: v.string(), cardId: v.string() },
  handler: async (ctx, { messageId, cardId }) => {
    const { m, i } = await cardOf(ctx, messageId, cardId), card = m.cards[i];
    if (card.state !== 'applied') return { ok: false };
    await ctx.db.patch(m._id, { cards: withCard(m, i, await revert(ctx, card)) });
    return { ok: true };
  },
});

/** Slack's answer as one line, for a card or the model. */
const why = (e: unknown) => (e instanceof ConvexError ? String(e.data) : e instanceof Error ? e.message.split('\n')[0]! : String(e));

/**
 * The only way a yoji Agent Slack message leaves yoji: you pressed Send on its card. The app sends the card's
 * `sendKey`, which the agent loop never sees or passes, and the loop has no path to this action. It posts as you from
 * yoji's own Slack app, with `text` if you edited it. The card turns sent first, so a second press
 * can't post it twice; if Slack refuses, it goes back to drafted with the reason.
 */
export const sendSlackCard = userAction({
  args: { messageId: v.string(), cardId: v.string(), sendKey: v.string(), text: v.optional(v.string()) },
  handler: async (ctx, { messageId, cardId, sendKey, text }): Promise<{ channel: string; ts: string; permalink?: string }> => {
    const out = await ctx.runMutation(internal.agent.claimSlack, { messageId, cardId, sendKey, ...(text !== undefined ? { text } : {}) });
    try {
      const { token } = await ownSlack(ctx);
      const sent = await slack.send(slack.direct(token), out.target, out.text);
      await ctx.runMutation(internal.agent.slackSent, { messageId, cardId, sent });
      return sent;
    } catch (e) {
      await ctx.runMutation(internal.agent.slackSent, { messageId, cardId, error: why(e) });
      throw new ConvexError(`Couldn’t send: ${why(e)}`);
    }
  },
});

export const claimSlack = internalMutation({
  args: { messageId: v.string(), cardId: v.string(), sendKey: v.string(), text: v.optional(v.string()) },
  handler: async (ctx, { messageId, cardId, sendKey, text }) => {
    const { m, i } = await cardOf(ctx, messageId, cardId), card = m.cards[i], d = card.draft;
    if (card.kind !== 'slack' || !d?.target) throw new ConvexError('That isn’t a Slack message');
    if (!d.sendKey || d.sendKey !== sendKey) throw new ConvexError('Send that message from its card');
    if (card.state !== 'drafted') throw new ConvexError(card.state === 'sent' ? 'That message was already sent' : 'That message was discarded');
    const body = (text ?? d.text).trim();
    if (!body) throw new ConvexError('Write a message first');
    if (body.length > SEND_MAX) throw new ConvexError(`A Slack message from yoji is at most ${SEND_MAX} characters`);
    await ctx.db.patch(m._id, { cards: withCard(m, i, { ...card, state: 'sent', error: undefined, draft: { ...d, text: body } }) });
    return { target: d.target, text: body };
  },
});

/** Where a sent card's message landed, or why Slack refused it (the card goes back to drafted). */
export const slackSent = internalMutation({
  args: { messageId: v.string(), cardId: v.string(), sent: v.optional(v.object({ channel: v.string(), ts: v.string(), permalink: v.optional(v.string()) })), error: v.optional(v.string()) },
  handler: async (ctx, { messageId, cardId, sent, error }) => {
    const { m, i } = await cardOf(ctx, messageId, cardId), card = m.cards[i];
    await ctx.db.patch(m._id, { cards: withCard(m, i, sent ? { ...card, draft: { ...card.draft!, sent } } : { ...card, state: 'drafted', error: `Couldn’t send: ${error}` }) });
    return null;
  },
});

/**
 * The only way a source tool that asks first runs: you pressed Run on its card. Like Send on a Slack card, it takes the
 * card's key, which goes to the app and never to the model, and the loop has no path here. It runs exactly the
 * arguments the card shows, on the source the card names, and only while that source still allows the tool; the card
 * turns sent first so a second press can't run it twice, and goes back to drafted with the reason if the tool fails.
 */
export const runToolCard = userAction({
  args: { messageId: v.string(), cardId: v.string(), sendKey: v.string() },
  handler: async (ctx, { messageId, cardId, sendKey }): Promise<{ result: string }> => {
    const job = await ctx.runMutation(internal.agent.claimTool, { messageId, cardId, sendKey });
    try {
      const found = await ctx.runQuery(internal.toolSources.forRun, { id: job.source });
      if (!found) throw new ConvexError('That source isn’t connected any more');
      if (!found.source.tools.some((x) => x.name === job.tool)) throw new ConvexError(`${found.source.name} no longer allows ${job.tool}`);
      const text = await mcp.callTool(await openServer(found.source), job.tool, job.args, found.guarded);
      const result = (text ? clipText(text) : `${found.source.name} returned nothing.`);
      await ctx.runMutation(internal.agent.toolRan, { messageId, cardId, result });
      return { result };
    } catch (e) {
      await ctx.runMutation(internal.agent.toolRan, { messageId, cardId, error: why(e) });
      throw new ConvexError(`Couldn’t run it: ${why(e)}`);
    }
  },
});

export const claimTool = internalMutation({
  args: { messageId: v.string(), cardId: v.string(), sendKey: v.string() },
  handler: async (ctx, { messageId, cardId, sendKey }) => {
    const { m, i } = await cardOf(ctx, messageId, cardId), card = m.cards[i], d = card.draft;
    if (card.kind !== 'tool' || !d?.run || card.calls.length !== 1) throw new ConvexError('That isn’t a tool call');
    if (!d.sendKey || d.sendKey !== sendKey) throw new ConvexError('Run that tool from its card');
    if (card.state !== 'drafted') throw new ConvexError(card.state === 'sent' ? 'That tool already ran' : 'That tool call was discarded');
    await ctx.db.patch(m._id, { cards: withCard(m, i, { ...card, state: 'sent', error: undefined }) });
    return { source: d.run.source, tool: d.run.tool, args: (card.calls[0]!.args ?? {}) as Record<string, unknown> };
  },
});

/** What a run tool answered, or why it failed (the card goes back to drafted). */
export const toolRan = internalMutation({
  args: { messageId: v.string(), cardId: v.string(), result: v.optional(v.string()), error: v.optional(v.string()) },
  handler: async (ctx, { messageId, cardId, result, error }) => {
    const { m, i } = await cardOf(ctx, messageId, cardId), card = m.cards[i], d = card.draft!;
    await ctx.db.patch(m._id, { cards: withCard(m, i, result !== undefined ? { ...card, draft: { ...d, run: { ...d.run!, result } } } : { ...card, state: 'drafted', error: `Couldn’t run it: ${error}` }) });
    return null;
  },
});

/** Deletes a sent card's message from Slack (chat.delete with your token); the card reads Deleted from Slack. */
export const deleteSlackCard = userAction({
  args: { messageId: v.string(), cardId: v.string() },
  handler: async (ctx, { messageId, cardId }): Promise<{ ok: boolean }> => {
    const card = await ctx.runQuery(internal.agent.slackCard, { messageId, cardId });
    const at = card?.state === 'sent' ? card.draft?.sent : undefined;
    if (!at) return { ok: false };
    try {
      const { token } = await ownSlack(ctx);
      await slack.remove(slack.direct(token), at.channel, at.ts);
    } catch (e) {
      throw new ConvexError(`Couldn’t delete it: ${why(e)}`);
    }
    await ctx.runMutation(internal.agent.slackDeleted, { messageId, cardId });
    return { ok: true };
  },
});

export const slackCard = internalQuery({
  args: { messageId: v.string(), cardId: v.string() },
  handler: async (ctx, { messageId, cardId }) => {
    const id = ctx.db.normalizeId('agentMessages', messageId), m = id && (await ctx.db.get(id));
    return m?.cards.find((c) => c.id === cardId && c.kind === 'slack') ?? null;
  },
});

export const slackDeleted = internalMutation({
  args: { messageId: v.string(), cardId: v.string() },
  handler: async (ctx, { messageId, cardId }) => {
    const { m, i } = await cardOf(ctx, messageId, cardId);
    await ctx.db.patch(m._id, { cards: withCard(m, i, { ...m.cards[i], state: 'undone' }) });
    return null;
  },
});

export const deleteChat = userMutation({
  args: { chatId: v.string() },
  handler: async (ctx, { chatId }) => {
    const id = ctx.db.normalizeId('agentChats', chatId);
    if (!id) return null;
    for (const m of await ctx.db.query('agentMessages').withIndex('by_chat', (q) => q.eq('chatId', id)).collect()) {
      await deleteFiles(ctx, m.files);
      await ctx.db.delete(m._id);
    }
    await ctx.db.delete(id);
    return null;
  },
});

/**
 * Stops the reply that's still working in this chat: it keeps the steps and cards it has, and the loop ends at its next
 * step. `seen` is what the app showed when you pressed Stop (its steps and cards, and when, by the app's clock). A
 * Stop pressed offline arrives after the reply went on, or even finished: whatever came after what he saw is taken
 * back, changes undone and proposals discarded, and the answer that followed is dropped, so Stop means what it showed.
 */
export const stop = userMutation({
  args: { chatId: v.string(), messageId: v.optional(v.string()), seen: v.optional(v.object({ steps: v.number(), cards: v.number(), at: v.number() })) },
  handler: async (ctx, { chatId, messageId, seen }) => {
    const id = ctx.db.normalizeId('agentChats', chatId);
    if (!id) return null;
    const named = messageId ? ctx.db.normalizeId('agentMessages', messageId) : null;
    const m = named ? await ctx.db.get(named) : await ctx.db.query('agentMessages').withIndex('by_chat', (q) => q.eq('chatId', id)).order('desc').first();
    if (!m || m.chatId !== id || m.role !== 'assistant' || m.stopped) return null;
    if (m.status !== 'working' && !seen) return null;
    const now = Date.now();
    const cards: Card[] = [];
    for (const [i, c] of m.cards.entries()) {
      if (!seen || i < seen.cards) cards.push(c);
      else if (c.state === 'applied') cards.push(await revert(ctx, c));
      else cards.push(c.state === 'proposed' || c.state === 'drafted' ? { ...c, state: 'discarded' } : c);
    }
    const late = m.status !== 'working';
    await ctx.db.patch(m._id, {
      status: 'done',
      stopped: true,
      doneAt: seen ? Math.min(now, Math.max(m.createdAt, seen.at)) : now,
      cards,
      ...(late ? { text: '', choices: undefined, sources: undefined } : {}),
    });
    await ctx.db.patch(id, { updatedAt: now });
    return null;
  },
});

/* ---------- the loop ---------- */

export const turn = internalQuery({
  args: { messageId: v.id('agentMessages') },
  handler: async (ctx, { messageId }) => {
    const reply = await ctx.db.get(messageId);
    if (!reply) return null;
    const all = await ctx.db.query('agentMessages').withIndex('by_chat', (q) => q.eq('chatId', reply.chatId)).collect();
    const at = all.findIndex((m) => m._id === messageId);
    const [world, tools, slackRows, capy, captainRows, { rows: _rows, ...guidance }] = await Promise.all([loadWorld(ctx, reply.today ?? ''), agentSources(ctx), ctx.db.query('connections').withIndex('by_provider', (q) => q.eq('provider', 'slack')).collect(), capyConnected(ctx), ctx.db.query('captains').collect(), loadGuidance(ctx)]);
    const before = all.slice(Math.max(0, at - HISTORY), at), ask = before[before.length - 1];
    const untrusted = before.some((m) => m.untrusted) || ask?.context?.kind === 'item';
    const captains = capy ? captainRows.filter((c) => c.status !== 'archived').map((c) => ({ id: c.id, name: c.name })) : null;
    return { reply, before, world, tools, slack: slackRows.some((c) => !!c.accessToken), untrusted, captains, guidance, zone: await userZone(ctx), language: isLang(reply.language) ? reply.language : await userLanguage(ctx) };
  },
});

/** Whether the reply is still working; false once it finished or you stopped it. */
export const live = internalQuery({
  args: { messageId: v.id('agentMessages') },
  handler: async (ctx, { messageId }) => (await ctx.db.get(messageId))?.status === 'working',
});

export const world = internalQuery({ args: { today: v.string() }, handler: (ctx, { today }) => loadWorld(ctx, today) });

export const progress = internalMutation({
  args: { messageId: v.id('agentMessages'), step: v.optional(v.string()), card: v.optional(agentCard), untrusted: v.optional(v.boolean()) },
  handler: async (ctx, { messageId, step, card, untrusted }) => {
    const m = await ctx.db.get(messageId);
    if (!m || m.status !== 'working') return null;
    await ctx.db.patch(messageId, { steps: step ? [...m.steps, step] : m.steps, cards: card ? [...m.cards, { ...card, after: m.steps.length }] : m.cards, ...(untrusted ? { untrusted } : {}) });
    for (const r of card?.review ?? []) await ctx.db.insert('agentReviews', { doc: r.doc, messageId, cardId: card!.id });
    return null;
  },
});

export const commit = internalMutation({
  args: { messageId: v.id('agentMessages'), calls: v.array(v.object({ tool: v.string(), args: v.any() })), cardId: v.string(), bases: v.optional(v.array(readBase)) },
  handler: async (ctx, { messageId, calls, cardId, bases }) => {
    const m = await ctx.db.get(messageId);
    if (!m) return { error: 'The reply is gone' };
    if (m.status !== 'working') return { error: 'The reply was stopped' };
    try {
      const card = await applyCalls(ctx, calls, [], cardId, bases);
      await ctx.db.patch(messageId, { cards: [...m.cards, { ...card, after: m.steps.length }] });
      return { lines: card.lines };
    } catch (e) {
      if (e instanceof CallError) return { error: e.message };
      throw e;
    }
  },
});

/**
 * Checks Documents writes without making them, for a proposal card (every delete waits for Delete on its card), against
 * the versions the agent read, which its block numbers refer to. Answers the bases the card keeps for Apply.
 */
export const planDocs = internalMutation({
  args: { calls: v.array(v.object({ tool: v.string(), args: v.any() })), bases: v.optional(v.array(readBase)) },
  handler: async (ctx, { calls, bases = [] }) => {
    try {
      const { lines, read } = await runDocCalls(ctx, calls, bases, true);
      const kept = read.filter((b) => lines.some((l) => l.doc === b.id));
      const review = reviewSummary(reviewOf({ kind: 'edit', calls, lines, bases: kept }));
      return { lines, bases: kept, ...(review ? { review } : {}) };
    } catch (e) {
      if (e instanceof CallError) return { error: e.message };
      throw e;
    }
  },
});

/**
 * Ends a reply, yoji Agent's or a plain chat's, on every route. Tool-call markup a model wrote as text never lands in it
 * (shared/toolCallText.ts, with a plain chat's web tool tags); a reply that was only or mostly markup ends as an error
 * that says it couldn't finish, which the apps draw with Try again.
 */
export const finish = internalMutation({
  args: { messageId: v.id('agentMessages'), text: v.string(), status: v.union(v.literal('done'), v.literal('error')), choices: v.optional(v.array(v.string())), sources: v.optional(v.array(sourceLink)), applied: v.optional(agentApplied) },
  handler: async (ctx, { messageId, ...rest }) => {
    const m = await ctx.db.get(messageId);
    if (!m || m.status !== 'working') return null;
    const plain = !!(await ctx.db.get(m.chatId))?.plain, tags = plain ? WEB_NAMES : [];
    const text = plain ? (toolCallsOnly(rest.text, tags) ? '' : withoutToolCalls(rest.text, tags)) : agentStepsOnly(rest.text) ? '' : withoutAgentSteps(rest.text);
    const empty = !text && !!rest.text.trim();
    await ctx.db.patch(messageId, { ...rest, ...(empty ? { text: plain ? UNFINISHED.plain : UNFINISHED.agent, status: 'error' as const } : { text }), doneAt: Date.now() });
    await ctx.db.patch(m.chatId, { updatedAt: Date.now() });
    if (plain) await nudgePush(ctx);
    return null;
  },
});

const lineText = (l: ChangeLine) => `${l.sub ? '  - ' : '- '}${l.label ? `${l.label} ` : ''}${l.text}${l.from !== undefined ? `: ${l.from} → ${l.to}` : ''}${l.when ? ` (${l.when})` : ''}`;

/** What an earlier reply said and did, for the next turn's history. */
function pastReply(m: Doc<'agentMessages'>): string {
  const cards = m.cards.map((c) => c.kind === 'tool' && c.draft
    ? `[${c.draft.to}: ${c.state === 'sent' ? (c.draft.run?.result !== undefined ? 'ran when they pressed Run' : 'running') : c.state === 'discarded' ? 'discarded, never ran' : 'waiting for Run, never ran'}]${c.draft.run?.result ? `\n${c.draft.run.result.slice(0, 1200)}` : ''}`
    : c.kind === 'handoff' && c.draft?.captain
    ? `[Brief for ${c.draft.to}${c.draft.captain.via ? ` (to route to ${c.draft.captain.via})` : ''}, ${c.state === 'sent' ? 'sent' : c.state === 'discarded' ? 'discarded, not sent' : 'waiting for Send, not sent'}]\n${c.draft.text.slice(0, 400)}`
    : c.kind === 'slack' && c.draft
    ? `[Slack message to ${c.draft.to}, ${c.state === 'sent' ? 'sent' : c.state === 'undone' ? 'sent, then deleted from Slack' : c.state === 'discarded' ? 'discarded, not sent' : 'waiting for Send, not sent'}]\n${c.draft.text.slice(0, 400)}`
    : c.draft
    ? `[${c.kind === 'reply' ? 'reply' : 'question'} drafted for ${c.draft.to}, not sent${c.state === 'discarded' ? ', discarded' : ''}]\n${c.draft.text.slice(0, 400)}`
    : c.review
    ? `[${reviewNote(c)}]\n${c.lines.map(lineText).join('\n')}`
    : `[${c.state === 'proposed' ? 'proposal waiting for Apply' : c.state === 'applied' ? (c.appliedAt ? 'proposal they applied with Apply' : 'applied') : c.state}]\n${c.lines.map(lineText).join('\n')}`);
  return [withoutFormatTalk(agentStepsOnly(m.text) ? '' : withoutAgentSteps(m.text)) || '(no reply)', ...cards].join('\n');
}

/** The note shown above the reply for a read. */
function readStep(call: AgentCall, found: string[]): string {
  if (call.tool === 'findTasks') return found.length ? `Found ${found.slice(0, 4).join(', ')}${found.length > 4 ? ` and ${found.length - 4} more` : ''}` : 'Searched tasks, no matches';
  if (call.tool === 'getTask') return `Read ${found[0]}`;
  if (call.tool === 'inbox') return found.length ? `Read ${found.length} Inbox item${found.length === 1 ? '' : 's'}` : 'Read the Inbox, nothing matched';
  return { listProjects: 'Read projects', listLabels: 'Read labels', listPlaybooks: 'Read playbooks' }[call.tool] ?? `Ran ${call.tool}`;
}

/** What one turn learned about your Documents and your Captains' files, kept between its steps. */
interface TurnFiles {
  /** The version of each document the agent read: editDocument's block numbers refer to it. */
  bases: Map<string, ReadBase>;
  /** Documents read or changed, which the reply cites so each one opens. */
  mine: { id: string; title: string }[];
  /** Captain files listed this turn, by ref. */
  found: FoundFile[];
  /** Captain files copied into yoji for this reply, cited as links that open them. */
  links: { url: string; name: string }[];
}

const cite = (f: TurnFiles, id: string, title: string) => {
  const had = f.mine.find((x) => x.id === id);
  if (had) had.title = title;
  else f.mine.push({ id, title });
};

/**
 * The tasks and documents a message was sent with (the context chip and its @ chips), read for the turn: a document
 * the way getDocument reads it, so its version is the one editDocument's block numbers refer to.
 */
async function readSent(ctx: ActionCtx, world: World, refs: readonly Mention[], f: TurnFiles): Promise<Attached[]> {
  return Promise.all(refs.map(async (m): Promise<Attached> => {
    try {
      if (m.kind === 'task') return { ...m, text: runRead(world, { tool: 'getTask', args: { task: m.id } }).text };
      const r = await ctx.runQuery(internal.agentDocuments.read, { doc: m.id });
      f.bases.set(r.base.id, r.base);
      return { ...m, label: r.base.title, text: r.text };
    } catch {
      return { ...m, text: null };
    }
  }));
}

/** A Documents read or a Captain-file read. */
async function readMine(ctx: ActionCtx, c: AgentCall, f: TurnFiles): Promise<{ text: string; step: string }> {
  const a = c.args ?? {};
  if (c.tool === 'listDocuments') {
    const r = await ctx.runQuery(internal.agentDocuments.list, { folder: a.folder, limit: a.limit });
    return { text: r.text, step: r.count ? `Listed ${r.count} document${r.count === 1 ? '' : 's'}` : 'Listed Documents, none there' };
  }
  if (c.tool === 'findDocuments') {
    const r = await ctx.runQuery(internal.agentDocuments.search, { text: a.text, limit: a.limit });
    return { text: r.text, step: r.found.length ? `Found ${r.found.slice(0, 3).map((d) => `“${d.title}”`).join(', ')}${r.found.length > 3 ? ` and ${r.found.length - 3} more` : ''}` : 'Searched Documents, no matches' };
  }
  if (c.tool === 'getDocument') {
    const r = await ctx.runQuery(internal.agentDocuments.read, { doc: a.doc });
    f.bases.set(r.base.id, r.base);
    cite(f, r.base.id, r.base.title);
    return { text: r.text, step: `Read “${r.base.title}”` };
  }
  if (c.tool === 'findCaptainFiles') {
    const r = await findFiles(ctx, c);
    for (const x of r.found) if (!f.found.some((y) => y.ref === x.ref)) f.found.push(x);
    return { text: r.text, step: r.step };
  }
  const r = await readFile(ctx, c, f.found);
  if (!f.links.some((l) => l.url === r.link.url)) f.links.push(r.link);
  return { text: r.text, step: r.step };
}

/** One built-in docs tool on the agent connection's token, the same way the extensions' model is reached. */
async function readDocs(ctx: ActionCtx, world: World, c: AgentCall): Promise<{ text: string; docs: DocRef[]; step: string }> {
  const d = convexExtensions.docs!, conn = await ctx.runQuery(internal.ai.canvasConnection, {});
  if (!conn) throw new CallError(`${d.name} needs the agent connection`);
  try {
    return await d.run(await accessToken(ctx, conn), c);
  } catch (e) {
    if (e instanceof CallError) throw e;
    throw new CallError(`${d.name} didn’t answer (${e instanceof Error ? e.message.split('\n')[0].slice(0, 160) : 'unknown error'}). Tell ${callName(world.me)} you couldn’t reach the docs; don’t guess`);
  }
}

/** What one source tool's answer shows the model. */
const clipText = (s: string) => (s.length > SOURCE_CHARS ? `${s.slice(0, SOURCE_CHARS)}…\n(Cut short.)` : s);

/** Runs one read: yoji's own data from the world, a Slack thread for an Inbox item, the built-in docs, or a connected source's tool. */
async function readOne(ctx: ActionCtx, world: World, c: AgentCall, docs: DocRef[], read: string[], { sources }: Pick<AgentSources, 'sources'>, specs: SourceSpec[], files: TurnFiles): Promise<{ text: string; step: string }> {
  if (isDocRead(c.tool) || c.tool === 'findCaptainFiles' || c.tool === 'readCaptainFile') {
    try {
      return await readMine(ctx, c, files);
    } catch (e) {
      if (e instanceof CallError) throw e;
      if (e instanceof ConvexError) throw new CallError(String(e.data));
      throw e;
    }
  }
  if (convexExtensions.docs?.tools.some((t) => t.name === c.tool)) {
    const res = await readDocs(ctx, world, c);
    for (const d of res.docs) if (!docs.some((x) => x.key === d.key)) docs.push(d);
    if (c.tool === 'readDoc') read.push(...res.docs.map((d) => d.key));
    return { text: res.text, step: res.step };
  }
  const spec = specs.find((s) => s.name === c.tool);
  if (spec) {
    const source = sources[spec.source]!;
    let text: string;
    try {
      text = await mcp.callTool(await openServer(source), spec.tool, c.args, source.guarded);
    } catch (e) {
      throw new CallError(`${source.name} didn’t answer (${e instanceof Error ? e.message.split('\n')[0].slice(0, 160) : 'unknown error'}). Say you couldn’t reach it; don’t guess`);
    }
    return { text: text ? clipText(text) : `${source.name} returned nothing.`, step: `Asked ${source.name} (${spec.tool})` };
  }
  const res = runRead(world, c);
  if (c.tool !== 'getItem') return { text: res.text, step: readStep(c, res.found) };
  const it = world.inbox.find((x) => itemRef(world, x) === res.found[0])!;
  const thread = it.provider === 'slack' ? await threadLines(ctx, it._id, world.me) : [];
  return { text: thread.length ? `${res.text}\nSlack conversation, oldest first:\n${thread.join('\n')}` : res.text, step: `Read ${it.author}’s ${it.provider === 'asana' ? 'Asana task' : 'message'}` };
}

/**
 * The channel or person a sendSlack call names, looked up in Slack with yoji's own token: the
 * channels you're in and the workspace's people. A name that matches more than one, or none, is a CallError naming them.
 */
async function slackTarget(ctx: ActionCtx, to: string): Promise<SlackTarget> {
  try {
    const { token } = await ownSlack(ctx), s = slack.direct(token);
    const [channels, people] = await Promise.all([slack.channels(s), slack.people(s)]);
    const r = resolveTarget([...channels, ...people.map((p): SlackTarget => compact({ kind: 'person' as const, id: p.id, name: p.name, real: p.real }))], to);
    if (!r.ok) throw new CallError(r.error);
    return r.target;
  } catch (e) {
    throw e instanceof CallError ? e : new CallError(`Slack didn’t answer (${why(e)})`);
  }
}

/**
 * A sendSlack call: looks up where it goes and leaves a card with Send. It never posts: only Send on the card does
 * (sendSlackCard), with the card's sendKey, which goes to the app and never back to the model.
 */
async function slackDraft(ctx: ActionCtx, world: World, c: AgentCall, id: string): Promise<{ card: Card; result: string }> {
  const draft = planDraft(world, c), target = await slackTarget(ctx, draft.to), to = targetLabel(target);
  const card: Card = { id, kind: 'slack', state: 'drafted', lines: [], calls: [c], draft: { ...draft, to, target: { kind: target.kind, id: target.id }, sendKey: crypto.randomUUID() } };
  const me = callName(world.me);
  return { card, result: `Shown to ${me} as a Slack message to ${to}, waiting for them to press Send on the card. Nothing was sent, and you can't send it.` };
}

/** The line naming a message's attachments for the model, which gets the images and PDFs themselves with the message. */
const filesLine = (files: readonly MessageFile[] | undefined): string => (files?.length ? `[Attached: ${files.map((f) => f.name).join(', ')}]` : '');

/** What you asked in words this turn: your newest message, or the one before it when the newest is a choice you tapped. */
function said(before: Doc<'agentMessages'>[]): string {
  const mine = before.filter((m) => m.role === 'user'), last = mine[mine.length - 1];
  const prior = before[before.length - 2];
  return plainMentions(last && prior?.role === 'assistant' && prior.choices?.includes(last.text) ? mine[mine.length - 2]?.text ?? last.text : last?.text ?? '');
}

/** The key a hand-off goes to Capy under: the same for every try of one card, so Capy and the landing check see one send. */
const handoffKey = (messageId: string, cardId: string) => `yoji-agent-${messageId}-${cardId}`.slice(0, 64);

/**
 * A handToCaptain call: writes the brief (planHandoff) and adds its card, at most one per reply and never a brief this
 * chat already handed to the same Captain. A chat that has read text from outside yoji only drafts it, so you send it
 * from the card; otherwise it goes to Capy at once as you, on the Capy connection the Captain chats use. Either way the
 * card opens the Captain's chat only when you press it. Returns what the model reads back.
 */
async function handOff(ctx: ActionCtx, world: World, c: AgentCall, captains: WCaptain[], words: string, untrusted: boolean, messageId: Id<'agentMessages'>, id: string): Promise<string> {
  const { captain, text } = planHandoff(world, c, captains, words);
  const me = callName(world.me), to = captain.name;
  const card: Card = { id, kind: 'handoff', state: untrusted ? 'drafted' : 'sent', lines: [], calls: [c], draft: { to, text, captain, sendKey: crypto.randomUUID() } };
  const added = await ctx.runMutation(internal.agent.addHandoff, { messageId, card });
  if (added === 'reply') return `Not sent: this reply already handed one brief to a Captain. Don't call it again; say what you already sent.`;
  if (added === 'chat') return `Not sent again: this chat already handed the same brief to ${to}. Tell ${me} it went earlier and they can open ${to}'s chat from that card.`;
  if (added === 'gone') return 'Not sent: the reply was stopped.';
  if (untrusted) return `Shown to ${me} as a brief for ${to} with Send, because this chat read text from outside yoji. Nothing was sent, and you can't send it.`;
  const error = await deliverHandoff(ctx, messageId, id, captain.id, text);
  return error ? `Capy refused it (${error}). The card shows Send so ${me} can try again; nothing was sent.` : `Sent to ${to}${captain.via ? `, asking ${to} to route it to ${captain.via}` : ''}. ${me} sees it on a card that opens ${to}'s chat; ${to} replies there.`;
}

/** Sends a claimed hand-off to Capy and records it on the card: sent, or back to drafted with Capy's reason. Returns the reason. */
async function deliverHandoff(ctx: ActionCtx, messageId: string, cardId: string, captainId: string, text: string): Promise<string | null> {
  try {
    await capyAdapter.send(await capyConn(ctx), captainId, { text, clientKey: handoffKey(messageId, cardId), files: [] });
    await ctx.runMutation(internal.agent.handoffSent, { messageId, cardId });
    return null;
  } catch (e) {
    await ctx.runMutation(internal.agent.handoffSent, { messageId, cardId, error: why(e) });
    return why(e);
  }
}

/** Adds a hand-off card to a working reply, unless this reply already has one or the chat already sent the same brief there. */
export const addHandoff = internalMutation({
  args: { messageId: v.id('agentMessages'), card: agentCard },
  handler: async (ctx, { messageId, card }): Promise<'added' | 'reply' | 'chat' | 'gone'> => {
    const m = await ctx.db.get(messageId);
    if (!m || m.status !== 'working') return 'gone';
    const isHandoff = (x: Card) => x.kind === 'handoff' && !!x.draft?.captain;
    if (m.cards.some((x) => isHandoff(x) && x.state !== 'discarded')) return 'reply';
    const chat = await ctx.db.query('agentMessages').withIndex('by_chat', (q) => q.eq('chatId', m.chatId)).collect();
    if (chat.some((x) => x.cards.some((y) => isHandoff(y) && y.state === 'sent' && y.draft!.captain!.id === card.draft!.captain!.id && y.draft!.text === card.draft!.text))) return 'chat';
    await ctx.db.patch(messageId, { cards: [...m.cards, { ...card, after: m.steps.length }] });
    return 'added';
  },
});

/**
 * Send on a hand-off card that waited (the chat had read text from outside yoji), or that Capy refused: sends the brief
 * the card shows to its Captain. Like Send on a Slack card it takes the card's key, which the model never sees; the
 * card turns sent first so a second press can't send it twice, and goes back to drafted with the reason if Capy refuses.
 */
export const sendHandoffCard = userAction({
  args: { messageId: v.string(), cardId: v.string(), sendKey: v.string() },
  handler: async (ctx, { messageId, cardId, sendKey }): Promise<{ captain: string }> => {
    const job = await ctx.runMutation(internal.agent.claimHandoff, { messageId, cardId, sendKey });
    const error = await deliverHandoff(ctx, messageId, cardId, job.captain, job.text);
    if (error) throw new ConvexError(`Couldn’t send: ${error}`);
    return { captain: job.captain };
  },
});

export const claimHandoff = internalMutation({
  args: { messageId: v.string(), cardId: v.string(), sendKey: v.string() },
  handler: async (ctx, { messageId, cardId, sendKey }) => {
    const { m, i } = await cardOf(ctx, messageId, cardId), card = m.cards[i], d = card.draft;
    if (card.kind !== 'handoff' || !d?.captain) throw new ConvexError('That isn’t a brief for a Captain');
    if (!d.sendKey || d.sendKey !== sendKey) throw new ConvexError('Send that brief from its card');
    if (card.state !== 'drafted') throw new ConvexError(card.state === 'sent' ? 'That brief was already sent' : 'That brief was discarded');
    await ctx.db.patch(m._id, { cards: withCard(m, i, { ...card, state: 'sent', error: undefined }) });
    return { captain: d.captain.id, text: d.text };
  },
});

/** Capy took the brief (the card notes when), or refused it (the card goes back to drafted with Send and the reason). */
export const handoffSent = internalMutation({
  args: { messageId: v.string(), cardId: v.string(), error: v.optional(v.string()) },
  handler: async (ctx, { messageId, cardId, error }) => {
    const { m, i } = await cardOf(ctx, messageId, cardId), card = m.cards[i], d = card.draft!;
    await ctx.db.patch(m._id, { cards: withCard(m, i, error === undefined ? { ...card, draft: { ...d, captain: { ...d.captain!, sentAt: Date.now() } } } : { ...card, state: 'drafted', error: `Couldn’t send: ${error}` }) });
    return null;
  },
});

/** A Documents write the checks refused, as the model reads it; logged too, since nothing else keeps it. */
const refused = (error?: string): string => {
  console.warn(`yoji Agent Documents write refused: ${error}`);
  return `Error: ${error}. Nothing was changed.`;
};

/**
 * A step of Documents changes. Deletes always wait for Delete on a proposal card, as do changes the model marked to
 * propose or that follow text from outside yoji; anything else applies at once with an Undo card. A file a Captain
 * sent is copied into yoji first (saveCaptainFile), so Apply never has to reach Capy. Answers what the model reads.
 */
async function docStep(ctx: ActionCtx, batch: AgentCall[], { messageId, cardId, propose, files, me }: { messageId: Id<'agentMessages'>; cardId: () => string; propose: boolean; files: TurnFiles; me: string }): Promise<string> {
  const deletes = batch.some((c) => c.tool === 'deleteDocument');
  if (deletes && batch.some((c) => c.tool !== 'deleteDocument')) return 'Error: put deleteDocument in its own step, apart from other changes.';
  const calls: AgentCall[] = [];
  for (const [i, c] of batch.entries()) {
    const { _stored: _ignored, ...args } = c.args ?? {};
    if (c.tool !== 'saveCaptainFile') {
      calls.push({ tool: c.tool, args });
      continue;
    }
    try {
      const { stored } = await fetchFile(ctx, args.file, files.found, args.as === 'text');
      calls.push({ tool: c.tool, args: { ...args, _stored: stored } });
    } catch (e) {
      if (!(e instanceof CallError)) throw e;
      return `Error: saveCaptainFile (call ${i + 1}): ${e.message}. Nothing was changed.`;
    }
  }
  if (deletes || propose) {
    const planned = await ctx.runMutation(internal.agent.planDocs, { calls, bases: [...files.bases.values()] });
    if ('error' in planned) return refused(planned.error);
    await ctx.runMutation(internal.agent.progress, { messageId, card: { id: cardId(), kind: deletes ? 'delete' : 'edit', state: 'proposed', lines: planned.lines, calls, ...(planned.bases.length ? { bases: planned.bases } : {}), ...(planned.review ? { review: planned.review } : {}) } });
    if (planned.review) return `Shown to ${me} in the document itself as ${planned.review.reduce((n, r) => n + r.hunks, 0)} edit(s) to review, not applied. They accept or reject each one there, so don't ask them to confirm in words, and don't repeat the text in your reply.`;
    return `Shown to ${me} as a proposal of ${planned.lines.length} line(s), not applied. They press ${deletes ? 'Delete' : 'Apply'} on the card themselves, so don't ask them to confirm in words.`;
  }
  const done = await ctx.runMutation(internal.agent.commit, { messageId, calls, cardId: cardId(), bases: [...files.bases.values()] });
  if ('error' in done) return refused(done.error);
  for (const l of done.lines) {
    if (!l.doc) continue;
    files.bases.delete(l.doc);
    cite(files, l.doc, l.to && l.text === 'Title' ? l.to : l.plus ? l.text : l.label ?? l.text);
  }
  return `Applied now, not a proposal: nothing waits for Apply (${me} sees it with Undo, and any open editor shows it in place):
${done.lines.map(lineText).join('\n')}`;
}

export const run = internalAction({
  args: { messageId: v.id('agentMessages') },
  handler: async (ctx, { messageId }) => {
    const t = await ctx.runQuery(internal.agent.turn, { messageId });
    if (!t || t.reply.status !== 'working') return;
    const ask = t.before[t.before.length - 1];
    let world = t.world;
    const docs: DocRef[] = [], read: string[] = [], loaded = new Set<string>();
    const files: TurnFiles = { bases: new Map(), mine: [], found: [], links: [] };
    const end = (said: string, done: 'done' | 'error', extra: { choices?: string[]; sources?: string[] } = {}) => {
      const kept = withoutFormatTalk(said), lost = !kept && !!said.trim();
      const text = lost ? UNFINISHED.agent : kept, status = lost ? 'error' : done;
      const sources = [...files.links.map((l) => ({ kind: 'url' as const, id: l.url, label: l.name })), ...sourceLinks(world, [...namedRefs(text, extra.choices), ...(extra.sources ?? [])], docs, read, files.mine)].slice(0, 12);
      const applied: Applied = { instructions: appliedInstructions(t.guidance), skills: [...loaded] };
      return ctx.runMutation(internal.agent.finish, { messageId, text, status, ...(extra.choices?.length ? { choices: extra.choices } : {}), ...(sources.length ? { sources } : {}), ...(applied.instructions.length || applied.skills.length ? { applied } : {}) });
    };
    if (!ask || ask.role !== 'user') return void (await end('There was no message to answer.', 'error'));
    const { sources } = t.tools, specs = sourceSpecs(sources, convexExtensions.guard), d = t.tools.docs ? convexExtensions.docs : undefined;
    const skills = t.guidance.skills;
    const specOf = (name: string): ToolSpec | undefined => (name === READ_SKILL && skills.length ? readSkillSpec : undefined) ?? specs.find((s) => s.name === name) ?? d?.tools.find((s) => s.name === name) ?? [toolSpec(name)].find((s) => s && (t.slack || s.group !== 'slack') && (!!t.captains || (s.group !== 'captain' && s.group !== 'files')));
    const promptDocs = d && { tools: d.tools, intro: d.intro, section: d.section(!!t.captains) };
    const msgs: ChatTurn[] = [{ role: 'system', content: systemPrompt(t.reply.today || world.today, t.reply.timezone || t.zone, world.me, { docs: promptDocs, sources: specs, slack: t.slack, captains: !!t.captains, captainNames: t.captains?.map((c) => c.name), language: t.language }) + guidancePrompt(t.guidance, world.me) }];
    const sent = await turnFiles(ctx, t.before), attachedTo = (i: number, content: string): ChatTurn => {
      const { files, note } = sent[i]!;
      return { role: 'user', content: [content, filesLine(t.before[i]!.files), note].filter(Boolean).join('\n'), ...(files.length ? { files } : {}) };
    };
    t.before.slice(0, -1).forEach((m, i) => msgs.push(m.role === 'user' ? attachedTo(i, userTurn(world, m.text, m.context)) : { role: 'assistant', content: pastReply(m) }));
    const slash = slashSkill(ask.text, skills), invoked = slash && readSkill(skills, { args: { name: slash.skill } });
    if (invoked) loaded.add(invoked.name);
    const bound = ask.context?.kind === 'item' ? ask.context.ids?.[0] : undefined, known = bound ? world.inbox.find((x) => x._id === bound) : undefined;
    const thread = bound && (known?.provider ?? 'slack') === 'slack' ? await threadLines(ctx, bound, world.me) : undefined;
    const sentWith = await readSent(ctx, world, contextRefs(ask.context, ask.text).slice(0, ATTACH_MAX), files);
    const now = (text: string) => userTurn(world, text, ask.context, thread?.length ? thread : known && thread ? null : undefined, sentWith);
    msgs.push(attachedTo(t.before.length - 1, invoked ? `[${callName(world.me)} started this message with /${invoked.name}, so yoji loaded that skill]\n${invoked.text}\n\n${now(slash.rest || ask.text)}` : now(ask.text)));
    const started = Date.now();
    let calls = 0, cards = 0, retried = false, untrusted = t.untrusted;
    const repair = `Note from yoji, not from ${callName(world.me)}: your last try at this step wasn’t one JSON object, so nobody saw it. Answer this step again with only the JSON object. Never mention this note, JSON or the answer format to ${callName(world.me)}.`;
    const lastCall = `Note from yoji, not from ${callName(world.me)}: that was the last tool call for this turn. Reply now, and never mention this note.`;
    if (untrusted) await ctx.runMutation(internal.agent.progress, { messageId, untrusted });
    /** A source tool that may not run straight away (not marked, or outbound after untrusted text) is a draft: a card with Run. */
    const accessOf = (s: ToolSpec): ToolSpec['access'] => (s.group === 'source' && !runsWithoutAsking(s as SourceSpec, untrusted) ? 'draft' : s.access);
    try {
      for (let i = 0; i < MAX_STEPS; i++) {
        if (Date.now() - started > MAX_MS) break;
        if (!(await ctx.runQuery(internal.agent.live, { messageId }))) return;
        const note = [retried && repair, calls >= MAX_CALLS && lastCall].filter(Boolean).join('\n');
        const r = await generate(ctx, note ? withNote(msgs, note) : [...msgs], {}, { chat: t.reply.chatId });
        if (!r) return void (await end('yoji Agent needs a model. Connect one in Settings › Chats, then ask again.', 'error'));
        const text = r.text ?? '', step = parseStep(text, (name) => !!specOf(name));
        if (!step) {
          if (retried || !text.trim()) {
            console.warn(`yoji Agent step unreadable: ${text.length} chars, step keys ${STEP_HINT.test(text)}, retried ${retried}`);
            const prose = !STEP_HINT.test(text) && text.trim();
            return void (await end(prose || UNFINISHED.agent, prose ? 'done' : 'error'));
          }
          retried = true;
          continue;
        }
        retried = false;
        msgs.push({ role: 'assistant', content: JSON.stringify(step) });
        if (!step.calls) return void (await end(step.reply!, 'done', step));
        const batch = step.calls.slice(0, MAX_CALLS - calls);
        calls += batch.length;
        const found = batch.map((c) => specOf(c.tool));
        let result: string;
        if (found.some((s) => !s)) result = `Error: unknown tool ${batch.find((_, j) => !found[j])!.tool}. Use only the listed tools.`;
        else if (new Set(found.map((s) => accessOf(s!))).size > 1) result = 'Error: a step is all reads, all writes or all drafts (a tool that asks first counts as a draft). Read first, then write or draft in the next step.';
        else if (accessOf(found[0]!) === 'read') {
          const out: string[] = [];
          for (const [j, c] of batch.entries()) {
            if (!untrusted && readsUntrusted(found[j]!)) {
              untrusted = true;
              await ctx.runMutation(internal.agent.progress, { messageId, untrusted });
            }
            try {
              const skill = c.tool === READ_SKILL ? readSkill(skills, c) : null;
              if (skill) loaded.add(skill.name);
              const res = skill ?? (await readOne(ctx, world, c, docs, read, t.tools, specs, files));
              out.push(`[${c.tool}] ${res.text}`);
              await ctx.runMutation(internal.agent.progress, { messageId, step: res.step });
            } catch (e) {
              if (!(e instanceof CallError)) throw e;
              out.push(`[${c.tool}] Error: ${e.message}`);
            }
          }
          result = out.join('\n\n');
        } else if (accessOf(found[0]!) === 'draft') {
          const out: string[] = [];
          for (const [j, c] of batch.entries()) {
            try {
              const spec = found[j]!;
              if (spec.group === 'source') {
                const source = sources[(spec as SourceSpec).source]!;
                const draft = toolDraft(spec as SourceSpec, { _id: source._id, name: source.name }, c);
                await ctx.runMutation(internal.agent.progress, { messageId, card: { id: `c${++cards}`, kind: 'tool', state: 'drafted', lines: [], calls: [c], draft: { ...draft, sendKey: crypto.randomUUID() } } });
                out.push(`[${c.tool}] Shown to ${callName(world.me)} as a card with its arguments and Run. It hasn't run and you can't run it; you get no answer from it this turn. Don't call it again.`);
                continue;
              }
              if (c.tool === 'handToCaptain') {
                out.push(`[handToCaptain] ${await handOff(ctx, world, c, t.captains ?? [], said(t.before), untrusted, messageId, `c${++cards}`)}`);
                continue;
              }
              if (c.tool === 'sendSlack') {
                const { card, result } = await slackDraft(ctx, world, c, `c${++cards}`);
                await ctx.runMutation(internal.agent.progress, { messageId, card });
                out.push(`[sendSlack] ${result}`);
                continue;
              }
              const draft = planDraft(world, c);
              await ctx.runMutation(internal.agent.progress, { messageId, card: { id: `c${++cards}`, kind: c.tool === 'draftReply' ? 'reply' : 'handoff', state: 'drafted', lines: [], calls: [c], draft } });
              out.push(`[${c.tool}] Shown to ${callName(world.me)} as a draft for ${draft.to}. Nothing was sent: they ${c.tool === 'draftReply' ? 'put it in the reply box and press Send' : 'send it from Agents'} themselves.`);
            } catch (e) {
              if (!(e instanceof CallError)) throw e;
              out.push(`[${c.tool}] Error: ${e.message}`);
            }
          }
          result = out.join('\n\n');
        }
        else if (batch.some((c) => isDocWrite(c.tool))) {
          result = batch.every((c) => isDocWrite(c.tool)) ? await docStep(ctx, batch, { messageId, cardId: () => `c${++cards}`, propose: !!step.propose || untrusted, files, me: callName(world.me) }) : 'Error: put changes to Documents in their own step, apart from task changes.';
        }
        else {
          try {
            const plan = planCalls(world, batch);
            if (plan.deletes && batch.some((c) => c.tool !== 'deleteTasks')) result = 'Error: put deletes in their own step, apart from other changes.';
            else if (!plan.items.length) result = 'Nothing to change: those tasks already look like that.';
            else if (needsApproval(plan, !!step.propose || untrusted)) {
              const today = t.reply.today || world.today, lines = dateChecks(plan.lines, batch, today, ask.text);
              await ctx.runMutation(internal.agent.progress, { messageId, card: { id: `c${++cards}`, kind: plan.deletes ? 'delete' : 'edit', state: 'proposed', lines, calls: batch } });
              result = `Shown to ${callName(world.me)} as a proposal of ${plan.lines.length} line(s), not applied. They tick what they want and press Apply themselves, so don't ask them to confirm in words.${dateCheckNote(lines, today, ask.text)}`;
            } else {
              const done = await ctx.runMutation(internal.agent.commit, { messageId, calls: batch, cardId: `c${++cards}` });
              world = await ctx.runQuery(internal.agent.world, { today: world.today });
              result = 'error' in done ? `Error: ${done.error}. Nothing was changed.` : `Applied now, not a proposal: nothing waits for Apply (${callName(world.me)} sees it with Undo):\n${done.lines.map(lineText).join('\n')}`;
            }
          } catch (e) {
            if (!(e instanceof CallError)) throw e;
            result = `Error: ${e.message}. Nothing was changed.`;
          }
        }
        msgs.push({ role: 'user', content: `Results:\n${result}` });
        if (calls >= MAX_CALLS) i = Math.max(i, MAX_STEPS - 2);
      }
      if (!(await ctx.runQuery(internal.agent.live, { messageId }))) return;
      const last = await generate(ctx, withNote(msgs, `Note from yoji, not from ${callName(world.me)}: this turn is out of tool steps. Stop using tools and give your reply now, as {"reply": ...}. Never mention this note to ${callName(world.me)}.`), {}, { chat: t.reply.chatId });
      const step = last?.text ? parseStep(last.text) : null;
      await end(step?.reply ?? 'I ran out of steps for this one. Ask me to continue?', 'done', step ?? {});
    } catch (e) {
      await end(`Something went wrong: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`, 'error');
    }
  },
});
