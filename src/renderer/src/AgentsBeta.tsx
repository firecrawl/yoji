// The agents panel's own pieces: quiet rows (an agent's face, name and time; a chat's adds its newest message), the
// starter agent an empty workspace shows, a new chat, and the Captain dialog. Agents.tsx lays them out.
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Sparkle } from 'lucide-react';
import { agentBrief, INSTRUCTIONS_MAX, NAME_MAX, STARTER_AGENT } from '../../shared/agentsPanel';
import { captainWord, waiting, type Captain } from '../../shared/captains';
import { resolveModel, type ModelChoice } from '../../shared/capyModels';
import type { IntegrationsSource } from '../../shared/integrations';
import { newRequestId } from '../../shared/newChat';
import type { AgentConnection } from '../../shared/agentAdapter';
import { choiceOf, refOf, type AgentModelRef } from '../../shared/agentModels';
import { DraftRefused, sendDraft } from '../../shared/draftChat';
import { AgentPaneHead } from './agentsUi';
import { useAutoGrow } from './autoGrow';
import { CaptainFace, RowMore, RowPin, sendIcon } from './Captains';
import { I } from './icons';
import { integrationError, listAge, useCapyModels, useModelDefaults } from './integrationsData';
import { useAgentModels } from './AgentModelPicker';
import { ModelPicker } from './ModelPicker';
import { BrandMark, MODEL_MARKS, ProviderMark } from './ProviderMark';
import { openSettings, toast } from './store';
import { MicButton, useDictation, VoiceStrip } from './voice';
import { AgentButton } from './AgentButton';
import { CapyConnect } from './CapyConnect';
import { ChannelPicker, ChipField, useChannelTags } from './ChannelTags';
import './AgentsBeta.css';
import { CANVAS } from '../../shared/canvasAgent';
import { useT } from '../../shared/i18n/react';

/**
 * A chat's face: the mark of where it lives (the agent's logo, or Capy's mark on a quiet tile), wearing the chat's state
 * badge. A plain chat shows its model maker's mark from the picker's table (chatMaker), or a neutral spark on the tile
 * when nothing names the maker or the maker has no mark; never an agent's logo.
 */
export function ChatFace({ source, company, size = 28, badge }: { source: 'capy' | typeof CANVAS | 'model'; company?: string | null; size?: number; badge?: ReactNode }): ReactElement {
  const mark = source === 'model' && company ? MODEL_MARKS[company] : undefined;
  return (
    <span className={`ag-av agb-face ${source}`} style={{ width: size, height: size }} aria-hidden="true">
      {mark ? <BrandMark mark={mark} size={Math.round(size * 0.58)} /> : source === 'model' ? <Sparkle size={Math.round(size * 0.55)} strokeWidth={1.75} /> : <ProviderMark provider={source} size={source === CANVAS ? size : Math.round(size * 0.58)} />}
      {badge}
    </span>
  );
}

/** A section's title, with a + that shows on hover (the sidebar's Projects + exactly) when the section can start something. */
export function SectionHead({ id, title, add }: { id: string; title: string; add?: { label: string; run: (at: HTMLElement) => void } }): ReactElement {
  return (
    <div className={add ? 'ag-sec with-add' : 'ag-sec'} data-flip={`sec:${id}`}>
      {title}
      {add ? (
        <button className="ib" title={add.label} aria-label={add.label} onClick={(e) => add.run(e.currentTarget)}>
          {I.plus}
        </button>
      ) : null}
    </div>
  );
}

interface RowBase { on: boolean; tab: boolean; menu: boolean; now: number; onPick: () => void; onMenu: (x: number, y: number, top: number) => void; onPin?: () => void; read?: () => void }

