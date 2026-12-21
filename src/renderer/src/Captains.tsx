// Capy Captains in Agents: a row per Captain in the list, and the Captain's pane with what it needs from
// you, its recent conversation and a reply box. Kept apart from the agent chats, which have their own
// states and actions; the Capy API is read by the server (convex/capy.ts).
import { Fragment, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactElement, type ReactNode, type RefObject, type SetStateAction } from 'react';
import { answeredLine, CAPTAIN_STATUS, captainNeed, captainUrl, captainWord, faceInitial, FACE_COLORS, foldAgentRuns, quietChat, hideComments, landingSend, restingLine, restWords, runLabel, runSenders, senderFace, waiting, type AgentFace, type CapyForm, type Captain, type CaptainMessage, type PendingCaptainSend, type Rest } from '../../shared/captains';
import { shipRef } from '../../shared/ship';
import { askDecision, askGroups, type AskRow } from '../../shared/ask';
import { valueDecision } from '../../shared/valueRequest';
import { cardSendKey, decidedAt, settleCards, shipDecidedAt } from '../../shared/cards';
import { DUR, EASE, easeCss } from '../../shared/motion';
import { captainWaiting } from '../../shared/waiting';
import { clockTime, timeBreaks } from '../../shared/chatTime';
import { cardAnswerKey, deliverToCaptain, sendToCaptain, takeBackCaptainSend, useCaptainSends, useFlightFrom, useMarkCaptainRead, type CaptainSendOutcome } from '../../shared/integrations';
import { crewLine } from '../../shared/agentsPanel';
import { followArrived, followRejoin, followScrolled, nearBottom, startFollow } from '../../shared/chatScroll';
import { AgentPaneHead, ThinkingIcon } from './agentsUi';
import { I } from './icons';
import { chatTaskDraft, getIntegrationsSource, integrationError, openExternal, prefetchCaptain, listAge, useCaptain, useCapyModels, useModelDefaults, type IntegrationsSource } from './integrationsData';
import { openQuick } from './actions';
import { AudioPlayer, fileIcon, Lightbox, Menu, taskIcon, type Shown } from './Inbox';
import { captainFiles, fileGlyph, UPLOAD_LIMITS, UPLOAD_MAX, uploadsBlock } from '../../shared/uploads';
import { openFile, pdfThumb, SentFileChip } from './attachFiles';
import { bridge } from './platform';
import { Downloadable } from './download';
import { originalLink } from '../../shared/downloads';
import { keepPreview, UploadChips, useUploads, type Uploads } from './uploads';
import { useFileDropTarget } from './paneDrop';
import { captainDraftKey, useDraft, useDraftFocus } from '../../shared/drafts';
import { drafts, draftSync, useKeepCaret } from './drafts';
import { cardDraftKey, focusedCard, useHeldCards, writingIn } from './cardDrafts';
import { SendLine } from './SendLine';
import { JumpToLatest } from './JumpToLatest';
import { ModelPicker, useMoveLocalChatModel } from './ModelPicker';
import { paneLevels, paneSend, paneTarget } from '../../shared/paneModel';
import type { ModelChoice } from '../../shared/capyModels';
import { fileKind, fileLabel, fileLink, isMedia, lightboxPages, rememberPreviews, showsThumb, withPreviews, type SentFile } from '../../shared/captainMedia';
import { chatDriveFiles, inlineVideos, linkedChips, messageScope, openDriveUrl, type DriveFile } from '../../shared/driveFiles';
import { Folded } from './Folded';
import { ChannelPicker, ChipField, useChannelTags, withChannelChips, type ChannelTags } from './ChannelTags';
import { Markdown, type MarkdownDrive } from './Markdown';
import { useAutoGrow, useStickToBottom } from './autoGrow';
import { placeFor, useChatPlace } from './chatPlace';
import { useChatWindow } from './chatWindow';
import { setUI, toast, useUI } from './store';
import { MicButton, useDictation, VoiceStrip } from './voice';
import { AgentButton } from './AgentButton';
import { t as tr } from '../../shared/i18n';
import { useT } from '../../shared/i18n/react';
import { AskCard as BareAskCard, AskGroup as BareAskGroup, CardHost, externalIcon, FormCard as BareFormCard, sendIcon, ShipCard as BareShipCard, ValueCard as BareValueCard, type CardHostValue, type ValueBridge } from './cards';

export { sendIcon };

/** The cards with yoji's own host: its links, its error wording, its drafts and its Markdown. */
/** Where value cards hand their value: the Mac app's main process, when this window is the Mac app's. */
const { valueTargets, configureValueStore, signInValueStore, saveValue } = bridge;
const values: ValueBridge | undefined = valueTargets && configureValueStore && signInValueStore && saveValue ? { targets: valueTargets, configure: configureValueStore, signIn: signInValueStore, save: saveValue } : undefined;
const yojiCards: Partial<CardHostValue> = { openExternal, errorText: integrationError, drafts, Markdown, ...(values ? { values } : {}) };
function hosted<P extends object>(Card: (props: P) => ReactElement): (props: P) => ReactElement {
  return (props) => <CardHost value={yojiCards}><Card {...props} /></CardHost>;
}
export const ShipCard = hosted(BareShipCard), AskCard = hosted(BareAskCard), AskGroup = hosted(BareAskGroup), FormCard = hosted(BareFormCard), ValueCard = hosted(BareValueCard);

export const archiveIcon = (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
    <rect x="1.8" y="2.5" width="10.4" height="3" rx=".8" />
    <path d="M2.8 5.5v5.2a.8.8 0 0 0 .8.8h6.8a.8.8 0 0 0 .8-.8V5.5M5.6 8h2.8" />
  </svg>
);

/** Opens a message's photos and videos in the lightbox at the one clicked; another kind of file opens in its Mac app. */
/**
 * Scrolls a chat to a message an In flight row opened and flashes it once, quietly: the neutral --flash tint (around a
 * bubble, else the message) that fades over DUR.highlight, with the same tint spread a little past its edges.
 */
