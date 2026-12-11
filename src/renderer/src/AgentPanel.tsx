// yoji Agent on Mac: the ⌘J panel on the right, laid out as a chat. Your messages sit right in a quiet
// bubble; the agent's replies have none: a work line (each step a compact row while it works, folded into "Worked for
// 8 seconds" once it answers), its change cards, then the answer. The composer sends on Return, takes a new line on
// ⇧Return and turns Send into Stop while the agent works. Cards keep one primary action each. Minimize folds the panel
// to a pill in the corner that opens the same chat again (AgentPill). Esc and the × close the panel; a click on the
// app behind it does not. Opening it leaves you on the panel, not in the composer: Enter or a click starts typing. The
// loop runs in convex/agent.ts. Images and PDFs attach as in a plain chat (PlainChat.tsx): the paperclip, a paste, or a
// drop anywhere on the panel, when the model the chat runs on reads them (shared/chatFiles.ts). They upload to Convex
// storage at once, Send waits for them, and they go with the question to the model and show on it in the chat.
import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type RefObject, type SetStateAction } from 'react';
import { queueAgentSend, queueAgentStop, removeAgentSend, retryAgentSend, sendsIn, settleAgentSends, stopping, useAgentOutbox, useAgentUp, withStops } from '../../shared/agentOutbox';
import { choiceOf } from '../../shared/agentModels';
import { defaultPick } from './AgentsBeta';
import { useAgentModels } from './AgentModelPicker';
import { agentApply, agentDeleteChat, agentDiscard, agentHandoffSend, agentSlackDelete, agentSlackSend, agentToolRun, groupChats, handoffChip, type AgentChat, agentUndo, answering, cardBrief, cardTitle, checkText, FOLD_LINES, groupLines, offerDraft, setAgentChat, toggleSkip, useAgentChat, useAgentChats, useAgentMessages, useAgentModel, useModelStatus, type AgentCard, type AgentConn, type AgentContext, type AgentMessage } from '../../shared/agentClient';
import { choiceButtons, footerSources, replyLeaked, replyRuns, replyTasks, tidyReply, type TaskMention } from '../../shared/agentReply';
import { appliedSummary } from '../../shared/agentGuidance';
import { answerKey, askKey, followKeys, messageKeys, pendingReply, retryOf, suggestions, ticking, workView, type StepIcon, type StepRow, type Suggestion, type SuggestionIcon } from '../../shared/agentView';
import { followArrived, followRejoin, followScrolled, jumpLabel, nearBottom, startFollow } from '../../shared/chatScroll';
import { SLIDE_MS, slideAt } from '../../shared/motion';
import { draftKey } from '../../shared/agents';
import { agentDraftKey, useDraft } from '../../shared/drafts';
import { drafts } from './drafts';
import { idOf } from '../../shared/types';
import { isTaskKey } from '../../shared/selection';
import { relativeTime } from '../../shared/integrations';
import type { Model } from '../../shared/model';
import { openAgents, openInboxItem, openProject, revealTask } from './actions';
import { AgentMark, Mark } from './AgentMark';
import { useAutoGrow } from './autoGrow';
import { agentToggled, bindAgentDismiss, panelFocus } from './agentDismiss';
import { selectedByDrag } from './textSelect';
import { inTextField } from './textField';
import { useChatPlace } from './chatPlace';
import { chatMark, closeTab, markSeen, NEW_TAB, tabOf, useAgentTabs, type ChatMark } from './agentTabs';
import { TryAgain, useOffline } from './Connection';
import { errorText, getModel, pushUndoStep, useAgentConn, useModel } from './data';
import { ReviewCard } from './ReviewCard';
import { I } from './icons';
import { openExternal } from './integrationsData';
import { openTab } from './Tabs';
import { Folded } from './Folded';
import { ChannelPicker, ChipField, useChannelTags, withChannelChips } from './ChannelTags';
import { docIcon, MentionPicker, mentionChipRuns, useMentions, withMentionChips } from './AgentMentions';
import { useDocuments } from './documentsData';
import { plainMentions, unpadMentions, type Mention } from '../../shared/agentMentions';
import { Markdown } from './Markdown';
import { reduced } from './motion';
import { getUI, openSettings, setUI, toast, useUI, type UI } from './store';
import { MicButton, useVoice, VoiceStrip } from './voice';
import { insertTranscript, replaceTranscript } from '../../shared/voice';
import { SendLine } from './SendLine';
import { sendIcon } from './Captains';
import './Inbox.css';
import './Agents.css';
import './cards/cards.css';
import './AgentsBeta.css';
import './AgentPanel.css';
import { keyText, primaryDown } from './platform';
import { createPortal } from 'react-dom';
import { Lightbox, Menu, type Shown } from './Inbox';
import { SentFiles } from './attachFiles';
import { useIntegrationsSource } from './integrationsData';
import { useFileDropTarget, usePastedFiles } from './paneDrop';
import { keepPreview, UploadChips, useUploads } from './uploads';
import { chatAccept, chatRunsOn, chatTakes } from '../../shared/chatFiles';
import { modelAttach, modelFilesBlock, storedFiles, storedUploads, UPLOAD_LIMITS, UPLOAD_MAX, type StoredFile } from '../../shared/uploads';
import { favoriteAction, removeFavorite } from './favorites';
import { yojiChatKey } from '../../shared/favorites';
import { locale, t as translate } from '../../shared/i18n';
import { useT } from '../../shared/i18n/react';