/** How long the pointer rests on a row before its chat starts loading: long enough that sweeping across the list reads nothing. */
const INTENT_MS = 80;
let intent: ReturnType<typeof setTimeout> | undefined;
/** Starts reading a row's chat when the pointer rests on it or presses it, so the chat is there by the click instead of after it. */
const intentProps = (on: boolean, read?: () => void) =>
  !read || on
    ? {}
    : {
        onPointerEnter: () => {
          clearTimeout(intent);
          intent = setTimeout(read, INTENT_MS);
        },
        onPointerLeave: () => clearTimeout(intent),
        onMouseDown: () => {
          clearTimeout(intent);
          read();
        },
      };

/** An agent (a Capy Captain): its face with the needs-you badge, its name and its time, and under them its status word in grey. */
export function AgentRow({ c, on, tab, menu, now, onPick, onMenu, onPin, read }: RowBase & { c: Captain }): ReactElement {
  const t = useT();
  return (
    <div
      role="option"
      aria-selected={on}
      tabIndex={tab ? 0 : -1}
      data-flip={`capy:${c.id}`}
      className={`ibx-row ag-row agb-row ${on ? 'on' : ''} ${menu ? 'ctx' : ''} ${waiting(c) ? 'unread' : ''} ${c.cleared ? 'ag-gone' : ''}`}
      {...intentProps(on, read)}
      onClick={onPick}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(e.clientX, e.clientY, e.currentTarget.offsetTop);
      }}
    >
      <RowMore onMenu={onMenu} />
      <i className="ibx-dot" aria-label={waiting(c) ? t('agents.list.needsYou') : undefined} />
      <CaptainFace c={c} />
      <div className="ibx-rt">
        <div className="ibx-l1">
          <span className="ibx-author">{c.name}</span>
          <span className="ibx-time" title={new Date(c.lastActivityAt).toLocaleString()}>
            <span className="ag-ago">{listAge(c.lastActivityAt, now)}</span>
          </span>
          {onPin ? <RowPin pinned={!!c.pinnedAt} onPin={onPin} /> : null}
        </div>
        <div className="ibx-ctx">{captainWord(c)}</div>
      </div>
    </div>
  );
}

/** A row's title as a field while you rename it: Return or clicking away saves, Esc keeps the name it had. */
export function RowRename({ title, onDone }: { title: string; onDone: (title: string | null) => void }): ReactElement {
  const t = useT();
  const field = useRef<HTMLInputElement>(null), done = useRef(false);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  useEffect(() => {
    const f = requestAnimationFrame(() => {
      const el = field.current;
      if (!el) return;
      el.focus();
      el.select();
      el.scrollLeft = 0;
    });
    return () => cancelAnimationFrame(f);
  }, []);
  return (
    <input
      ref={field}
      className="ibx-author ag-rename"
      defaultValue={title}
      maxLength={NAME_MAX}
      aria-label={t('agents.list.renameLabel')}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') (e.preventDefault(), finish(e.currentTarget.value));
        else if (e.key === 'Escape') (e.preventDefault(), finish(null));
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}

/**
 * A chat, whichever backend it's on: its source's face with its state badge, its title (`sub` quietly after it) and its
 * newest message. `needs` lights it like unread. `rename` turns its title into a field, and hears the new name (null to keep it).
 */
export function ChatRow({ id, title, sub, at, pinnedAt, unread, needs = false, source, company, badge, line, dim = false, on, tab, menu, now, onPick, onMenu, onPin, read, rename }: RowBase & { id: string; title: string; sub?: string; at: number; pinnedAt?: number; unread: boolean; needs?: boolean; source: 'capy' | typeof CANVAS | 'model'; company?: string | null; badge?: ReactNode; line?: string; dim?: boolean; rename?: (title: string | null) => void }): ReactElement {
  const t = useT();
  return (
    <div
      role="option"
      aria-selected={on}
      tabIndex={tab ? 0 : -1}
      data-flip={id}
      className={`ibx-row ag-row agb-row ${on ? 'on' : ''} ${menu ? 'ctx' : ''} ${unread || needs ? 'unread' : ''} ${dim ? 'ag-gone' : ''}`}
      {...intentProps(on, read)}
      onClick={onPick}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(e.clientX, e.clientY, e.currentTarget.offsetTop);
      }}
    >
      {rename ? null : <RowMore onMenu={onMenu} />}
      <i className="ibx-dot" aria-label={unread ? t('agents.list.unread') : undefined} />
      <ChatFace source={source} company={company} badge={badge} />
      <div className={line ? 'ibx-rt' : 'ibx-rt agb-one'}>
        <div className="ibx-l1">
          {rename ? <RowRename title={title} onDone={rename} /> : <span className="ibx-author">{title}</span>}
          {sub ? <span className="agb-part">{sub}</span> : null}
          <span className="ibx-time" title={new Date(at).toLocaleString()}>
            <span className="ag-ago">{listAge(at, now)}</span>
          </span>
          {onPin && !dim ? <RowPin pinned={!!pinnedAt} onPin={onPin} /> : null}
        </div>
        {line ? <div className="ibx-ctx">{line}</div> : null}
      </div>
    </div>
  );
}