export function flashMessage(el: HTMLElement): void {
  el.scrollIntoView({ block: 'center' });
  (el.querySelector<HTMLElement>('.ag-bubble') ?? el).animate([{ background: 'var(--flash)', boxShadow: '0 0 0 6px var(--flash)' }, { background: 'transparent', boxShadow: '0 0 0 6px transparent' }], { duration: DUR.highlight, easing: easeCss(EASE.enter) });
}

async function openSent(source: IntegrationsSource, captainId: string, files: SentFile[], i: number, show: (s: Shown) => void, captains: readonly Pick<Captain, 'id' | 'name'>[] = []): Promise<void> {
  const f = files[i]!;
  if (!f.fileId && f.path) return openExternal(await openDriveUrl(f, captains, source));
  try {
    if (!isMedia(f)) {
      const failed = f.fileId ? await openFile(f.name, await fileLink(source, captainId, f.fileId)) : tr('agents.captain.noFileYet');
      return void (failed && toast(tr('agents.captain.couldntOpen', { name: f.name, error: failed }), false, 'error'));
    }
    const { pages, start } = await lightboxPages(source, captainId, files, i);
    if (pages.length) show({ images: pages, start });
  } catch (e) {
    toast(integrationError(e), false, 'error');
  }
}

/** A photo or video you sent that yoji has no local copy of: its thumbnail (a video's first frame) from Capy's link. */
function RemotePic({ source, captainId, f }: { source: IntegrationsSource; captainId: string; f: SentFile }): ReactElement {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (f.fileId) fileLink(source, captainId, f.fileId).then((u) => live && setUrl(u), () => undefined);
    return () => void (live = false);
  }, [captainId, f.fileId]);
  if (!url) return <span className="ag-file-wait" />;
  return fileKind(f) === 'video' ? <video src={url} muted preload="metadata" /> : <img src={url} alt={fileLabel(f)} />;
}

/** A PDF on a Captain message that this Mac has no copy of: its first page, drawn from the file behind Capy's link when the link allows it. */
function useRemotePage(source: IntegrationsSource, captainId: string, f: SentFile): string | undefined {
  const [page, setPage] = useState<string | undefined>(f.preview);
  useEffect(() => {
    let live = true;
    if (!f.preview && f.fileId && fileGlyph(f) === 'pdf') fileLink(source, captainId, f.fileId).then((u) => bridge.readPdf(u)).then((pdf) => (pdf ? pdfThumb(new Blob([pdf], { type: 'application/pdf' })) : null)).then((p) => live && p && setPage(p), () => undefined);
    return () => void (live = false);
  }, [captainId, f.fileId, f.preview]);
  return page;
}
function CaptainFile({ source, captainId, f, onOpen }: { source: IntegrationsSource; captainId: string; f: SentFile; onOpen: () => void }): ReactElement {
  return <SentFileChip name={f.name} type={f.mediaType} page={useRemotePage(source, captainId, f)} disabled={!f.fileId && !f.path} onOpen={onOpen} original={originalLink(f, (id) => fileLink(source, captainId, id))} />;
}

/**
 * An audio file on a Captain message, playing in place from Capy's link (or this device's copy while it has one). Capy's
 * links last 10 minutes, so the player asks for the current one whenever it loads.
 */
function CaptainAudio({ source, captainId, f }: { source: IntegrationsSource; captainId: string; f: SentFile }): ReactElement {
  const [url, setUrl] = useState<string | undefined>(f.preview);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (f.preview || !f.fileId) return;
    let live = true;
    setFailed(false);
    fileLink(source, captainId, f.fileId).then((u) => live && setUrl(u), () => live && setFailed(true));
    return () => void (live = false);
  }, [captainId, f.fileId, f.preview, attempt]);
  const link = f.preview || !f.fileId ? undefined : () => fileLink(source, captainId, f.fileId!);
  return (
    <Downloadable name={f.name} original={originalLink(f, (id) => fileLink(source, captainId, id))} className="dl-audio">
      <AudioPlayer name={f.name} url={url} link={link} preview={failed ? 'unavailable' : undefined} onRetry={() => setAttempt(attempt + 1)} />
    </Downloadable>
  );
}

/**
 * The files on a Captain message, yours or the Captain's: photos, GIFs and videos as thumbnails (the local file while
 * yoji has it, else Capy's copy) that open in the lightbox, each with its title (else its file name) on one line under
 * it, cut to the thumbnail's width; audio as a player, and anything else as a chip that opens it.
 */
export function ChatFiles({ files, source, captainId, onShow, start, captains }: { files?: SentFile[]; source: IntegrationsSource; captainId: string; onShow: (s: Shown) => void; start?: boolean; captains?: readonly Pick<Captain, 'id' | 'name'>[] }): ReactElement | null {
  const t = useT();
  if (!files?.length) return null;
  return (
    <div className={`ag-files ${start ? 'start' : ''}`}>
      {files.map((f, i) => {
        const open = () => void openSent(source, captainId, files, i, onShow, captains);
        const kind = fileKind(f), video = kind === 'video', label = fileLabel(f);
        if (kind === 'audio') return <CaptainAudio key={i} source={source} captainId={captainId} f={f} />;
        if (kind === 'file') return <CaptainFile key={i} source={source} captainId={captainId} f={f} onOpen={open} />;
        return (
          <Downloadable key={i} name={f.name} original={originalLink(f, (id) => fileLink(source, captainId, id))} onOpen={open}>
            {showsThumb(f) ? (
              <span className="ag-pic">
                <button type="button" className="ag-file ag-file-pic" title={label === f.name ? f.name : `${label}\n${f.name}`} aria-label={t(video ? 'agents.captain.play' : 'agents.captain.view', { name: label })} onClick={open}>
                  {f.preview ? (video ? <video src={f.preview} muted preload="metadata" /> : <img src={f.preview} alt={label} />) : <RemotePic source={source} captainId={captainId} f={f} />}
                  {video ? <span className="ag-file-play" aria-hidden="true">▶</span> : null}
                </button>
                <span className="ag-pic-name" dir="auto" aria-hidden="true">{label}</span>
              </span>
            ) : (
              <button type="button" className="ag-file" title={f.name} disabled={!f.fileId} onClick={open}>{fileIcon}<span>{f.name}</span></button>
            )}
          </Downloadable>
        );
      })}
    </div>
  );
}