const stopIcon = <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="1" y="1" width="8" height="8" rx="2" fill="currentColor" /></svg>;
const downIcon = <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M5 1.8v6.4M2.4 5.6 5 8.2l2.6-2.6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const minIcon = <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3.5 9.5h7" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>;
export const alertIcon = <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5.6" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="M7 4.2v3.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /><circle cx="7" cy="9.8" r=".8" fill="currentColor" /></svg>;
const S = { width: 14, height: 14, viewBox: '0 0 14 14', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;
const readIcon = <svg {...S}><path d="M3 2.2h5.3L11 4.9v6.9H3z" /><path d="M5.2 7.2h3.6M5.2 9.4h2.4" /></svg>;
const inboxIcon = <svg {...S}><path d="M2 8.2 3.6 3h6.8L12 8.2v3.3H2z" /><path d="M2 8.2h2.8l.8 1.4h2.8l.8-1.4H12" /></svg>;
const listIcon = <svg {...S}><path d="M2.6 4h1.2M2.6 7h1.2M2.6 10h1.2M5.8 4h5.6M5.8 7h5.6M5.8 10h3.4" /></svg>;
/** A step's icon: the kind of thing the agent did, drawn like the app's own 14 px line icons. */
const STEP_ICONS: Record<StepIcon, ReactElement> = {
  search: I.search,
  read: readIcon,
  inbox: inboxIcon,
  doc: <svg {...S}><path d="M2.4 3.2C3.8 2.5 5.6 2.5 7 3.4c1.4-.9 3.2-.9 4.6-.2v8c-1.4-.7-3.2-.7-4.6.2-1.4-.9-3.2-.9-4.6-.2z" /><path d="M7 3.4v8" /></svg>,
  change: I.pencil,
  create: I.plus,
  propose: listIcon,
  delete: I.trash,
  draft: <svg {...S}><path d="M12 2 6.2 7.8M12 2 8.4 12l-2.2-4.2L2 5.6z" /></svg>,
  day: I.cal,
};
const doneIcon = <svg {...S}><circle cx="7" cy="7" r="5" /><path d="M4.9 7.1l1.5 1.5 2.8-3" /></svg>;
/** A suggested ask's icon: its step's, or moving to later, marking done and overdue. */
const SUG_ICONS: Record<SuggestionIcon, ReactElement> = {
  ...STEP_ICONS,
  later: <svg {...S}><path d="M11.5 5.4H5.4a2.8 2.8 0 0 0 0 5.6h2.4" /><path d="M9.2 3.1l2.3 2.3-2.3 2.3" /></svg>,
  done: doneIcon,
  overdue: I.clock,
};
/** The context chip's icon: a task, a selection, a project or an Inbox item. */
const CHIP_ICONS: Record<AgentContext['kind'], ReactElement> = {
  task: doneIcon,
  tasks: listIcon,
  project: I.hash,
  inbox: inboxIcon,
  item: inboxIcon,
  view: readIcon,
  doc: docIcon,
};

/** When this chat's messages first showed in the panel: what arrives after that enters with motion; the history is simply there. */
const Opened = createContext(0);
const useFresh = (): boolean => {
  const opened = useContext(Opened);
  return useState(() => performance.now() - opened > 350)[0];
};

/** What the panel's chip names: the open task, the open document, the picked rows, the project or the Inbox item. A page alone gets no chip. */
export function contextOf(ui: UI, m: Model, docTitle: (id: string) => string | undefined = () => undefined): AgentContext | null {
  const top = ui.layers.at(-1);
  const one = (id: string | null | undefined): AgentContext | null => {
    const t = m.task(id ?? undefined);
    return t ? { kind: 'task', label: `${idOf(t)} ${t.title}`, ids: [t._id] } : null;
  };
  if (top?.type === 'task') return one(top.id);
  if (ui.page === 'task') return one(ui.detail);
  if (ui.page === 'documents' && ui.document && !ui.document.startsWith('file:')) {
    const title = docTitle(ui.document);
    return title === undefined ? null : { kind: 'doc', label: title || translate('docs.untitled'), ids: [ui.document] };
  }
  const picked = ui.picked.filter(isTaskKey);
  if (ui.page === 'tasks' && picked.length > 1) return { kind: 'tasks', label: `${picked.length} selected`, ids: picked };
  if (ui.page === 'tasks' && picked.length === 1) return one(picked[0]);
  const p = ui.page === 'tasks' ? m.project(ui.project ?? undefined) : undefined;
  if (p) return { kind: 'project', label: p.name, ids: [p._id] };
  if (ui.page === 'inbox' && ui.inboxItem) return { kind: 'item', label: ui.inboxItem.label, ids: [ui.inboxItem.id] };
  return null;
}

/** Cards applied from this window go on its ⌘Z stack once, like your own edits. */
const stacked = new Set<string>();

function openLine(kind: 'task' | 'project' | 'item' | 'url' | 'doc', id: string): void {
  if (kind === 'url') return openExternal(id);
  if (kind === 'doc') return openTab({ kind: 'document', id });
  if (kind === 'item') return openInboxItem(id);
  if (kind === 'project') return openProject(id);
  const t = getModel().task(id);
  if (t) revealTask(t);
  else toast(translate('agents.panel.taskGone'));
}

/** A menu's open state; it closes on a click outside `box` or Esc, and the Esc doesn't reach the panel. */
function usePopover(): [boolean, (open: boolean) => void, RefObject<HTMLDivElement | null>] {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => void (box.current?.contains(e.target as Node) || setOpen(false));
    const esc = (e: KeyboardEvent) => void (e.key === 'Escape' && (e.preventDefault(), e.stopPropagation(), setOpen(false)));
    document.addEventListener('mousedown', off, true);
    document.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('mousedown', off, true);
      document.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  return [open, setOpen, box];
}

/** A small ⋯ menu; it closes on a pick, a click elsewhere or Esc. */
function Overflow({ label, items }: { label: string; items: { text: string; keys?: string; danger?: boolean; run: () => void }[] }): ReactElement | null {
  const [open, setOpen, box] = usePopover();
  if (!items.length) return null;
  return (
    <div className="ya-more" ref={box}>
      <button type="button" className={`ya-ib ${open ? 'on' : ''}`} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{I.dots}</button>
      {open ? (
        <div className="ya-menu" role="menu">
          {items.map((it) => (
            <button key={it.text} type="button" role="menuitem" className={it.danger ? 'danger' : ''} onClick={() => (setOpen(false), it.run())}>
              <span className="t">{it.text}</span>
              {it.keys ? <kbd>{keyText(it.keys)}</kbd> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The open chats as tabs under the header: New chat adds a tab and leaves the one you were in, and stays
 * a tab when you go back to another until you close it or send from it. Each tab marks a chat that's working or has a
 * reply you haven't seen, and × closes the tab while History keeps the chat. A single tab draws no strip, so the panel
 * looks as it did.
 */
export function ChatTabs({ chats, open, busy, title }: { chats: AgentChat[] | undefined; open: string | null; busy: boolean; title: string | null }): ReactElement | null {
  const t = useT();
  const s = useAgentTabs();
  const items = s.tabs.flatMap<{ id: string | null; title: string; mark: ChatMark }>((id) => {
    if (id === NEW_TAB) return [{ id: null, title: open === null ? title ?? t('chats.new') : t('chats.new'), mark: open === null && busy ? 'working' : null }];
    const c = chats?.find((x) => x._id === id);
    return c ? [{ id: c._id, title: c.title, mark: c._id === open && busy ? 'working' : chatMark(c._id, c, s, c._id === open) }] : [];
  });
  if (!items.some((tab) => tab.id === open)) items.push({ id: open, title: open ? title ?? t('chats.new') : t('chats.new'), mark: busy ? 'working' : null });
  if (items.length < 2) return null;
  return (
    <div className="ya-tabs" role="tablist" aria-label={t('agents.panel.openChats')}>
      {items.map((tab) => (
        <div key={tab.id ?? 'new'} className={'ya-tab' + (tab.id === open ? ' on' : '') + (tab.mark ? ' ' + tab.mark : '')}>
          <button type="button" role="tab" aria-selected={tab.id === open} className="go" title={tab.title} onClick={() => setAgentChat(tab.id)}>
            <Mark mark={tab.mark} />
            <span className="t">{tab.title}</span>
          </button>
          <button type="button" className="x" aria-label={t('agents.panel.closeNamed', { title: tab.title })} title={t('agents.panel.closeTab')} onClick={() => closeTab(tab.id)}>{I.x}</button>
        </div>
      ))}
    </div>
  );
}

/** Deletes a yoji Agent chat for good: its tab closes and it leaves Favorites. */
export function deleteAgentChat(conn: AgentConn, id: string): void {
  closeTab(id);
  removeFavorite(yojiChatKey(id));
  void agentDeleteChat(conn, id).catch((e: unknown) => toast(errorText(e), false, 'error'));
}

/**
 * Chat history: a clock in the header opens every chat, newest first, grouped Today, This week and
 * Older, each with its title and age, and the same mark as its tab. A click resumes that chat; the trash on hover
 * deletes it. New chat never deletes anything: every chat stays in Convex (agentChats) until you delete it here.
 */
export function History({ conn, chats, open: current }: { conn: AgentConn | null; chats: AgentChat[] | undefined; open: string | null }): ReactElement {
  const t = useT();
  const [open, setOpen, box] = usePopover();
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const tabs = useAgentTabs(), now = Date.now();
  const remove = (id: string) => conn && deleteAgentChat(conn, id);
  return (
    <div className="ya-more" ref={box}>
      <button type="button" className={`ya-ib ${open ? 'on' : ''}`} aria-label={t('agents.panel.history')} title={t('agents.panel.history')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{I.clock}</button>
      {open ? (
        <div className="ya-menu ya-hist" role="menu" aria-label={t('agents.panel.history')}>
          {chats && !chats.length ? <p className="none">{t('agents.panel.noChats')}</p> : groupChats(chats ?? [], now).map((g) => (
            <Fragment key={g.label}>
              <p className="gl">{g.label}</p>
              {g.chats.map((c) => {
                const mark = chatMark(c._id, c, tabs, c._id === current);
                return (
                <div key={c._id} className={`ya-hrow ${c._id === current ? 'cur' : ''} ${mark ?? ''}`} onContextMenu={(e) => (e.preventDefault(), setMenu({ x: e.clientX, y: e.clientY, id: c._id }))}>
                  <button type="button" role="menuitem" className="go" onClick={() => (setOpen(false), setAgentChat(c._id))}>
                    <Mark mark={mark} />
                    <span className="t">{c.title}</span>
                    <span className="age">{relativeTime(c.updatedAt, now)}</span>
                  </button>
                  <button type="button" className="del" aria-label={t('agents.panel.deleteNamed', { title: c.title })} title={t('agents.panel.deleteChat')} onClick={() => remove(c._id)}>{I.trash}</button>
                </div>
                );
              })}
            </Fragment>
          ))}
        </div>
      ) : null}
      {menu ? createPortal(<Menu x={menu.x} y={menu.y} sections={[[{ label: t('agents.panel.open'), icon: I.enter, keys: [], run: () => (setOpen(false), setAgentChat(menu.id)) }], [favoriteAction(yojiChatKey(menu.id))]]} onClose={() => setMenu(null)} />, document.body) : null}
    </div>
  );
}

/** The heading a task's group reads by: its id and title, or the new task's title. */
function groupHead(label: string | undefined, task: string | undefined, title: string | undefined): string {
  if (title) return title;
  return getModel().task(task)?.title ?? label ?? '';
}

function Changes({ card, skip, onSkip }: { card: AgentCard; skip: string[] | null; onSkip: (keys: string[]) => void }): ReactElement {
  const t = useT();
  const off = (k: string) => !!skip && (skip.includes(k) || skip.includes(k.split('.')[0]!));
  return (
    <div className="ya-groups">
      {groupLines(card.lines).map((g) => {
        const gone = g.keys.every(off);
        return (
          <div key={g.id} className={`ya-g ${gone ? 'off' : ''}`}>
            <label className="ya-gh">
              {skip ? <input type="checkbox" checked={!gone} onChange={() => onSkip(g.keys.reduce((s, k) => (gone ? s.filter((x) => x !== k) : [...s, k]), skip))} /> : null}
              {g.label ? <button type="button" className={`id${g.doc ? ' doc' : ''}`} disabled={!g.task && !g.doc} onClick={(e) => (e.preventDefault(), g.task ? openLine('task', g.task) : g.doc && openLine('doc', g.doc))}>{g.label}</button> : g.plus ? <span className="new">{t('agents.change.new')}</span> : null}
              {g.doc && !g.label ? <button type="button" className="t doc" onClick={(e) => (e.preventDefault(), openLine('doc', g.doc!))}>{g.title}</button> : <span className="t">{g.doc && g.label && !g.title ? '' : groupHead(g.label, g.task, g.title)}</span>}
              {g.when ? <span className={`when ${g.check ? 'flag' : ''}`}>{g.when}</span> : null}
              {g.check ? <span className="check">{checkText(g.check)}</span> : null}
            </label>
            {g.rows.map((l) => (
              <label key={l.key + l.text} className={`ya-row ${off(l.key) ? 'off' : ''}`}>
                {skip && l.sub ? <input type="checkbox" checked={!off(l.key)} onChange={() => onSkip(toggleSkip(skip, l.key, card.lines))} /> : <span className="dot" />}
                <span className="t">
                  {l.from !== undefined ? <>{l.text} <span className="from">{l.from}</span> <span className="arrow">→</span> <span className="to">{l.to}</span></> : l.text}
                </span>
                {l.when ? <span className={`when ${l.check ? 'flag' : ''}`}>{l.when}</span> : null}
                {l.check ? <span className="check">{checkText(l.check)}</span> : null}
              </label>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/**
 * One card, one primary action. Applied: Undo. Proposed: Apply (Delete for deletes), with Discard in ⋯. Long cards
 * fold to a one-line summary until opened. A drafted reply: Put in reply box, which fills that item's own reply box
 * for you to send yourself. A Slack message waits here until you press Send (Edit in ⋯), which posts it as you from
 * yoji's own Slack app with Sent using yoji under it; once sent, Open in Slack, and Delete from Slack in ⋯. A tool
 * that asks first shows its source, tool and every argument, and runs only when you press Run; then its answer shows.
 * A brief handed to a Captain shows what went and Open <Captain>, which opens that chat only when you press it; one that
 * waits (the chat read text from outside yoji) or that Capy refused shows Send.
 */
function Card({ conn, message, card }: { conn: AgentConn; message: AgentMessage; card: AgentCard }): ReactElement {
  const t = useT();
  const [skip, setSkip] = useState<string[]>([]), [busy, setBusy] = useState(false), [editing, setEditing] = useState<string | null>(null);
  const proposed = card.state === 'proposed', applied = card.state === 'applied', del = card.kind === 'delete', draft = card.draft;
  const slackCard = card.kind === 'slack', sentAt = slackCard ? draft?.sent : undefined, toolCard = card.kind === 'tool', chip = handoffChip(card);
  const [open, setOpen] = useState(card.lines.length <= FOLD_LINES);
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      toast(errorText(e), false, 'error');
    } finally {
      setBusy(false);
    }
  };
  const discard = () => void run(() => agentDiscard(conn, message._id, card.id));
  const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => toast(t('agents.panel.copied'), false, 'success'), () => toast(t('agents.panel.copyFailed'), false, 'error'));
  const place = () => {
    if (!draft?.item) return;
    offerDraft(draftKey({ _id: draft.item }), draft.text);
    openInboxItem(draft.item);
    setUI({ agent: false });
    toast(t('agents.change.inReplyBox'), false, 'success');
  };
  const sendSlack = () => void run(async () => {
    await agentSlackSend(conn, message._id, card.id, draft?.sendKey ?? '', editing ?? undefined);
    setEditing(null);
    toast(t('agents.change.sentTo', { to: draft?.to ?? 'Slack' }), false, 'success');
  });
  const sendHandoff = () => void run(async () => {
    await agentHandoffSend(conn, message._id, card.id, draft?.sendKey ?? '');
    toast(draft?.to ? t('agents.change.sentTo', { to: draft.to }) : t('agents.change.sentToCaptain'), false, 'success');
  });
  const runTool = () => void run(async () => {
    await agentToolRun(conn, message._id, card.id, draft?.sendKey ?? '');
    toast(draft?.run?.tool ? t('agents.change.ran', { tool: draft.run.tool }) : t('agents.change.ranTool'), false, 'success');
  });
  const primary: { text: string; run: () => void; danger?: boolean; disabled?: boolean } | null = toolCard
    ? card.state === 'drafted' ? { text: t('agents.change.run'), run: runTool, disabled: !draft?.sendKey } : null
    : chip
    ? card.state === 'drafted' ? { text: t('chats.send'), run: sendHandoff, disabled: !draft?.sendKey } : card.state === 'sent' ? { text: chip.label, run: () => openAgents(`capy:${chip.id}`) } : null
    : slackCard
    ? card.state === 'drafted' ? { text: t('chats.send'), run: sendSlack, disabled: !draft?.sendKey || (editing !== null && !editing.trim()) } : sentAt?.permalink ? { text: t('agents.change.openInSlack'), run: () => openExternal(sentAt.permalink!) } : null
    : draft
    ? card.state === 'drafted' ? (card.kind === 'reply' ? { text: t('agents.change.putInReply'), run: place } : { text: t('agents.change.copyOpenAgents'), run: () => (copy(draft.text), openAgents()) }) : null
    : proposed ? { text: del ? t('agents.panel.delete') : t('agents.change.apply'), danger: del, disabled: !del && card.lines.every((l) => skip.includes(l.key) || skip.includes(l.key.split('.')[0]!)), run: () => void run(async () => {
        const r = await agentApply(conn, message._id, card.id, del ? [] : skip);
        if (!r.ok) toast(r.error, false, 'error');
      }) }
    : applied && card.undoable ? { text: t('agents.change.undo'), run: () => void run(async () => {
        const r = await agentUndo(conn, message._id, card.id);
        if (r.ok) toast(t('agents.change.undone'), false, 'success');
      }) } : null;
  const more = [
    ...(!draft && card.lines.length > FOLD_LINES ? [{ text: open ? t('agents.change.fold') : t('agents.change.showEvery'), run: () => setOpen(!open) }] : []),
    ...(slackCard && card.state === 'drafted' && editing === null ? [{ text: t('agents.change.edit'), run: () => setEditing(draft?.text ?? '') }] : []),
    ...(draft && card.state === 'drafted' ? [{ text: t('agents.change.copyText'), run: () => copy(editing ?? draft.text) }] : []),
    ...((proposed || card.state === 'drafted') ? [{ text: del ? t('agents.change.keepTasks') : t('agents.change.discard'), run: discard }] : []),
    ...(sentAt ? [{ text: t('agents.change.deleteFromSlack'), run: () => void run(async () => {
      if ((await agentSlackDelete(conn, message._id, card.id)).ok) toast(t('agents.change.deletedFromSlack'), false, 'success');
    }) }] : []),
  ];
  return (
    <div className={`ya-card ${card.state} ${del ? 'del' : ''}`}>
      <div className="ya-ch">
        {applied ? <span className="ok">{I.check}</span> : null}
        <span className="ttl">{cardTitle(card)}</span>
        {draft ? null : <span className="brief">{cardBrief(card, proposed ? skip : [])}</span>}
        <span className="sp" />
        <Overflow label={t('agents.panel.more')} items={more} />
        {primary ? <button type="button" className={`ya-btn ${primary.danger ? 'danger' : proposed || draft ? 'acc' : ''}`} disabled={busy || !!primary.disabled} onClick={primary.run}>{primary.text}</button> : null}
      </div>
      {draft && editing !== null ? (
        <textarea className="ya-dedit" value={editing} autoFocus aria-label={t('chats.message')} onChange={(e) => setEditing(e.target.value)} onKeyDown={(e) => {
          if (e.key === 'Enter' && primaryDown(e)) sendSlack();
          if (e.key === 'Escape') setEditing(null);
        }} />
      ) : toolCard && draft ? <pre className="ya-args" aria-label={t('agents.change.arguments')}>{draft.text}</pre> : draft ? <div className="ya-dtext">{draft.text}</div> : open ? <Changes card={card} skip={proposed && !del ? skip : null} onSkip={setSkip} /> : (
        <button type="button" className="ya-fold" onClick={() => setOpen(true)}>{t('agents.change.showCount', { count: card.lines.length })}</button>
      )}
      {slackCard ? <div className="ya-sig">{t(card.state === 'sent' || card.state === 'undone' ? 'agents.change.postedAs' : 'agents.change.postsAs')}</div> : null}
      {chip ? <div className="ya-sig">{chip.note}</div> : null}
      {toolCard && draft?.run?.result !== undefined ? <pre className="ya-args out" aria-label={t('agents.change.answered')}>{draft.run.result}</pre> : null}
      {toolCard && card.state === 'drafted' ? <div className="ya-sig">{t('agents.change.sendsArgs', { source: draft?.to.split(' · ')[0] ?? '' })}</div> : null}
      {card.error ? <div className="ya-err">{card.error}</div> : null}
    </div>
  );
}

/**
 * A task the reply names: its chip (the YJ-n alone) the first time, a quiet link after that. Either opens the task,
 * and resting the pointer on it shows the task's title above it.
 */
function TaskRef({ task, quiet = false }: { task: TaskMention; quiet?: boolean }): ReactElement {
  const [tip, setTip] = useState<DOMRect | null>(null);
  const wait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(wait.current), []);
  const below = !!tip && tip.top < 48;
  return (
    <>
      <button
        type="button"
        className={quiet ? 'ya-ref' : 'ya-pill'}
        aria-label={`${task.label} ${task.title}`}
        onMouseEnter={(e) => {
          const el = e.currentTarget;
          wait.current = setTimeout(() => setTip(el.getBoundingClientRect()), 250);
        }}
        onMouseLeave={() => (clearTimeout(wait.current), setTip(null))}
        onClick={() => (clearTimeout(wait.current), setTip(null), openLine('task', task.id))}
      >
        {task.label}
      </button>
      {tip ? createPortal(<div className={`ya-tip${below ? ' below' : ''}`} role="tooltip" style={{ left: tip.left + tip.width / 2, top: below ? tip.bottom : tip.top }}>{task.title}</div>, document.body) : null}
    </>
  );
}

/** One step: its icon, what it did and what came of it. New steps open into place on the 250 ms curve. */
function Step({ row }: { row: StepRow }): ReactElement {
  const fresh = useFresh();
  return (
    <div className={['ya-st', fresh && 'fresh', row.empty && 'empty'].filter(Boolean).join(' ')}>
      <div className="ya-st-in">
        <div className="r">
          <span className="ic">{STEP_ICONS[row.icon]}</span>
          <span className="v">{row.verb}</span>
          {row.detail ? <span className="d">{row.detail}</span> : null}
        </div>
      </div>
    </div>
  );
}

/** The live last row while the agent works: Thinking, shimmering, and how long it has been at it. */
function Thinking({ since }: { since: number }): ReactElement {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="ya-st run" role="status" aria-label={t('agents.panel.working')}>
      <div className="ya-st-in">
        <div className="r">
          <span className="v ag-shimmer">{t('chats.thinkingLabel')}</span>
          <span className="el">{ticking(now - since)}</span>
        </div>
      </div>
    </div>
  );
}

/**
 * A reply's work: while it works, every step so far and the live Thinking row; once it answers, one
 * line ("Worked for 8 seconds") that opens and folds the steps on the 250 ms curve. `onToggle` lets the list keep
 * your place while it opens.
 */
export function Work({ m, onToggle }: { m: Pick<AgentMessage, 'steps' | 'cards' | 'status' | 'createdAt' | 'doneAt' | 'stopped'>; onToggle?: () => void }): ReactElement | null {
  const v = workView(m);
  const [open, setOpen] = useState(false);
  if (!v.running && !v.summary) return null;
  const shown = v.running || open;
  return (
    <div className={`ya-wk ${v.running ? 'run' : ''}`}>
      {v.summary ? (
        <button type="button" className={`ya-sum ${v.stopped ? 'stopped' : ''}`} aria-expanded={shown} disabled={!v.rows.length} onClick={() => (onToggle?.(), setOpen(!open))}>
          <span>{v.summary}</span>
          {v.rows.length ? <span className="chev">{I.chev}</span> : null}
        </button>
      ) : null}
      <div className={`ya-wk-body ${shown ? 'open' : ''}`} inert={!shown}>
        <div className="ya-wk-in">
          {v.rows.map((r) => <Step key={r.key} row={r} />)}
          {v.running ? <Thinking since={m.createdAt} /> : null}
        </div>
      </div>
    </div>
  );
}

/** The answer, revealed top to bottom once it lands (its height is already final, so nothing below it moves). */
function Answer({ m, tasks }: { m: AgentMessage; tasks: TaskMention[] }): ReactElement {
  const fresh = useFresh();
  return (
    <div className={`ya-text ${fresh ? 'reveal' : ''}`}>
      <Markdown refs text={tidyReply(m.text, tasks)} task={(bit) => <>{replyRuns(bit, tasks).map((run, i) => run.kind === 'text' ? run.text : <TaskRef key={`${run.task.id}-${i}`} task={run.task} quiet={run.kind === 'ref'} />)}</>} />
    </div>
  );
}

export function Reply({ conn, m, onChoice, onRetry, onToggle, last }: { conn: AgentConn; m: AgentMessage; onChoice: (text: string) => void; onRetry: (() => void) | null; onToggle: () => void; last: boolean }): ReactElement {
  const t = useT();
  const fresh = useFresh();
  const tasks = replyTasks(m.sources ?? [], m.text, m.choices, useModel().tasks);
  const rest = footerSources(m.sources ?? []);
  const choices = choiceButtons(m.choices, tasks);
  const leaked = replyLeaked(m), failed = m.status === 'error' || leaked;
  return (
    <div className={`ya-msg ${fresh ? 'fresh' : ''}`} data-place={m._id} style={{ '--ya-rd': `${Math.min(900, 250 + m.text.length * 1.6)}ms` } as CSSProperties}>
      <Work m={m} onToggle={onToggle} />
      {m.cards.map((c) => (c.review ? <ReviewCard key={c.id} message={m} card={c} /> : <Card key={c.id} conn={conn} message={m} card={c} />))}
      {failed ? (
        <div className="ya-error" role="alert">
          <span className="ic">{alertIcon}</span>
          <span className="t">{leaked ? t('agents.panel.unfinished') : m.text || t('agents.panel.failed')}</span>
          {onRetry ? <button type="button" className="ya-btn" onClick={onRetry}>{t('agents.panel.tryAgain')}</button> : null}
        </div>
      ) : m.status === 'done' && m.text ? <Answer m={m} tasks={tasks} /> : null}
      {rest.length && !failed ? (
        <div className="ya-src">
          {rest.map((s) => <button key={s.id} type="button" className={s.kind} title={s.kind === 'url' ? s.id : undefined} onClick={() => openLine(s.kind, s.id)}>{s.label}</button>)}
        </div>
      ) : null}
      {!failed && m.status === 'done' ? <Applied applied={m.applied} /> : null}
      {last && choices.length && m.status === 'done' && !m.stopped ? (
        <div className="ya-acts">{choices.map((c) => <button key={c.send} type="button" title={c.hint} onClick={() => onChoice(c.send)}>{c.label}</button>)}</div>
      ) : null}
    </div>
  );
}

const appliedWhen = (at: number) => new Date(at).toLocaleDateString(locale(), { month: 'short', day: 'numeric' });

/**
 * Which standing instructions and skills this reply ran with (Settings › yoji Agent): one quiet line under the answer
 * that opens to the list, each row opening that page.
 */
function Applied({ applied }: { applied: AgentMessage['applied'] }): ReactElement | null {
  const t = useT();
  const [open, setOpen] = useState(false);
  const line = appliedSummary(applied);
  if (!applied || !line) return null;
  return (
    <div className="ya-ap">
      <button type="button" className="ya-ap-sum" aria-expanded={open} aria-label={t('agents.panel.appliedLabel', { line })} onClick={() => setOpen((o) => !o)}>
        <span>{t('agents.panel.applied')}</span>
        <span className="what">{line}</span>
        <span className="chev">{I.chev}</span>
      </button>
      {open ? (
        <ul className="ya-ap-list">
          {applied.instructions.map((i) => (
            <li key={i.scope}>
              <button type="button" onClick={() => openSettings('agent')}>
                <b>{t(i.scope === 'workspace' ? 'agents.panel.workspaceInstructions' : 'agents.panel.personalInstructions')}</b>
                <span>{i.isDefault ? t('agents.panel.yojiDefault') : i.updatedAt ? t('agents.panel.edited', { date: appliedWhen(i.updatedAt) }) : ''}</span>
              </button>
            </li>
          ))}
          {applied.skills.map((s) => (
            <li key={s}>
              <button type="button" onClick={() => openSettings('agent')}>
                <b className="sk">{s}</b>
                <span>{t('agents.panel.skillLoaded')}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** The pictures of files that went out with a question still on its way, by storage id, until the chat shows it. */
const sentPreviews = new Map<string, string>();

/** A file on a question: the chat's copy has its link, one still on its way its storage id. */
type AskFile = Omit<StoredFile, 'storageId'> & { storageId?: string; url?: string | null };

/** A sent file as the chat draws it: its own link once the chat has it, else the picture it had in the composer. */
const sentFile = (f: AskFile) => ({ name: f.name, type: f.type, bytes: f.bytes, url: f.url ?? (f.storageId && f.type.startsWith('image/') ? sentPreviews.get(f.storageId) ?? null : null) });

/** A chip in a sent question opens its task or document. */
const openMention = (m: Mention) => openLine(m.kind, m.id);

/**
 * A question as you sent it: its files, then exactly what you typed, with each @ chip drawn as the composer drew it. The
 * context chip it went with (the open task or document) stays on the message for the agent and isn't drawn: you didn't
 * type it, so it doesn't read as a tag you added.
 */
function You({ text, place, files, onShow }: { text: string; place?: string; files?: readonly AskFile[]; onShow: (s: Shown) => void }): ReactElement {
  const fresh = useFresh();
  const bubble = !!text;
  return (
    <>
      {files?.length ? <div className={`ya-youfiles ${fresh ? 'fresh' : ''}`} data-place={bubble ? undefined : place}><SentFiles files={files.map(sentFile)} onShow={onShow} /></div> : null}
      {bubble ? (
        <div className={`ya-you ${fresh ? 'fresh' : ''}`} dir="auto" data-place={place}>
          <Folded text={text} render={(t) => withMentionChips(t, (s) => withChannelChips(s), openMention)} />
        </div>
      ) : null}
    </>
  );
}

/**
 * A new chat: three or four asks fitted to what you're looking at, nothing else. An ask that only reads
 * goes at once; one that would change something lands in the box for you to check and send.
 */
function Start({ items, onPick }: { items: Suggestion[]; onPick: (s: Suggestion) => void }): ReactElement {
  return (
    <div className="ya-start">
      <div className="ya-sugs" role="list">
        {items.map((it) => (
          <button key={it.text} type="button" role="listitem" className="ya-sug" onClick={() => onPick(it)}>
            <span className="ic">{SUG_ICONS[it.icon]}</span>
            <span className="t">{it.text}</span>
            <span className="k" aria-hidden="true">{it.reads ? '↵' : '→'}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Before the first message when no model can answer: yoji Agent would only fail after you typed. */
function NoModel(): ReactElement {
  const t = useT();
  return (
    <div className="ya-start">
      <p className="h">{t('agents.panel.connectModel')}</p>
      <p className="s">{t('agents.panel.connectModelBody')}</p>
      <button type="button" className="btn pri ya-connect" onClick={() => openSettings('chats')}>{t('agents.panel.connectModel')}</button>
    </div>
  );
}

/** Before the first message while yoji's server is out of reach: what you type waits on this Mac (agentOutbox). */
function Unreachable(): ReactElement {
  const t = useT();
  return (
    <div className="ya-start">
      <p className="h">{t('agents.panel.unreachable')}</p>
      <p className="s">{t('agents.panel.unreachableBody')}</p>
      <TryAgain className="btn ya-connect" />
    </div>
  );
}

export function AgentPanel(): ReactElement {
  const t = useT();
  const ui = useUI(), m = useModel(), conn = useAgentConn(), status = useModelStatus(conn), agentModel = useAgentModel(conn);
  const noModel = !!status && !status.active && !(agentModel?.pick && !agentModel.missing);
  const chatId = useAgentChat(), chats = useAgentChats(conn), live = useAgentMessages(conn, chatId);
  /** The model this chat runs on, or a new chat will start on (Settings › Chats), named beside the title; nothing here changes it. */
  const models = useAgentModels(), startPick = defaultPick(agentModel), chatPick = chats?.find((c) => c._id === chatId)?.model ?? null;
  const modelName = models.built ? models.built.list.items.find((x) => x.id === choiceOf(models.built!.refs, (chatId ? chatPick : null) ?? startPick)?.modelId)?.name ?? null : null;
  const outbox = useAgentOutbox(), up = useAgentUp(conn), offline = useOffline(), messages = withStops(live, outbox);
  const agentKey = agentDraftKey(chatId), stored = useDraft(drafts, agentKey).text;
  const setStored = (v: SetStateAction<string>) => drafts.set(agentKey, 'text', v);
  /** The chips belong to the chat's draft, as its text does; they upload to Convex storage as a plain chat's do. */
  const source = useIntegrationsSource(), ups = useUploads('plain', source, agentKey);
  const on = chatRunsOn(status, chatId ? chatPick : null, startPick), takes = on ? chatTakes(on.kind, on.model) : [];
  const off = t('chats.files.off', { model: modelName ?? on?.model ?? '' });
  const { misfit, block } = modelFilesBlock(takes, ups.list, off);
  const [viewing, setViewing] = useState<Shown | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const docs = useDocuments();
  const context = contextOf(ui, m, (id) => docs.documents.find((d) => d._id === id)?.title), ctxKey = context ? `${context.kind}:${context.ids?.join(',') ?? context.label}` : '';
  const [dropped, setDropped] = useState<string | null>(null);
  const chip = context && dropped !== ctxKey ? context : null;
  /** The chip that just went (dismissed, or its task or document closed), drawn fading out until it's gone. */
  const [gone, setGone] = useState<AgentContext | null>(null), was = useRef<AgentContext | null>(null);
  useLayoutEffect(() => {
    const prev = was.current;
    was.current = chip;
    if (chip || !prev) {
      setGone(null);
      return;
    }
    setGone(prev);
    const id = setTimeout(() => setGone(null), reduced() ? 0 : 180);
    return () => clearTimeout(id);
  }, [chip ? ctxKey : '', chip?.label]);
  const ctxShown = chip ?? gone;
  const panel = useRef<HTMLElement>(null), input = useRef<HTMLTextAreaElement>(null), body = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null);
  /** The box's text is the draft with each @ chip in its pads; the draft itself never holds them (useMentions). */
  const ments = useMentions(input, stored, setStored, chip), { text, setText } = ments;
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const shown = chatId ? messages ?? [] : [];
  const keys = messageKeys(shown);
  /** Your questions on their way (shared/agentOutbox), drawn under the chat until it shows them. */
  const sends = sendsIn(outbox, chatId, chatId ? live : undefined);
  const working = answering(messages);
  const busy = sends.some((s) => !s.failed) || working;
  useEffect(() => {
    if (chatId && live) settleAgentSends(chatId, live);
  }, [chatId, live]);
  /** The chat on screen has no unread reply: what lands while you're looking is seen. */
  const repliedAt = chats?.find((c) => c._id === chatId)?.repliedAt;
  useEffect(() => {
    if (chatId && repliedAt) markSeen(chatId, repliedAt);
  }, [chatId, repliedAt]);
  const close = () => setUI({ agent: false, agentMin: false });
  const minimize = () => setUI({ agentMin: true });
  const draft = useRef(text), at = useRef<[number, number]>([0, 0]), caret = useRef<number | null>(null);
  draft.current = text;
  const ready = !chatId || !!messages;
  const [opened, setOpened] = useState(() => ({ chat: chatId, ready, at: performance.now() }));
  if (opened.chat !== chatId || opened.ready !== ready) setOpened({ chat: chatId, ready, at: performance.now() });
  const voice = useVoice(conn, (said, andSend, replace) => {
    const r = (replace ? replaceTranscript(draft.current, replace, said) : null) ?? insertTranscript(draft.current, at.current[0], at.current[1], said);
    if (!r) return;
    if (andSend && !busy) return void sendBox(r.value);
    caret.current = r.caret;
    setText(r.value);
  });
  const phase = voice.state.phase;
  const listen = (hold = false) => {
    const el = input.current;
    at.current = el ? [el.selectionStart, el.selectionEnd] : [text.length, text.length];
    voice.start(hold);
  };
  useLayoutEffect(() => {
    const el = input.current, c = caret.current;
    if (!el || c === null) return;
    caret.current = null;
    el.focus();
    el.setSelectionRange(c, c);
  }, [text]);
  useAutoGrow(input, text);
  const tags = useChannelTags(input, text, setText);

  /*
   * Scroll follows the newest message only while you're at the bottom (shared/chatScroll, as in Captain chats). Steps,
   * cards and the answer growing a reply keep you at the bottom frame by frame while you're there; scroll up and they
   * leave you where you are, and "Jump to latest" counts each answer that landed meanwhile.
   *
   * Each chat keeps its place for the session (chatPlace, shared with the Agents page): its end, or the message at the
   * top of the view. Opening it puts it back there before it paints, never gliding there from the top, and holds it there
   * while it lays out, until you touch the list or something new lands. A chat you've never opened starts at its end.
   */
  const follow = useRef(startFollow());
  const [held, setHeld] = useState<number | null>(null);
  const keep = useRef(0), glide = useRef<number | null>(null), tall = useRef(0);
  const place = useChatPlace(body);
  /** To the newest message: at once for a step or a line, or gliding on the slide curve when an answer lands at once. */
  const toEnd = (smooth = false) => {
    const el = body.current;
    if (!el) return;
    if (!smooth || reduced() || el.scrollHeight - el.clientHeight - el.scrollTop < 48) {
      if (glide.current === null) el.scrollTop = el.scrollHeight;
      return;
    }
    if (glide.current !== null) cancelAnimationFrame(glide.current);
    const from = el.scrollTop, t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / SLIDE_MS);
      el.scrollTop = from + (el.scrollHeight - el.clientHeight - from) * slideAt(k);
      glide.current = k < 1 && follow.current.pinned ? requestAnimationFrame(step) : null;
    };
    glide.current = requestAnimationFrame(step);
  };
  const reread = () => {
    const el = body.current;
    if (!el || !place.chat() || glide.current !== null || performance.now() < keep.current) return;
    follow.current = followScrolled(follow.current, nearBottom(el.scrollHeight, el.scrollTop, el.clientHeight));
    setHeld(follow.current.pinned ? null : follow.current.unseen);
    place.save(follow.current.pinned);
  };
  /*
   * Opening the panel, or another chat in it, puts focus on the panel itself and not in the composer, so J/K, E, ⌘K and
   * the other shortcuts still reach the app (agentDismiss). Enter or a click starts typing. Already in the composer,
   * you stay there. Closing it hands focus back to the app.
   */
  const onScreen = ui.agent && !ui.agentMin;
  useEffect(() => {
    const el = panel.current, f = document.activeElement;
    const to = el && panelFocus(onScreen, { inPanel: !!f && el.contains(f), inField: inTextField(f) });
    if (to === 'panel') el?.focus({ preventScroll: true });
    if (to === 'app' && f instanceof HTMLElement) f.blur();
  }, [onScreen, chatId]);
  useEffect(() => {
    const el = body.current, inner = list.current;
    if (!el || !inner) return;
    el.addEventListener('scroll', reread, { passive: true });
    const ro = new ResizeObserver(() => {
      const grew = inner.scrollHeight - tall.current;
      tall.current = inner.scrollHeight;
      if (place.chat() && !place.holding() && follow.current.pinned && performance.now() >= keep.current) toEnd(grew > 48);
    });
    ro.observe(inner);
    ro.observe(el);
    return () => (el.removeEventListener('scroll', reread), ro.disconnect());
  }, []);
  useLayoutEffect(() => {
    const el = body.current, inner = list.current, id = tabOf(chatId);
    const ids = [...followKeys(shown), ...sends.map((s) => `pending:${s.id}`)];
    if (place.chat() !== id) {
      if (glide.current !== null) cancelAnimationFrame(glide.current);
      glide.current = null;
      setHeld(null);
      if (!ready || !el || !inner) return place.close();
      const pinned = place.open(id);
      follow.current = { ...startFollow(ids), pinned };
      tall.current = inner.scrollHeight;
      setHeld(pinned ? null : 0);
      return;
    }
    const r = followArrived(follow.current, ids);
    if (r.follow.known !== follow.current.known) place.release();
    follow.current = r.follow;
    const grew = inner ? inner.scrollHeight - tall.current : 0;
    if (inner) tall.current = inner.scrollHeight;
    if (r.toEnd) toEnd(grew > 48);
    setHeld(r.follow.pinned ? null : r.follow.unseen);
  }, [chatId, messages, sends.length]);
  /** Opening or folding a reply's steps keeps your place: the list doesn't chase the bottom while it moves. */
  const holdPlace = () => {
    keep.current = performance.now() + 300;
    setTimeout(reread, 320);
  };
  const jump = () => {
    follow.current = followRejoin(follow.current);
    place.release();
    setHeld(null);
    const el = body.current;
    el?.scrollTo({ top: el.scrollHeight, behavior: reduced() ? 'auto' : 'smooth' });
  };

  useEffect(() => {
    if (!conn || !messages) return;
    for (const msg of messages) for (const c of msg.cards) {
      const id = `${msg._id}:${c.id}`;
      if (c.state !== 'applied' || !c.undoable || c.review || stacked.has(id)) continue;
      stacked.add(id);
      if (Date.now() - msg.createdAt > 5 * 60_000) continue;
      pushUndoStep(() => agentUndo(conn, msg._id, c.id).then((r) => r.ok, () => false));
    }
  }, [messages, conn]);
  // Esc closes the panel wherever focus is, unless a dialog, a field outside it or its own ⋯ menu takes the Esc; in the
  // composer the first Esc only steps out to the panel. Enter on the panel starts typing. A click on the app behind the
  // panel does not close it: people reach for tasks while the panel is open.
  useEffect(() => bindAgentDismiss((target) => {
    const f = document.activeElement as HTMLElement | null, inside = !!f && !!panel.current?.contains(f);
    return {
      covered: !!getUI().layers.length,
      menuOpen: !!panel.current?.querySelector('.ya-menu, .ch-pick, .ym-pick'),
      fieldOutside: !!f && !inside && (f.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(f.tagName)),
      fieldInside: inside && inTextField(f),
      onPanel: !!target && target === panel.current,
    };
  }, close, {
    leave: () => panel.current?.focus({ preventScroll: true }),
    type: () => {
      const el = input.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    },
  }), []);

  /** Keeps the question on this device before the box clears, then sends it (shared/agentOutbox); a new chat starts on Settings › Chats' model. */
  /** Asks `value`, with `files` already in storage (a Try again's); false when it can't go now. */
  const send = (value: string, ctx = chip, files: StoredFile[] = []): boolean => {
    const ask = unpadMentions(value).trim();
    if ((!ask && !files.length) || !conn || busy || noModel) return false;
    follow.current = followRejoin(follow.current);
    place.release();
    const model = chatId ? null : startPick;
    queueAgentSend(conn, { id: crypto.randomUUID(), chat: chatId, text: ask ? ments.encode(ask, tags.encode) : '', context: ctx, ...(model ? { model } : {}), files });
    setText('');
    tags.clear();
    ments.clear();
    return true;
  };
  /** Sends what the composer holds: its words and its chips, once every chip has uploaded. */
  const sendBox = (value: string) => {
    if (ups.list.length && block) return void toast(block, false, 'error');
    const sent = ups.list;
    for (const u of sent) {
      const url = ups.previews[u.id];
      if (url && u.fileId && u.type.startsWith('image/')) (keepPreview(url), sentPreviews.set(u.fileId, url));
    }
    if (send(value, chip, storedFiles(sent)) && sent.length) ups.set([]);
  };
  /** The paperclip, a paste and a drop all come here: a model that reads text only says so, and a PDF it can't read is refused by name. */
  const attach = (files: FileList | File[]) => {
    input.current?.focus();
    const { take, refused } = modelAttach(takes, [...files], off);
    if (refused) toast(refused, false, 'error');
    if (take.length) ups.add(take);
  };
  const canAttach = !!conn && !noModel;
  const comp = useRef<HTMLDivElement>(null);
  const drop = useFileDropTarget(comp, canAttach ? attach : null);
  usePastedFiles(() => panel.current, attach, false);
  const stop = () => {
    const reply = messages?.findLast((x) => x.status === 'working');
    if (!conn || !chatId || !reply) return;
    queueAgentStop(conn, chatId, reply);
    input.current?.focus();
  };
  /** Puts a question that didn't go back in the box. */
  const takeBack = (id: string) => {
    const s = removeAgentSend(id);
    const back = s ? tags.restore(ments.restore(s.text)) : '';
    if (s) setText((cur) => cur || back);
    if (s?.files?.length) ups.set((cur) => (cur.length ? cur : storedUploads(s.files)));
    input.current?.focus();
  };
  const fresh = () => {
    setAgentChat(null);
    if (!inTextField(document.activeElement)) panel.current?.focus({ preventScroll: true });
  };
  const pick = (s: Suggestion) => {
    if (s.reads) return void send(s.text);
    setText(s.text);
    caret.current = s.text.length;
  };
  const title = chats?.find((c) => c._id === chatId)?.title ?? (sends[0] ? plainMentions(sends[0].text) || sends[0].files?.[0]?.name : null) ?? null;
  const empty = !shown.length && !sends.length;
  const canSend = !busy && !noModel && (!!text.trim() || !!ups.list.length) && !(ups.list.length && block) && phase !== 'starting' && phase !== 'finalizing';

  return (
    <aside ref={panel} className="ya-panel" role="complementary" aria-label="yoji Agent" tabIndex={-1} onKeyDown={(e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        e.stopPropagation();
        fresh();
      }
    }}>
      <div className="ya-ph">
        <AgentMark size={16} live={busy} />
        <span className="ttl" title={title ?? undefined}>{title ?? 'yoji Agent'}</span>
        {modelName ? <span className="ya-modelchip" title={chatId ? t('agents.panel.modelRuns') : t('agents.panel.modelStarts')}>{modelName}</span> : null}
        <span className="sp" />
        <button type="button" className="ya-ib" title={keyText(t('agents.panel.newChatKeys', { keys: '⌘N' }))} aria-label={t('chats.new')} disabled={empty} onClick={fresh}>{I.compose}</button>
        <History conn={conn} chats={chats} open={chatId} />
        <button type="button" className="ya-ib" title={t('agents.panel.minimize')} aria-label={t('agents.panel.minimizeAgent')} onClick={minimize}>{minIcon}</button>
        <button type="button" className="ya-ib" title={t('agents.panel.closeKeys', { keys: 'Esc' })} aria-label={t('agents.panel.closeAgent')} onClick={close}>{I.x}</button>
      </div>
      <ChatTabs chats={chats} open={chatId} busy={busy} title={title} />
      <Opened.Provider value={opened.at}>
        <div className="ya-body" ref={body} onPointerDownCapture={(e) => (pressed.current = { x: e.clientX, y: e.clientY })} onClickCapture={(e) => {
          if (!selectedByDrag(pressed.current, e, getSelection()?.toString() ?? '')) return;
          e.preventDefault();
          e.stopPropagation();
        }}>
          <div className="ya-list" ref={list}>
            {empty ? (
              chatId && !messages ? null : offline ? <Unreachable /> : noModel ? <NoModel /> : <Start items={suggestions(chip)} onPick={pick} />
            ) : [
              ...shown.map((msg, i, all) => msg.role === 'user' ? (
                <You key={keys[i]} text={msg.text} place={msg._id} files={msg.files} onShow={setViewing} />
              ) : conn ? (
                <Fragment key={keys[i]}>
                  <Reply conn={conn} m={msg} last={i === all.length - 1 && !sends.length} onToggle={holdPlace} onChoice={(c) => send(c)} onRetry={(() => {
                    const again = (msg.status === 'error' || replyLeaked(msg)) && i === all.length - 1 ? retryOf(all, msg._id) : null;
                    return again ? () => void send(again.text, again.context, again.files) : null;
                  })()} />
                  {!up && stopping(outbox, msg._id) ? <div className="ya-stopwait"><SendLine send={{ state: 'waiting' }} /></div> : null}
                </Fragment>
              ) : null),
              ...sends.flatMap((s) => [
                <You key={askKey(s.id)} text={s.text} files={s.files} onShow={setViewing} />,
                <Fragment key={answerKey(s.id)}>
                  {s.failed ? <SendLine send={{ state: 'failed', error: s.failed, retry: () => conn && retryAgentSend(conn, s.id), edit: () => takeBack(s.id), remove: () => void removeAgentSend(s.id) }} /> : !s.sent && !up ? <SendLine send={{ state: 'waiting' }} /> : conn ? (
                    <Reply conn={conn} m={pendingReply(s)} last onToggle={holdPlace} onChoice={(c) => send(c)} onRetry={null} />
                  ) : null}
                </Fragment>,
              ]),
            ]}
          </div>
          {held !== null ? (
            <div className="ya-jumpwrap">
              <button type="button" className="ya-jump" onClick={jump}>{jumpLabel(held)}{downIcon}</button>
            </div>
          ) : null}
        </div>
      </Opened.Provider>
      <div ref={comp} className={`ibx-reply cap-reply cap-reply-beta ya-comp${drop ? ' file-drop' : ''}`} onClick={() => input.current?.focus()}>
        <div className="ibx-reply-main">
          <UploadChips up={ups} />
          {misfit && block ? <div className="up-err" role="alert">{block}</div> : null}
          <ChannelPicker tags={tags} />
          <MentionPicker ments={ments} />
          <ChipField tags={tags} mentions={{ picked: ments.picked, runs: (t, plain) => mentionChipRuns(t, ments.picked, plain) }}>
          <textarea
            ref={input}
            dir="auto"
            rows={1}
            aria-label={t('agents.panel.askAgent')}
            placeholder={offline && empty ? t('agents.panel.unreachable') : noModel ? t('agents.panel.connectToAsk') : busy ? t('agents.panel.workingDots') : chip ? t('agents.panel.askAbout') : t('agents.panel.askYoji')}
            value={text}
            aria-autocomplete="list"
            aria-expanded={ments.open}
            onChange={(e) => (setText(e.target.value), tags.watch(e.target.value, e.target.selectionStart), ments.watch(e.target.value, e.target.selectionStart))}
            onSelect={(e) => ments.query && ments.watch(e.currentTarget.value, e.currentTarget.selectionStart)}
            onCopy={ments.onClip}
            onCut={ments.onClip}
            onDragStart={ments.onClip}
            onPaste={(e) => {
              if (!e.clipboardData.files.length) return;
              e.preventDefault();
              attach(e.clipboardData.files);
            }}
            onKeyDown={(e) => {
              if (ments.onKey(e)) return;
              if (tags.onKey(e)) return;
              if (primaryDown(e) && e.altKey && e.code === 'KeyV') {
                e.preventDefault();
                if (!e.repeat && (phase === 'idle' || phase === 'error')) listen(true);
                return;
              }
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              if (phase === 'recording') voice.accept(true);
              else if (phase === 'idle' || phase === 'error') sendBox(text);
            }}
          />
          </ChipField>
          <VoiceStrip voice={voice} />
        </div>
        <input ref={picker} type="file" multiple hidden accept={chatAccept(takes)} onChange={(e) => (e.target.files && attach(e.target.files), (e.target.value = ''))} />
        <div className="cap-reply-row">
          <button
            type="button"
            className="ibx-clip"
            aria-label={t('agents.captain.attach')}
            title={takes.length ? t('agents.captain.attachHint', { limits: takes.includes('pdf') ? UPLOAD_LIMITS.plain : t('chats.files.limitsImages', { count: UPLOAD_MAX }) }) : off}
            aria-disabled={!takes.length || undefined}
            disabled={!canAttach || ups.list.length >= UPLOAD_MAX}
            onClick={(e) => (e.stopPropagation(), takes.length ? picker.current?.click() : toast(off, false, 'error'))}
          >
            {I.plus}
          </button>
          {ctxShown ? (
            <span className={chip ? 'ya-ctx' : 'ya-ctx out'} title={ctxShown.label} aria-hidden={chip ? undefined : true}>
              <span className="ic" key={ctxShown.kind}>{CHIP_ICONS[ctxShown.kind]}</span>
              <span className="l" key={ctxShown.ids?.join(',') ?? ctxShown.label}>{ctxShown.label}</span>
              <button type="button" className="x" tabIndex={chip ? undefined : -1} aria-label={t('agents.panel.dropContext')} onClick={(e) => (e.stopPropagation(), chip && setDropped(ctxKey))}>{I.x}</button>
            </span>
          ) : null}
          <span className="sp" />
          {phase === 'recording' ? null : (
            <>
              <MicButton voice={voice} onListen={listen} />
              {working ? (
                <button type="button" className="ibx-send" aria-label={t('agents.panel.stop')} title={t('agents.panel.stop')} disabled={!chatId} onClick={(e) => (e.stopPropagation(), stop())}>{stopIcon}</button>
              ) : (
                <button type="button" className="ibx-send" aria-label={t('chats.send')} title={ups.list.length && block ? block : t('agents.panel.sendKeys', { keys: '↵' })} disabled={!canSend} onClick={(e) => (e.stopPropagation(), sendBox(text))}>{sendIcon}</button>
              )}
            </>
          )}
        </div>
      </div>
      {viewing ? <Lightbox images={viewing.images} start={viewing.start} onClose={() => setViewing(null)} /> : null}
    </aside>
  );
}

/** How far the minimized pills sit from the window's right edge, and from its bottom edge or a composer's top edge. */
export const DOCK_INSET = 8;

/**
 * The minimized dock's bottom edge on a page with a chat composer docked at its bottom (a Captain, Capy or local agent
 * chat, or an Inbox reply): DOCK_INSET above the highest one's top edge, so the composer's own corner and the button
 * below it stay clear. Null everywhere else, where the dock keeps the window's corner. An inline edit box higher up the
 * page isn't docked at the bottom, so it doesn't count.
 */
export function dockLift(composers: readonly Pick<DOMRect, 'top' | 'bottom' | 'width'>[], viewport: number): number | null {
  const tops = composers.filter((r) => r.width > 0 && r.bottom > viewport - 160).map((r) => r.top);
  return tops.length ? Math.round(viewport - Math.min(...tops) + DOCK_INSET) : null;
}

/** The cards and split panes the dock can sit in: the view's card, each pane of a split view, and In flight's card or sheet. */
const DOCK_COLUMNS = 'main.panel, main.panel .split.on > .split-pane, aside.flight';

/**
 * Which of these columns holds the window's bottom-right corner, where the dock sits: of the ones that reach the corner,
 * the innermost (the furthest right, then the lowest), so In flight beside or over the view and a split's right or
 * bottom pane win over the view's card. -1 when none reaches it.
 */
export function dockColumn(columns: readonly Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom' | 'width'>[], width: number, height: number): number {
  let best = -1;
  columns.forEach((r, i) => {
    if (r.width <= 0 || r.right < width - 3 * DOCK_INSET || r.bottom < height - 3 * DOCK_INSET) return;
    const b = columns[best];
    if (!b || r.left > b.left || (r.left === b.left && r.top > b.top)) best = i;
  });
  return best;
}

interface DockPlace {
  lift: number | null;
  room: number | null;
  /** A card on screen shows the Agent row under its composer (AgentButton), which holds the recent chats instead. */
  row: boolean;
}

/**
 * Where the dock goes on the page on screen: dockLift over the composers in the column under the dock's corner, and the
 * room that column leaves it, so the pills never hang over a composer in another card or pane, or across the gap between
 * them, and whether a card on screen shows the Agent row, where the dock gives way. Measured again when a composer or a
 * column comes, goes or changes size, or the window resizes.
 */
function useDockPlace(): DockPlace {
  const [place, setPlace] = useState<DockPlace>({ lift: null, room: null, row: false });
  useLayoutEffect(() => {
    const scope = document.querySelector('.cards') ?? document.querySelector('main.panel') ?? document.body;
    let watched: HTMLElement[] = [], last: DockPlace = { lift: null, room: null, row: false };
    const sizes = new ResizeObserver(() => measure());
    const measure = () => {
      const columns = [...document.querySelectorAll<HTMLElement>(DOCK_COLUMNS)];
      const found = [...scope.querySelectorAll<HTMLElement>('.ibx-reply')];
      const all = [...columns, ...found];
      if (all.length !== watched.length || all.some((c, i) => c !== watched[i])) {
        sizes.disconnect();
        for (const c of all) sizes.observe(c);
        watched = all;
      }
      const rects = columns.map((c) => c.getBoundingClientRect());
      const at = dockColumn(rects, window.innerWidth, window.innerHeight), column = columns[at];
      const mine = column ? found.filter((c) => column.contains(c)) : found;
      const next = { lift: dockLift(mine.map((c) => c.getBoundingClientRect()), window.innerHeight), room: column ? Math.round(window.innerWidth - rects[at]!.left - 2 * DOCK_INSET) : null, row: !!scope.querySelector('.ya-under') };
      if (next.lift !== last.lift || next.room !== last.room || next.row !== last.row) setPlace((last = next));
    };
    const pages = new MutationObserver(measure);
    pages.observe(scope, { childList: true, subtree: true });
    window.addEventListener('resize', measure);
    measure();
    return () => {
      pages.disconnect();
      sizes.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  return place;
}

/**
 * The minimized panel: a pill in the panel's corner with the chat's title, shimmering while yoji works, and one more
 * pill to its left for each other open tab, with that chat's mark. A click, ⌘J or the sidebar
 * row opens the same chat again (another pill opens its chat); messages live in Convex and each chat's unsent draft
 * in drafts, so nothing is lost while it's folded. On an Agents chat the dock gives way to the recent chats in the row
 * under the composer (AgentButton), so it never sits above that composer.
 */
export function AgentPill(): ReactElement | null {
  const t = useT();
  const conn = useAgentConn(), chatId = useAgentChat(), chats = useAgentChats(conn), live = useAgentMessages(conn, chatId);
  const outbox = useAgentOutbox(), busy = answering(withStops(live, outbox)) || sendsIn(outbox, chatId, chatId ? live : undefined).some((s) => !s.failed);
  const tabs = useAgentTabs(), open = chats?.find((c) => c._id === chatId);
  const title = open?.title ?? 'yoji Agent';
  const others = tabs.tabs.filter((id) => id !== tabOf(chatId)).flatMap<{ id: string | null; title: string; mark: ChatMark }>((id) => {
    if (id === NEW_TAB) return [{ id: null, title: t('chats.new'), mark: null }];
    const c = chats?.find((x) => x._id === id);
    return c ? [{ id: c._id, title: c.title, mark: chatMark(c._id, c, tabs, false) }] : [];
  });
  const { lift, room, row } = useDockPlace();
  if (row) return null;
  return (
    <div className="ya-dock" style={{ ...(lift === null ? {} : { '--dock-bottom': `${lift}px` }), ...(room === null ? {} : { '--dock-room': `${room}px` }) } as CSSProperties}>
      {others.map((c, i) => (
        <button key={c.id ?? NEW_TAB} type="button" className="ya-pillbar other" style={{ order: others.length - i }} aria-label={t('agents.panel.openNamed', { title: c.title })} title={c.title} onClick={() => (setAgentChat(c.id), setUI({ agent: true, agentMin: false }))}>
          <Mark mark={c.mark} />
          <span className="t">{c.title}</span>
        </button>
      ))}
      <button type="button" className="ya-pillbar" aria-label={t('agents.panel.openAgentNamed', { title })} title={keyText(t('agents.panel.openKeys', { keys: '⌘J' }))} onClick={() => setUI(agentToggled)}>
        <AgentMark size={14} live={busy} />
        <span className={`t ${busy ? 'ag-shimmer' : ''}`}>{title}</span>
        {open && !busy && chatMark(open._id, open, tabs, false) === 'unread' ? <Mark mark="unread" /> : null}
      </button>
    </div>
  );
}