/** The starter agent's face: a quiet spark on Capy's first avatar colour. */
const starterFace = (size: number) => (
  <span className="ag-av cap-face agb-starter-face" style={{ width: size, height: size, fontSize: size * 0.5 }} aria-hidden="true">✦</span>
);

/** An empty workspace's one row: the starter agent, a template until you set it up. */
export function StarterRow({ on, tab, onPick }: { on: boolean; tab: boolean; onPick: () => void }): ReactElement {
  const t = useT();
  return (
    <div role="option" aria-selected={on} tabIndex={tab ? 0 : -1} data-flip="starter" className={`ibx-row ag-row agb-row ${on ? 'on' : ''}`} onClick={onPick}>
      <i className="ibx-dot" />
      {starterFace(28)}
      <div className="ibx-rt">
        <div className="ibx-l1">
          <span className="ibx-author">{STARTER_AGENT.name}</span>
          <span className="agb-tag">{t('agents.list.starter')}</span>
        </div>
        <div className="ibx-ctx">{t('agents.list.starterLine')}</div>
      </div>
    </div>
  );
}

/**
 * The starter agent's pane: what it is, and Set up (its name and instructions filled in, to keep or change). Before Capy
 * is connected this is where yoji first asks for it, so the pane explains Capy and connects it in place (CapyConnect).
 */
export function StarterPane({ capy, onSetUp }: { capy: boolean; onSetUp: () => void }): ReactElement {
  const t = useT();
  return (
    <article className="ibx-pane ag-pane agb-starter" aria-label={STARTER_AGENT.name}>
      <AgentPaneHead face={starterFace(20)} title={STARTER_AGENT.name} />
      <div className="agb-starter-body">
        <b>{t('agents.list.firstCaptain')}</b>
        <p>{t('agents.list.firstCaptainText')}</p>
        <blockquote>{STARTER_AGENT.instructions}</blockquote>
        {capy ? (
          <div className="agb-acts">
            <button className="btn pri" onClick={onSetUp}>{t('agents.list.setUp', { name: STARTER_AGENT.name })}</button>
          </div>
        ) : (
          <CapyConnect />
        )}
      </div>
    </article>
  );
}

/** The face of an agent a new chat can go to: Capy's or the agent's mark. */
function DraftFace({ agent, size }: { agent: AgentConnection; size: number }): ReactElement {
  return <ChatFace source={agent.kind === 'capy' ? 'capy' : CANVAS} size={size} />;
}

/**
 * The model pill over every model the connected providers offer, in the shared ModelPicker: a new plain chat's, and
 * Settings › Chats' default and background models. `inherit` is the level an unset pick follows, and with no model
 * connected the pill reads Connect a model and opens Settings › Chats.
 */