/** The Captain's face: its colour with its initial, and the accent badge when it wants you. */
export function CaptainFace({ c, size = 28, plain = false }: { c: Captain; size?: number; plain?: boolean }): ReactElement {
  const need = captainNeed(c);
  return (
    <span className="ag-av cap-face" style={{ width: size, height: size, background: c.color, fontSize: size * 0.56 }} aria-hidden="true">
      {'image' in c.avatar ? <img src={c.avatar.image} alt="" draggable={false} /> : c.avatar.emoji}
      {plain ? null : need ? <i className="ag-badge need">{need > 99 ? '99+' : need}</i> : c.status === 'working' ? <i className="ag-badge grid"><ThinkingIcon size={10} live /></i> : null}
    </span>
  );
}


/** A list row's pin, drawn over its time only on hover or keyboard focus (pinned or not): pins or unpins without picking the row. */
export function RowPin({ pinned, onPin }: { pinned: boolean; onPin: () => void }): ReactElement {
  const t = useT();
  return (
    <button
      type="button"
      className={`ag-pin ${pinned ? 'on' : ''}`}
      title={`${t(pinned ? 'agents.captain.unpin' : 'agents.captain.pin')}  P`}
      aria-label={t(pinned ? 'agents.captain.unpin' : 'agents.captain.pin')}
      aria-pressed={pinned}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onPin();
      }}
    >
      {I.pin}
    </button>
  );
}

/**
 * A row's ··· button, shown on hover at the end of its first line like its pin: it opens the row's right-click menu (the
 * one a two-finger click opens too) under itself, so the menu is there without a right button. It sits ahead of the
 * row's text, so the row's own line stays quiet.
 */
export function RowMore({ onMenu }: { onMenu: (x: number, y: number, top: number) => void }): ReactElement {
  const t = useT();
  return (
    <button
      type="button"
      className="ag-more"
      title={t('agents.list.more')}
      aria-label={t('agents.list.more')}
      aria-haspopup="menu"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        const b = e.currentTarget.getBoundingClientRect(), row = e.currentTarget.closest<HTMLElement>('[data-flip]');
        onMenu(b.left, b.bottom + 4, row?.offsetTop ?? 0);
      }}
    >
      {I.dots}
    </button>
  );
}

/** An archived Captain in the Agents list, with its status word in grey under its name, as the panel's agent rows show it. Right-click opens its menu without picking or outlining it, so the pane stays where it is. */
export function CaptainRow({ c, on, tab = on, menu = false, now, onPick, onMenu, onPin }: { c: Captain; on: boolean; tab?: boolean; menu?: boolean; now: number; onPick: () => void; onMenu: (x: number, y: number, top: number) => void; onPin?: () => void }): ReactElement {
  const t = useT();
  return (
    <div
      role="option"
      aria-selected={on}
      tabIndex={tab ? 0 : -1}
      data-flip={`capy:${c.id}`}
      className={`ibx-row ag-row ${on ? 'on' : ''} ${menu ? 'ctx' : ''} ${waiting(c) ? 'unread' : ''} ${c.cleared ? 'ag-gone' : ''}`}
      onMouseDown={() => on || prefetchCaptain(getIntegrationsSource(), c.id)}
      onClick={onPick}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(e.clientX, e.clientY, e.currentTarget.offsetTop);
      }}
    >
      <RowMore onMenu={onMenu} />
      <i className="ibx-dot" aria-label={waiting(c) ? t('agents.captain.needsYou') : undefined} />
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

/** A chat message's hover bar, above its first line: the message's time, and Create task, which opens New task drafted from the message and linked to the chat. */
export function MessageActions({ source, text, author, chat, at }: { source: IntegrationsSource; text: string; author: string; chat: { title: string; url: string }; at?: number }): ReactElement {
  const t = useT();
  return (
    <div className="ibx-tm-acts msg-acts" role="toolbar" aria-label={t('agents.captain.messageActions')}>
      {at ? <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString()}>{clockTime(at)}</time> : null}
      <button type="button" className="btn icon ghost" aria-label={t('agents.captain.createTaskFromMessage')} title={t('agents.captain.createTask')} onClick={() => openQuick('todo', { title: '', notes: '', link: chat.url, pending: chatTaskDraft(source, { text, author }, chat) })}>
        {taskIcon}
      </button>
    </div>
  );
}

/** Where a chat picks up after a quiet spell: a centred muted time, with the day when it changed. */
export function TimeBreak({ label }: { label: string }): ReactElement {
  return <div className="ag-break" role="separator">{label}</div>;
}

/** A small round face beside an agent's name: its picture or emoji, else its initial on its colour (also what shows if the picture fails). */
function MiniFace({ f }: { f: AgentFace }): ReactElement {
  return (
    <span className="cap-mini" style={{ background: f.color }} aria-hidden="true">
      {f.avatar && 'emoji' in f.avatar ? f.avatar.emoji : faceInitial(f.name)}
      {f.avatar && 'image' in f.avatar ? <img src={f.avatar.image} alt="" draggable={false} onError={(e) => e.currentTarget.remove()} /> : null}
    </span>
  );
}

const chevron = (
  <svg className="cap-chev" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.5 2 6.5 5l-3 3" />
  </svg>
);

/** A message another agent sent the Captain: one muted line, sender → Captain with their faces, the whole message on click. */
type NoteMedia = { source: IntegrationsSource; captainId: string; onShow: (s: Shown) => void; captains?: readonly Pick<Captain, 'id' | 'name'>[]; drive?: DriveFile[] };

/** What a message's Drive files resolve against (driveFiles.ts) and how one opens: in yoji when the chat has its copy, else in Capy Drive. */
const drives = new WeakMap<CaptainMessage, { media: NoteMedia; drive: MarkdownDrive }>();
const driveOf = (m: CaptainMessage, media: NoteMedia): MarkdownDrive => {
  const had = drives.get(m);
  if (had?.media === media) return had.drive;
  const drive = {
    scope: messageScope(m, media.drive ?? []),
    open: (f: DriveFile) => void openSent(media.source, media.captainId, [{ ...f, mediaType: f.mediaType ?? '' }], 0, media.onShow, media.captains),
    play: (f: DriveFile) => fileLink(media.source, media.captainId, f.fileId!),
  };
  drives.set(m, { media, drive });
  return drive;
};
/** A message's files with the Drive files its text links but didn't deliver, less the videos its text already plays. */
const filesOf = (m: CaptainMessage, media: NoteMedia): SentFile[] => {
  const playing = inlineVideos(m, media.drive ?? []);
  return [...(m.files ?? []), ...linkedChips(m, media.drive ?? [])].filter((f) => !f.fileId || !playing.some((v) => v.fileId === f.fileId));
};

function AgentNote({ m, to, media, onToggle, seek }: { m: CaptainMessage; to: AgentFace; media: NoteMedia; onToggle?: () => void; seek?: string | null }): ReactElement {
  const t = useT();
  const [open, setOpen] = useState(seek === m.id);
  useEffect(() => {
    if (seek === m.id) setOpen(true);
  }, [seek, m.id]);
  const from = senderFace(m), text = hideComments(m.text);
  return (
    <div className="cap-agent" data-msg={m.id}>
      <button type="button" className="cap-agent-h" aria-expanded={open} aria-label={t('agents.captain.noteTo', { from: from.name, to: to.name })} onClick={() => (setOpen(!open), onToggle?.())}>
        <span className="cap-who"><MiniFace f={from} /><b>{from.name}</b><i>→</i><MiniFace f={to} /><b>{to.name}</b></span>
        {open ? null : <span className="cap-agent-t">{text.split('\n').find((l) => l.trim()) ?? m.files?.map((f) => f.name).join(', ')}</span>}
      </button>
      {open && text ? <Markdown className="ag-text" text={text} refs drive={driveOf(m, media)} /> : null}
      {open ? <ChatFiles files={filesOf(m, media)} {...media} start /> : null}
    </div>
  );
}

/**
 * A chat with nothing for you in it (quietChat): the Captain's newest summary line, from its last report to an agent
 * or end of turn, and a line saying its agent messages are with its crew, so the chat never looks empty.
 */
function QuietNote({ face, latest, crew }: { face: AgentFace; latest: { text: string; at: number } | null; crew: boolean }): ReactElement | null {
  const t = useT();
  if (!latest && !crew) return null;
  return (
    <div className="cap-quiet" role="status">
      {latest ? (
        <div className="cap-quiet-said">
          <span className="cap-who"><MiniFace f={face} /><b>{t('agents.quiet.latest', { name: face.name })}</b></span>
          <p dir="auto">{latest.text}</p>
        </div>
      ) : null}
      {crew ? <div className="cap-quiet-line">{t('agents.quiet.none')}</div> : null}
    </div>
  );
}

/** Agent messages in a row, folded to one quiet line ("3 agent messages · Bramble, …") that opens to their rows. */
function AgentRun({ notes, open, onToggle, onResize, to, media, seek }: { notes: CaptainMessage[]; open: boolean; onToggle: () => void; onResize: () => void; to: AgentFace; media: NoteMedia; seek?: string | null }): ReactElement {
  return (
    <div className={`cap-run ${open ? 'open' : ''}`}>
      <button type="button" className="cap-agent-h cap-run-h" aria-expanded={open} onClick={onToggle}>
        <span className="cap-stack">{runSenders(notes).slice(0, 3).map((f) => <MiniFace key={f.name} f={f} />)}</span>
        <span className="cap-agent-t">{runLabel(notes)}</span>
        {chevron}
      </button>
      {open ? <div className="cap-run-list">{notes.map((n) => <AgentNote key={n.id} m={n} to={to} media={media} onToggle={onResize} seek={seek} />)}</div> : null}
    </div>
  );
}

/** Your answer to a question the Captain asked: each question, and what you picked. */
function Answer({ qa }: { qa: NonNullable<CaptainMessage['qa']> }): ReactElement {
  const t = useT();
  return (
    <div className="cap-qa" aria-label={t('agents.captain.yourAnswer')}>
      {qa.map((p, i) => (
        <div key={i}>
          <div className="cap-q">{p.q}</div>
          <div className="cap-a">{p.a}</div>
        </div>
      ))}
    </div>
  );
}

/** A resting Captain's quiet line under the chat: the dimmed loader and what it waits on; the thread count opens the list, each thread opening in Capy. */
export function RestLine({ rest, lines }: { rest: Rest; lines?: ReadonlyMap<string, string> }): ReactElement {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const w = restWords(rest);
  return (
    <div className="ag-wait ag-rest" role="status">
      <ThinkingIcon size={14} />
      <span>
        {w.lead}
        {w.count ? (
          <button type="button" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const row = Math.min(30, Math.max(24, window.innerHeight * 0.034));
            setMenu({ x: r.left - 10, y: r.top - 6 - (row * rest.threads.length + 10) });
          }}>{w.count}</button>
        ) : null}
        {w.tail}
      </span>
      {menu ? <Menu className="ag-rest-menu" x={menu.x} y={menu.y} sections={[rest.threads.map((t) => ({ label: lines?.get(t.id) ? `${t.title} · ${lines.get(t.id)}` : t.title, icon: externalIcon, keys: [], run: () => openExternal(captainUrl(t.id)) }))]} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}

/** How near the top of a Captain's chat (px) scrolling loads earlier messages. */
const EARLIER_AT = 240;

/** A Captain's chat. Open in Capy, Pin and Archive live in its row's right-click menu (and their keys), not the header. */
/**
 * One Captain's chat. The composer has a model picker: for an agent it sets the agent's default (its crew follows it in
 * Capy); for a plain Capy chat (`thread`) it sets that chat's own pick.
 */
/**
 * The composer's model for one pane: what its picker shows and sets, and the model each send carries. A send carries
 * one once Capy's catalog is here; until then the request goes without one.
 */
function usePaneModel(id: string, thread: boolean, source: IntegrationsSource) {
  const t = useT();
  const defaults = useModelDefaults(), { list } = useCapyModels();
  useMoveLocalChatModel(id, thread, defaults, source.setModelDefault);
  const { value, inherit } = paneLevels(defaults, id, thread);
  return {
    caption: t(thread ? 'agents.captain.modelThisChat' : 'agents.captain.modelAgentDefault'),
    value,
    inherit,
    change: (model: ModelChoice | null) => void source.setModelDefault?.(paneTarget(id, thread), model).catch((e: unknown) => toast(integrationError(e), false, 'error')),
    send: (): { model?: ModelChoice } => (list ? { model: paneSend(list, defaults, id, thread) } : {}),
  };
}