export function ChatPicker({ caption, variant, model, inherit, onModel, disabled }: { caption: string; variant?: 'composer'; model: AgentModelRef | null; inherit?: AgentModelRef | null; onModel: (ref: AgentModelRef | null) => void; disabled?: boolean }): ReactElement {
  const m = useAgentModels(), built = m.built;
  return (
    <ModelPicker
      caption={caption}
      variant={variant}
      value={built ? choiceOf(built.refs, model) : null}
      inherit={built && inherit !== undefined ? { workspace: choiceOf(built.refs, inherit) } : undefined}
      models={{ list: built?.list ?? null, error: m.error, loading: m.loading || !m.status, retry: m.retry }}
      note={inherit === undefined ? m.note : null}
      onConnect={m.status && m.state !== undefined && !built ? () => openSettings('chats') : undefined}
      disabled={disabled || !m.conn}
      onChange={(next) => onModel(next && built ? refOf(built.refs, next) : null)}
    />
  );
}

/** The model new chats start on (Settings › Chats) and its effort, as a pick; null while it follows the model in use or its key is gone. */
export function defaultPick(state: { pick: AgentModelRef | null; missing: boolean } | null | undefined): AgentModelRef | null {
  return state?.pick && !state.missing ? { provider: state.pick.provider, model: state.pick.model, ...(state.pick.reasoning ? { reasoning: state.pick.reasoning } : {}) } : null;
}

/**
 * A new chat with Capy (Captains' +) before its first message: the box, focused, with Capy's model beside it. Nothing
 * exists anywhere until Send starts the chat, which then lists under Captains.
 */