/**
 * The reply box under a Captain's chat. It reads the draft itself, so typing redraws only the box and not the chat
 * above it; send reads the draft when it runs.
 */
function CaptainComposer({ id, draftKey, box, ups, block, models, send, tagsRef }: { id: string; draftKey: string; box: RefObject<HTMLTextAreaElement | null>; ups: Uploads; block: string | null; models: ReturnType<typeof usePaneModel>; send: () => Promise<void>; tagsRef: RefObject<ChannelTags | null> }): ReactElement {
  const t = useT();
  const text = useDraft(drafts, draftKey).text;
  const setText = (v: SetStateAction<string>) => drafts.set(draftKey, 'text', v);
  const draftFocus = useDraftFocus(draftSync, draftKey);
  const picker = useRef<HTMLInputElement>(null);
  useKeepCaret(box, draftKey, text);
  useAutoGrow(box, text);
  const tags = useChannelTags(box, text, setText);
  useImperativeHandle(tagsRef, () => tags);
  const dictation = useDictation(box, text, setText), listening = dictation.voice.state.phase !== 'idle' && dictation.voice.state.phase !== 'error';
  useEffect(() => dictation.voice.discard(), [id]);
  const reply = useRef<HTMLDivElement>(null);
  const drop = useFileDropTarget(reply, (files) => (ups.add(files), box.current?.focus()));
  return (
    <div ref={reply} className={`ibx-reply cap-reply cap-reply-beta${drop ? ' file-drop' : ''}`}>
      <div className="ibx-reply-main">
        <UploadChips up={ups} />
        <ChannelPicker tags={tags} />
        <ChipField tags={tags}>
        <textarea
          ref={box}
          dir="auto"
          rows={1}
          value={text}
          placeholder={t('chats.ask')}
          {...draftFocus}
          onChange={(e) => (setText(e.target.value), tags.watch(e.target.value, e.target.selectionStart))}
          onPaste={(e) => {
            if (!e.clipboardData.files.length) return;
            e.preventDefault();
            ups.add(e.clipboardData.files);
          }}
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
      <input ref={picker} type="file" multiple hidden onChange={(e) => (e.target.files && ups.add(e.target.files), (e.target.value = ''))} />
      <div className="cap-reply-row">
        <button type="button" className="ibx-clip" aria-label={t('agents.captain.attach')} title={t('agents.captain.attachHint', { limits: UPLOAD_LIMITS.capy })} disabled={ups.list.length >= UPLOAD_MAX} onClick={() => picker.current?.click()}>{I.plus}</button>
        <ModelPicker variant="composer" caption={models.caption} value={models.value} inherit={models.inherit} onChange={models.change} />
        <span className="sp" />
        {dictation.voice.state.phase === 'recording' ? null : (
          <>
            <MicButton voice={dictation.voice} onListen={dictation.listen} />
            <button type="button" className="ibx-send" aria-label={t('chats.send')} title={block ?? undefined} disabled={(!text.trim() && !ups.list.length) || !!block || listening} onClick={() => void send()}>{sendIcon}</button>
          </>
        )}
      </div>
    </div>
  );
}

export function CaptainPane({ id, fallback, source, onChanged, via, thread = false, extra }: { id: string; fallback?: Captain; source: IntegrationsSource; onChanged: () => void; via?: string; thread?: boolean; extra?: ReactNode }): ReactElement {
  const t = useT();
  const pending = useCaptainSends(id);
  const [shownMedia, setShownMedia] = useState<Shown | null>(null);
  const { view, error, earlier, more, loadingEarlier, loadEarlier, refresh } = useCaptain(id, true, landingSend(pending));
  const draftKey = captainDraftKey(id);
  const setText = (v: SetStateAction<string>) => drafts.set(draftKey, 'text', v);
  const attempt = useRef<{ text: string; key: string } | null>(null);
  const doc = useRef<HTMLDivElement>(null), box = useRef<HTMLTextAreaElement>(null);
  const ups = useUploads('capy', source, draftKey);
  useStickToBottom(doc);
  const tagsRef = useRef<ChannelTags | null>(null);
  const c = view?.captain && fallback ? { ...view.captain, answered: fallback.answered, answeredVia: fallback.answeredVia, seen: fallback.seen } : view?.captain ?? fallback;
  const answered = !!c?.needsYou && !!c.answered;
  const [crewMenu, setCrewMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const here = { title: c?.name ?? 'Captain', url: captainUrl(id) };
  const { agentSeek } = useUI();
  /** Each crew thread's status from In flight's rows, beside its title in the waiting-on list. */
  const crewFlight = useFlightFrom(source, false, 'agents').threads;
  const crewLines = crewFlight ? new Map(crewFlight.filter((t) => t.captainId === id).map((t) => [t.id, crewLine(t)])) : undefined;
  const models = usePaneModel(id, thread, source);
  /** The message an In flight row asked for, while this Captain's chat looks for it. */
  const seek = agentSeek?.chat === `capy:${id}` ? agentSeek.message : null;
  useMarkCaptainRead(source, id, !!(fallback?.unread || view?.captain.unread || (fallback && waiting(fallback)) || (view && waiting(view.captain))), view?.messages.at(-1)?.id, onChanged);
  const working = c?.status === 'working';
  const rest = c ? restingLine(c, view?.waitingOn ?? []) : null;
  const waitLine = captainWaiting(working ? 'working' : c?.status, pending.filter((p) => p.sent).length) ? 'wait' : rest ? 'rest' : null;
  const follow = useRef(startFollow());
  /** Set by a card's answer: the chat stays where it is until that reply has landed (or failed), instead of following it to the end. */
  const keep = useRef(false);
  const [held, setHeld] = useState<number | null>(null);
  /** Where you left this chat (chatPlace): opening it puts it back there, at its end or on the message you were reading. */
  const place = useChatPlace(doc);
  const toEnd = () => win.toEnd();
  /** Loads earlier messages once the window has reached the first one loaded; they land above, out of the window until it moves up (chatWindow). */
  const back = useRef({ more, load: () => {} });
  back.current.more = more && !loadingEarlier;
  back.current.load = () => {
    if (back.current.more) loadEarlier();
  };
  const reread = () => {
    const el = doc.current;
    if (el) follow.current = followScrolled(follow.current, !win.below() && nearBottom(el.scrollHeight, el.scrollTop, el.clientHeight));
    setHeld(follow.current.pinned ? null : follow.current.unseen);
    place.save(follow.current.pinned);
    if (el && el.scrollTop < EARLIER_AT && !win.above()) back.current.load();
  };
  const keepPlace = () => requestAnimationFrame(reread);
  useEffect(() => {
    const el = doc.current;
    el?.addEventListener('scroll', reread, { passive: true });
    return () => el?.removeEventListener('scroll', reread);
  }, []);
  useLayoutEffect(() => {
    const ids = view?.messages.map((m) => m.id) ?? [];
    if (!place.chat()) {
      if (!view) return;
      const pinned = place.open(`capy:${id}`);
      follow.current = { ...startFollow(ids), pinned };
      setHeld(pinned ? null : 0);
      return;
    }
    /** Writing in a card: what arrives queues below it and the pill counts it, instead of the chat moving under you. */
    const writing = !!focusedCard() && !!doc.current?.contains(document.activeElement);
    let r = followArrived(follow.current, ids);
    if (writing && r.toEnd && r.follow.known.size !== follow.current.known.size) r = followArrived({ ...follow.current, pinned: false }, ids);
    if (r.follow.known !== follow.current.known) place.release();
    follow.current = r.follow;
    if (r.toEnd && !keep.current && !writing) toEnd();
    if (pending.every((p) => p.failed)) keep.current = false;
    setHeld(r.follow.pinned ? null : r.follow.unseen);
  }, [view?.messages, pending.length, waitLine]);
  const jump = () => {
    follow.current = followRejoin(follow.current);
    keep.current = false;
    place.release();
    setHeld(null);
    toEnd();
  };
  const block = uploadsBlock(ups.list);
  /**
   * Answers the Captain's own form: a message like one from the box, so it shows as yours until it lands. A card's answer
   * (keep) leaves the chat where it is, even at the end, so the card settles in place and the rows below only follow
   * its height; the reply shows up under them without a scroll.
   */
  const answerCaptain = async (body: string, hold = false, card?: string) => {
    const key = card ? cardAnswerKey(id, card) : crypto.randomUUID();
    if (!key) return;
    keep.current = hold;
    place.release();
    if (!hold) follow.current = followRejoin(follow.current);
    const p: PendingCaptainSend = { text: body, key, at: Date.now(), sent: false, before: view?.messages.filter((m) => m.mine).map((m) => m.id) ?? [] };
    void sendToCaptain(source, id, p, { files: [], ups: [], ...models.send() }, outcome(p.key));
  };
  /** Answers a card under one key per card (cardSendKey), so two presses never post two answers. */
  const answerCard = (messageId: string, card: string) => (body: string) => answerCaptain(body, true, cardSendKey(id, messageId, card));
  /** Answers a crew thread's form with a message to that thread; Capy clears its waiting-on-you once it lands, and both lists reread. */
  const answerCrew = (threadId: string) => async (body: string) => {
    await source.sendCaptain(threadId, body, crypto.randomUUID());
    onChanged();
    void refresh();
  };
  /** A crew card's right-click menu: Mark answered counts it out in yoji (Capy still holds it) without moving focus. */
  const crewContext = (threadId: string) => (e: ReactMouseEvent) => {
    e.preventDefault();
    setCrewMenu({ x: e.clientX, y: e.clientY, id: threadId });
  };
  const markCrew = (threadId: string) => source.markAnswered(threadId, true, id).then(() => (onChanged(), void refresh()), (e: unknown) => toast(integrationError(e), false, 'error'));
  const send = async () => {
    const tags = tagsRef.current, typed = drafts.get(draftKey).text.trim();
    const body = tags ? tags.encode(typed) : typed, sentUps = ups.list;
    if (!body && !sentUps.length) return;
    if (block) return toast(block, false, 'error');
    follow.current = followRejoin(follow.current);
    keep.current = false;
    place.release();
    const files = captainFiles(sentUps);
    const attemptKey = [body, ...files.map((f) => f.fileId)].join('\n');
    if (attempt.current?.text !== attemptKey || pending.some((x) => x.key === attempt.current?.key)) attempt.current = { text: attemptKey, key: crypto.randomUUID() };
    const p: PendingCaptainSend = { text: body, key: attempt.current.key, at: Date.now(), sent: false, before: view?.messages.filter((m) => m.mine).map((m) => m.id) ?? [], ...(sentUps.length ? { files: sentUps.map((u) => ({ name: u.name, type: u.type, preview: ups.previews[u.id] })) } : {}) };
    if (sentUps.length) {
      rememberPreviews(p.key, sentUps.map((u) => ups.previews[u.id]));
      sentUps.forEach((u) => keepPreview(ups.previews[u.id]));
    }
    setText('');
    tagsRef.current?.clear();
    ups.set([]);
    void sendToCaptain(source, id, p, { files, ups: sentUps, ...models.send() }, outcome(p.key));
  };
  /** The send itself lives in the shared outbox, so it finishes (and a failure keeps Retry) after you switch to another chat. */
  const outcome = (key: string): CaptainSendOutcome => ({
    sent: () => {
      if (attempt.current?.key === key) attempt.current = null;
      onChanged();
    },
  });
  /** Resends a card's failed reply from the outbox. */
  const retryCard = (key: string) => void deliverToCaptain(source, id, key, outcome(key));
  /** Takes a failed message back into the box to change it. */
  const editFailed = (p: PendingCaptainSend) => {
    const back = takeBackCaptainSend(id, p.key);
    if (!back) return;
    const restored = tagsRef.current ? tagsRef.current.restore(back.text) : back.text;
    setText((cur) => cur || restored);
    ups.set((cur) => [...back.ups, ...cur]);
    box.current?.focus();
  };
  /** Settled once per change to the loaded messages, not on every redraw; the per-message work below runs on the drawn window only. */
  const messages = view?.messages, by = view?.captain.name;
  const all = useMemo(() => (messages ? settleCards([...earlier, ...messages], by) : []), [earlier, messages, by]);
  const keys = useMemo(() => all.map((m) => m.id), [all]);
  const opened = placeFor(`capy:${id}`);
  const win = useChatWindow(doc, keys, seek ?? (place.chat() || opened.end ? null : opened.key));
  /**
   * The reply fields drawn as cards: Capy's ask (the Waiting on you box, under the Captain message that raised it), its
   * form rows and the crew's forms. Each keeps its own draft, and one you're writing in stays where it is after its ask
   * has gone, say because a newer message brought a ship card (cardDrafts).
   */
  const scope = `capy:${id}`, formDraft = (k: string) => cardDraftKey(scope, k);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const anchor = useMemo(() => [...all].reverse().find((m) => !m.mine && !m.from && !m.form)?.id ?? 'end', [all]);
  const liveForms = new Map<string, CapyForm>(all.flatMap((m): [string, CapyForm][] => (m.form ? [[`form:${m.id}`, m.form]] : [])));
  if (view?.ask && !answered) liveForms.set(`reply:${anchor}`, view.ask);
  const forms = useHeldCards(liveForms, (k) => writingIn(formDraft(k)));
  const crewForms = useHeldCards(new Map((view?.crew ?? []).flatMap((t) => (t.form ? [[t.id, { id: t.id, title: t.title, form: t.form }] as const] : []))), (k) => writingIn(formDraft(`crew:${k}`)));
  const formCard = (k: string): ReactElement | null => {
    const f = forms.cards.get(k);
    return f ? <FormCard form={f} url={captainUrl(id)} answer={(body) => answerCaptain(body, false, f.decision ? cardSendKey(id, k, `decision:${f.decision.key}`) : undefined)} draft={formDraft(k)} held={forms.held(k)} onDismiss={redraw} /> : null;
  };
  const shown = all.slice(win.start, win.end), before = all[win.start - 1];
  const breaks = timeBreaks([...(before ? [before.at] : []), ...shown.map((m) => m.at)], Date.now()).slice(before ? 1 : 0);
  const breakAt = new Map(shown.map((m, i) => [m.id, breaks[i]]));
  const row = useMemo(() => new Map(all.map((m, i) => [m.id, i])), [all]);
  const [runs, setRuns] = useState<Record<string, boolean>>({});
  const quiet = !!view && win.end === all.length && quietChat(all);
  const items = foldAgentRuns(shown, working && win.end === all.length, quiet);
  /**
   * Shows the message an In flight row asked for once it's drawn: opens the agent run it's folded into, scrolls to it
   * and flashes it. A chat already open rereads once first, since the click read a newer view; then it gives up quietly.
   */
  const sought = useRef(0);
  useEffect(() => {
    if (!agentSeek || !seek || !view) return;
    const el = doc.current?.querySelector<HTMLElement>(`[data-msg="${CSS.escape(seek)}"]`);
    if (!el) {
      if (sought.current === agentSeek.n) return void setUI({ agentSeek: null });
      sought.current = agentSeek.n;
      return void refresh();
    }
    const run = items.find((x) => x.kind === 'agents' && x.notes.some((n) => n.id === seek));
    if (run?.kind === 'agents') setRuns((r) => ({ ...r, [run.key]: true }));
    setUI({ agentSeek: null });
    flashMessage(el);
  }, [agentSeek?.n, view, earlier]);
  const to: AgentFace = c ?? { name: 'Captain', color: FACE_COLORS[0] };
  const drive = useMemo(() => chatDriveFiles(all), [all]);
  const capId = c?.id, capName = c?.name;
  const media = useMemo((): NoteMedia => ({ source, captainId: id, onShow: setShownMedia, captains: capId === undefined || capName === undefined ? [] : [{ id: capId, name: capName }], drive }), [source, id, capId, capName, drive]);
  return (
    <article className="ibx-pane ag-pane" aria-label={c?.name ?? 'Captain'}>
      <AgentPaneHead face={c ? <CaptainFace c={c} size={20} /> : null} title={c?.name ?? 'Captain'} via={via}>
        {c ? <span className="cap-status">{c.crewCount ? t('agents.captain.withCrew', { status: CAPTAIN_STATUS[c.status], count: c.crewCount }) : CAPTAIN_STATUS[c.status]}</span> : null}
        {extra}
      </AgentPaneHead>
      <div className="ibx-doc ag-doc" ref={doc}>
        {error && !view ? <div className="ibx-alert" role="alert">{error}</div> : null}
        {!view && !error ? (
          <div className="cap-loading skel" role="status" aria-busy="true" aria-label={t('agents.captain.loadingMessages')}>
            <i style={{ width: '58%' }} /><i style={{ width: '72%' }} /><i className="you" style={{ width: '34%' }} /><i style={{ width: '46%' }} />
          </div>
        ) : null}
        {view?.needs.length || view?.crew.length || crewForms.cards.size ? (
          <section className="cap-needs" aria-label={t('agents.captain.needsYou')}>
            <b>{t('agents.captain.needsYou')}</b>
            {view?.needs.length ? <ul>{view.needs.map((n, i) => <li key={i}><Markdown text={n} /></li>)}</ul> : null}
            {view?.crew.length || crewForms.cards.size ? (
              <>
                <span className="cap-crew-h">{t('agents.captain.crewWaiting')}</span>
                {view?.crew.some((t) => !crewForms.cards.has(t.id)) ? <ul className="cap-crew">{view.crew.filter((t) => !crewForms.cards.has(t.id)).map((x) => <li key={x.id} onContextMenu={crewContext(x.id)}><button type="button" title={t('agents.captain.openInCapy')} onClick={() => openExternal(captainUrl(x.id))}>{x.title}{externalIcon}</button></li>)}</ul> : null}
                {[...crewForms.cards.values()].map((t) => <div key={t.id} className="cap-crew-form" onContextMenu={crewContext(t.id)}><FormCard form={t.form} thread={t.title} url={captainUrl(t.id)} answer={answerCrew(t.id)} draft={formDraft(`crew:${t.id}`)} held={crewForms.held(t.id)} onDismiss={redraw} /></div>)}
              </>
            ) : null}
          </section>
        ) : null}
        {more && !win.above() ? <button type="button" className="cap-earlier" disabled={loadingEarlier} onClick={() => back.current.load()}>{t(loadingEarlier ? 'agents.captain.loadingEarlier' : 'agents.captain.earlier')}</button> : null}
        {items.map((item) => {
          if (item.kind === 'agents') {
            const label = breakAt.get(item.key);
            return (
              <Fragment key={item.key}>
                {label ? <TimeBreak label={label} /> : null}
                <AgentRun notes={item.notes} to={to} open={(seek !== null && item.notes.some((n) => n.id === seek)) || (runs[item.key] ?? item.open)} onResize={keepPlace} media={media} seek={seek} onToggle={() => (setRuns({ ...runs, [item.key]: !(runs[item.key] ?? item.open) }), keepPlace())} />
              </Fragment>
            );
          }
          const m = item.m, label = breakAt.get(m.id), shown = hideComments(m.text);
          return (
            <Fragment key={m.id}>
              {label ? <TimeBreak label={label} /> : null}
              {forms.cards.has(`form:${m.id}`) ? (
                formCard(`form:${m.id}`)
              ) : m.from ? (
                <AgentNote m={m} to={to} media={media} onToggle={keepPlace} seek={seek} />
              ) : m.qa ? (
                <div className="ag-you"><Answer qa={m.qa} /></div>
              ) : m.mine ? (
                <div className="ag-you" data-msg={m.id} data-place={m.id}>{shown ? <div className="ag-bubble" dir="auto"><Folded text={shown} render={withChannelChips} /></div> : null}<ChatFiles files={withPreviews(m)} source={source} captainId={id} onShow={setShownMedia} /><MessageActions source={source} text={m.text} author="You" chat={here} at={m.at} /></div>
              ) : (
                <div className="ag-msg" data-msg={m.id} data-place={m.id}>
                  <MessageActions source={source} text={m.text} author={c?.name ?? 'Captain'} chat={here} at={m.at} />
                  <div className="ag-msg-b">{shown ? <Markdown className="ag-text" text={shown} refs drive={driveOf(m, media)} /> : null}<ChatFiles files={filesOf(m, media)} {...media} start /></div>
                </div>
              )}
              {m.ships?.map((x) => <ShipCard key={shipRef(x)} ship={x} sends={pending} answer={answerCard(m.id, `ship:${shipRef(x)}`)} retry={retryCard} at={shipDecidedAt(all, row.get(m.id)!, x)} onToggle={keepPlace} />)}
              {askGroups(m.asks ?? []).map((g) => {
                const at = (x: AskRow) => (x.state === 'closed' || x.state === 'replaced' ? x.closedAt : decidedAt(all, row.get(m.id)!, (t) => askDecision(t, x) !== null || t === x.said));
                if (g.length > 1) return <AskGroup key={`group:${g[0]!.key}`} asks={g} sends={pending} answer={(k) => answerCard(m.id, `ask:${k}`)} retry={retryCard} at={at} onToggle={keepPlace} media={media} draft={(k) => formDraft(`ask:${k}`)} />;
                const x = g[0]!;
                return <AskCard key={x.key} ask={x} sends={pending} answer={answerCard(m.id, `ask:${x.key}`)} retry={retryCard} at={at(x)} onToggle={keepPlace} media={media} draft={formDraft(`ask:${x.key}`)} />;
              })}
              {m.values?.map((x) => <ValueCard key={x.key} row={x} sends={pending} answer={answerCard(m.id, `value:${x.key}`)} retry={retryCard} at={decidedAt(all, row.get(m.id)!, (t) => valueDecision(t, x) !== null)} onToggle={keepPlace} />)}
              {formCard(`reply:${m.id}`)}
            </Fragment>
          );
        })}
        {quiet && c ? <QuietNote face={to} latest={view?.latest ?? null} crew={all.length > 0} /> : null}
        {pending.map((p) => (
          <div key={p.key} className="ag-you">
            {hideComments(p.text) ? <div className="ag-bubble" dir="auto"><Folded text={hideComments(p.text)} render={withChannelChips} /></div> : null}
            <ChatFiles files={p.files?.map((f) => ({ name: f.name, mediaType: f.type, preview: f.preview }))} source={source} captainId={id} onShow={setShownMedia} />
            <SendLine send={p.failed ? { state: 'failed', error: p.failed, retry: () => void deliverToCaptain(source, id, p.key, outcome(p.key)), edit: () => editFailed(p) } : { state: p.sent ? 'sent' : p.waiting ? 'waiting' : 'sending' }} />
          </div>
        ))}
        {formCard('reply:end')}
        {answered && !working && c ? <div className="ag-wait ag-rest" role="status" title={t('agents.captain.answeredHint')}><ThinkingIcon size={14} /><span>{answeredLine(c)}</span></div> : null}
        {waitLine === 'wait' ? <div className="ag-wait" role="status"><ThinkingIcon size={14} live /><span className="ag-shimmer">{t('agents.captain.working')}</span></div>
        : waitLine === 'rest' && rest ? <RestLine rest={rest} lines={crewLines} /> : null}
        <JumpToLatest held={held} onJump={jump} />
      </div>
      <CaptainComposer id={id} draftKey={draftKey} box={box} ups={ups} block={block} models={models} send={send} tagsRef={tagsRef} />
      <AgentButton />
      {shownMedia ? <Lightbox images={shownMedia.images} start={shownMedia.start} onClose={() => setShownMedia(null)} /> : null}
      {crewMenu ? <Menu x={crewMenu.x} y={crewMenu.y} sections={[[{ label: t('agents.captain.markAnswered'), icon: I.check, keys: ['A'], run: () => void markCrew(crewMenu.id) }, { label: t('agents.captain.openInCapy'), icon: externalIcon, keys: ['O'], run: () => openExternal(captainUrl(crewMenu.id)) }]]} onClose={() => setCrewMenu(null)} /> : null}
    </article>
  );
}