export function DraftChatPane({ agent, source, onSent }: { agent: AgentConnection; source: IntegrationsSource; onSent: (key: string) => void }): ReactElement {
  const t = useT();
  const [text, setText] = useState('');
  const [model, setModel] = useState<ModelChoice | null>(null);
  const [sending, setSending] = useState(false);
  const workspace = useModelDefaults()?.workspace ?? null;
  const { list } = useCapyModels(agent.kind === 'capy');
  const ids = useRef({ requestId: newRequestId().slice(0, 100) });
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => box.current?.focus(), [agent.id]);
  useAutoGrow(box, text);
  const tags = useChannelTags(box, text, setText);
  const dictation = useDictation(box, text, setText), listening = dictation.voice.state.phase !== 'idle' && dictation.voice.state.phase !== 'error';
  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    try {
      onSent(await sendDraft(source, agent, tags.encode(text), ids.current, agent.kind === 'capy' ? (list ? resolveModel({ chat: model, workspace, list }).choice : (model ?? workspace ?? undefined)) : undefined));
    } catch (e) {
      if (e instanceof DraftRefused && e.retry) ids.current = { requestId: newRequestId().slice(0, 100) };
      toast(e instanceof DraftRefused ? e.message : integrationError(e), false, 'error');
      setSending(false);
    }
  };
  return (
    <article className="ibx-pane ag-pane" aria-label={t('agents.list.newChatWith', { name: agent.label })}>
      <AgentPaneHead face={<DraftFace agent={agent} size={20} />} title={t('agents.list.newChatWith', { name: agent.label })} />
      <div className="ibx-doc ag-doc agb-new-doc" />
      <div className="ibx-reply cap-reply cap-reply-beta">
        <div className="ibx-reply-main">
          <ChannelPicker tags={tags} />
          <ChipField tags={tags}>
          <textarea
            ref={box}
            dir="auto"
            rows={1}
            value={text}
            placeholder={t('chats.ask')}
            aria-label={t('chats.message')}
            disabled={sending}
            onChange={(e) => (setText(e.target.value), tags.watch(e.target.value, e.target.selectionStart))}
            onKeyDown={(e) => {
              if (tags.onKey(e)) return;
              if (dictation.onKey(e)) return;
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
          />
          </ChipField>
          <VoiceStrip voice={dictation.voice} />
        </div>
        <div className="cap-reply-row">
          {agent.kind === 'capy' ? <ModelPicker variant="composer" value={model} onChange={setModel} caption={t('agents.list.thisChat')} inherit={{ workspace }} /> : null}
          <span className="sp" />
          {dictation.voice.state.phase === 'recording' ? null : (
            <>
              <MicButton voice={dictation.voice} onListen={dictation.listen} />
              <button type="button" className="ibx-send" aria-label={t('chats.send')} aria-busy={sending || undefined} disabled={!text.trim() || sending || listening} onClick={() => void send()}>{sendIcon}</button>
            </>
          )}
        </div>
      </div>
      <AgentButton />
    </article>
  );
}

/** What the Captain dialog opens on (Set up on the starter). `chatId` and `from` stay for capyChats:makeAgent's backend, though no chat opens it any more. */
export interface AgentDraft { title: string; name: string; instructions: string; chatId?: string; from?: { title: string; url: string } }

/** The Captain dialog (Set up on the starter): a name, instructions and the Captain's default model, which its crew inherits. */
export function MakeAgentDialog({ draft, source, onClose, onMade }: { draft: AgentDraft; source: IntegrationsSource; onClose: () => void; onMade: (captainId: string, joined: boolean, name: string) => void }): ReactElement {
  const t = useT();
  const [name, setName] = useState(draft.name);
  const [instructions, setInstructions] = useState(draft.instructions);
  const [model, setModel] = useState<ModelChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const workspace = useModelDefaults()?.workspace ?? null;
  const requestId = useRef(newRequestId().slice(0, 100));
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && !document.querySelector('.mpk') && (e.stopPropagation(), onClose());
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [busy, onClose]);
  const create = async () => {
    const brief = agentBrief({ name, instructions, from: null });
    if ('error' in brief) return setError(brief.error);
    if (!source.makeAgent) return;
    setBusy(true);
    setError(null);
    try {
      const made = await source.makeAgent({ requestId: requestId.current, name: name.trim(), instructions: instructions.trim(), ...(model ?? workspace ? { model: (model ?? workspace)! } : {}), ...(draft.chatId ? { chatId: draft.chatId } : {}), ...(draft.from ? { from: draft.from } : {}) });
      onMade(made.captainId, made.joined, name.trim());
    } catch (e) {
      setError(integrationError(e));
      setBusy(false);
    }
  };
  return (
    <div className="agb-scrim" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="agb-dlg" role="dialog" aria-modal="true" aria-label={draft.title}>
        <h2>{draft.title}</h2>
        <p className="agb-sub">{draft.chatId ? t('agents.list.dialogJoin') : draft.from ? t('agents.list.dialogFrom', { title: draft.from.title }) : t('agents.list.dialogSub')}</p>
        <label className="agb-field">
          <span>{t('agents.list.name')}</span>
          <input ref={first} className="st-in" value={name} maxLength={NAME_MAX} placeholder={t('agents.list.namePlaceholder')} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="agb-field">
          <span>{t('agents.list.instructions')}</span>
          <textarea className="st-in" rows={5} value={instructions} maxLength={INSTRUCTIONS_MAX} placeholder={t('agents.list.instructionsPlaceholder')} onChange={(e) => setInstructions(e.target.value)} />
        </label>
        <div className="agb-field">
          <span>{t('agents.list.defaultModel')}</span>
          <ModelPicker value={model} onChange={setModel} caption={t('agents.list.captainDefault')} inherit={{ workspace }} />
        </div>
        {error ? <div className="agb-err" role="alert">{error}</div> : null}
        <div className="agb-acts end">
          <button className="btn" disabled={busy} onClick={onClose}>{t('agents.list.cancel')}</button>
          <button className="btn pri" disabled={busy || !name.trim() || !instructions.trim()} onClick={() => void create()}>{t(busy ? 'agents.list.creating' : 'agents.list.createCaptain')}</button>
        </div>
      </div>
    </div>
  );
}


export { capyChatKey } from '../../shared/agentsPanel';
