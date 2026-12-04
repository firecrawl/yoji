// Capy Captains in Agents: a row per Captain in the list, and the Captain's pane with what it needs from
// you, its recent conversation and a reply box. Kept apart from the agent chats, which have their own
// states and actions; the Capy API is read by the server (convex/capy.ts).
import { Fragment, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactElement, type ReactNode, type RefObject, type SetStateAction } from 'react';
import { answeredLine, answersInYoji, CAPTAIN_STATUS, captainNeed, captainUrl, captainWord, faceInitial, FACE_COLORS, foldAgentRuns, FORM_COPY, formNote, landingSend, restingLine, restWords, runLabel, runSenders, senderFace, waiting, type AgentFace, type CapyForm, type Captain, type DecisionOption, type CaptainMessage, type PendingCaptainSend, type Rest } from '../../shared/captains';
import { shipRef, shipReply, type ShipRow } from '../../shared/ship';
import { askDecision, askOtherReply, askPictures, type AskOption, type AskRow } from '../../shared/ask';
import { askCard, cardNote, decidedAt, decidedBy, decidedWord, live, settleCards, shipCard, shipDecidedAt, type CardPhase, type CardSend, type CardState } from '../../shared/cards';
import { DUR, EASE, easeCss, MORPH_CSS, MORPH_MS, SLIDE_CSS, SLIDE_MS } from '../../shared/motion';
import { reduced } from './motion';
import { captainWaiting } from '../../shared/waiting';
import { clockTime, timeBreaks } from '../../shared/chatTime';
import { deliverToCaptain, sendToCaptain, takeBackCaptainSend, useCaptainSends, useFlightFrom, useMarkCaptainRead, type CaptainSendOutcome } from '../../shared/integrations';
import { crewLine } from '../../shared/agentsPanel';
import { followArrived, followRejoin, followScrolled, jumpLabel, nearBottom, startFollow } from '../../shared/chatScroll';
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
import { DropPane, useDropInto } from './paneDrop';
import { captainDraftKey, useDraft, useDraftFocus } from '../../shared/drafts';
import { drafts, draftSync, useKeepCaret } from './drafts';
import { cardDraftKey, focusedCard, useHeldCards, writingIn } from './cardDrafts';
import { SendLine } from './SendLine';
import { ModelPicker, useChatModel } from './ModelPicker';
import { resolveModel, type ModelChoice } from '../../shared/capyModels';
import { fileKind, fileLabel, fileLink, isMedia, lightboxPages, pictureLink, rememberPreviews, showsThumb, withPreviews, type SentFile } from '../../shared/captainMedia';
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

const externalIcon = (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5.2 3H3v8h8V8.8M7.8 3H11v3.2M10.7 3.3 6.3 7.7" />
  </svg>
);
export const archiveIcon = (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
    <rect x="1.8" y="2.5" width="10.4" height="3" rx=".8" />
    <path d="M2.8 5.5v5.2a.8.8 0 0 0 .8.8h6.8a.8.8 0 0 0 .8-.8V5.5M5.6 8h2.8" />
  </svg>
);
export const sendIcon = (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M7 11.5V2.8M3.2 6.4 7 2.6l3.8 3.8" />
  </svg>
);

/** Opens a message's photos and videos in the lightbox at the one clicked; another kind of file opens in its Mac app. */
/**
 * Scrolls a chat to a message an In flight row opened and flashes it once in the accent, quietly: a soft fill (around a
 * bubble, else the message) that fades over DUR.highlight, with the same tint spread a little past its edges.
 */
export function flashMessage(el: HTMLElement): void {
  el.scrollIntoView({ block: 'center' });
  (el.querySelector<HTMLElement>('.ag-bubble') ?? el).animate([{ background: 'var(--acc-soft)', boxShadow: '0 0 0 6px var(--acc-soft)' }, { background: 'transparent', boxShadow: '0 0 0 6px transparent' }], { duration: DUR.highlight, easing: easeCss(EASE.enter) });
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
  const from = senderFace(m);
  return (
    <div className="cap-agent" data-msg={m.id}>
      <button type="button" className="cap-agent-h" aria-expanded={open} aria-label={t('agents.captain.noteTo', { from: from.name, to: to.name })} onClick={() => (setOpen(!open), onToggle?.())}>
        <span className="cap-who"><MiniFace f={from} /><b>{from.name}</b><i>→</i><MiniFace f={to} /><b>{to.name}</b></span>
        {open ? null : <span className="cap-agent-t">{m.text.split('\n').find((l) => l.trim()) ?? m.files?.map((f) => f.name).join(', ')}</span>}
      </button>
      {open ? <Markdown className="ag-text" text={m.text} refs drive={driveOf(m, media)} /> : null}
      {open ? <ChatFiles files={filesOf(m, media)} {...media} start /> : null}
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

/**
 * A Capy form waiting on you, drawn as a card like the ship and decision cards: what it asks and, when Capy's API takes a
 * message as the answer (a needs-you ask or clarify questions), a reply field that grows like the composer, with Send
 * as the one primary action (or Return) and Open in Capy as the quiet one. Environment, desktop and terminal requests,
 * which Capy's API can't answer, get Open in Capy as their primary. yoji never takes a key or secret.
 *
 * A decision request draws its options as buttons, the lead (the recommended one, or the go side of a go-or-hold pair)
 * in solid pink and the rest quiet, and a press sends that option's reply (its label, unless it has its own line) as
 * your answer. Writing your own answer is the quiet Something else…, and Open in Capy stays a quiet link. A go-or-hold
 * request Capy's API sent without options gets yoji's own Approve and Deny (approvalOptions); any other request without
 * options takes a written answer, with Answer here… as the primary.
 *
 * What you write is the card's draft (`draft`, cardDrafts), so it outlives the card going away and a relaunch, and
 * clears when you send it or Dismiss the card. A `held` card is one whose ask has gone while you were writing in it: it
 * stays where it was, says so, and offers Dismiss.
 */
export function FormCard({ form, thread, url, answer, draft, held = false, onDismiss }: { form: CapyForm; thread?: string; url: string; answer?: (text: string) => Promise<unknown>; draft: string; held?: boolean; onDismiss?: () => void }): ReactElement {
  const t = useT();
  const text = useDraft(drafts, draft).text;
  const setText = (v: string) => drafts.set(draft, 'text', v);
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [picked, setPicked] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(box, text, 'article');
  const copy = FORM_COPY[form.kind], note = formNote(form), replies = !!answer && answersInYoji(form), sending = state === 'sending';
  const decision = form.decision, options = decision?.options ?? [];
  const writing = !decision || opened || !!text.trim();
  const send = async (body: string, label: string | null) => {
    if (!body || !answer || state !== 'idle') return;
    setState('sending');
    setPicked(label);
    setError(null);
    try {
      await answer(body);
      if (!label) drafts.clear(draft);
      setState('sent');
    } catch (e) {
      setError(integrationError(e));
      setState('idle');
    }
  };
  const submit = () => send(text.trim(), null);
  const open = (lead: boolean) => <button type="button" className={'btn cap-card-btn' + (lead ? ' pri' : ' ghost')} onClick={() => openExternal(url)}>{t('agents.captain.openInCapy')}{externalIcon}</button>;
  const dismiss = held ? <button type="button" className="btn cap-card-btn ghost" onClick={() => (drafts.clear(draft), onDismiss?.())}>{t('agents.card.dismiss')}</button> : null;
  const option = (o: DecisionOption, i: number) => {
    const label = o.verb ? t(o.verb === 'approve' ? 'agents.card.approve' : 'agents.card.deny') : o.label;
    const lead = i === 0, mine = sending && picked === label, rec = lead && decision!.recommended;
    return (
      <button key={o.label} type="button" className={'btn cap-card-btn' + (lead ? ' pri' : '')} title={[rec ? t('agents.form.recommended') : '', o.does ?? o.reply ?? ''].filter(Boolean).join('. ') || undefined} aria-label={rec ? `${label}, ${t('agents.form.recommended')}` : undefined} disabled={sending} aria-busy={mine || undefined} onClick={() => void send(o.reply ?? o.label, label)}>
        {mine ? <span className="cap-card-spin" aria-hidden="true" /> : null}
        <span>{label}</span>
      </button>
    );
  };
  return (
    <div className="cap-card cap-form" role="group" aria-label={copy.title} aria-busy={sending}>
      <div className="cap-card-kind">{decision ? choiceIcon : askIcon}<span>{copy.title}</span>{thread ? <span className="cap-form-thread">{thread}</span> : null}{held ? <span className="cap-form-held">{t('agents.card.keptWhileWriting')}</span> : null}</div>
      {form.text ? <Markdown className="cap-form-t" text={form.text} /> : null}
      {decision?.context ? <CardSummary text={decision.context} /> : null}
      {decision ? <p className="cap-card-meta"><span title={t('agents.card.decisionId')}>{decision.key}</span>{decision.recommended && options[0] ? <span className="cap-form-rec">{t('agents.form.recommended')}: {options[0].label}</span> : null}</p> : null}
      {note ? <p className="cap-form-note">{note}</p> : null}
      {replies && state === 'sent' ? (
        <p className="cap-form-done" role="status">{checkIcon}{picked ? t('agents.form.chose', { label: picked }) : t('agents.card.answerSent')}</p>
      ) : replies && writing ? (
        <>
          <div className="cap-form-in">
            <textarea ref={box} dir="auto" rows={1} value={text} autoFocus={opened} placeholder={t(form.kind === 'questions' ? 'agents.card.answersPlaceholder' : 'agents.card.answerPlaceholder')} aria-label={t('agents.captain.yourAnswer')} data-card-draft={draft} disabled={sending} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => {
              if (e.key === 'Escape') return decision && !text.trim() ? setOpened(false) : e.currentTarget.blur();
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void submit();
              }
            }} />
          </div>
          <div className="cap-card-acts">
            <button type="button" className="btn cap-card-btn pri" disabled={!text.trim() || state !== 'idle'} aria-busy={sending || undefined} onClick={() => void submit()}>
              {sending ? <span className="cap-card-spin" aria-hidden="true" /> : null}
              <span>{t('chats.send')}</span>
              <kbd aria-hidden="true">↵</kbd>
            </button>
            {decision && !text.trim() ? <button type="button" className="btn cap-card-btn ghost" onClick={() => setOpened(false)}>{t('agents.captain.cancel')}</button> : null}
            {open(false)}
            {dismiss}
          </div>
        </>
      ) : replies && options.length ? (
        <div className="cap-card-acts">
          {options.map(option)}
          <button type="button" className="btn cap-card-btn ghost" disabled={sending} onClick={() => setOpened(true)}>{t('agents.form.somethingElse')}</button>
          {open(false)}
          {dismiss}
        </div>
      ) : replies ? (
        <div className="cap-card-acts">
          <button type="button" className="btn cap-card-btn pri" onClick={() => setOpened(true)}>{t('agents.form.answerHere')}</button>
          {open(false)}
          {dismiss}
        </div>
      ) : (
        <div className="cap-card-acts">{open(true)}</div>
      )}
      {error ? <div className="cap-card-err" role="alert"><span>{error}</span></div> : null}
    </div>
  );
}

const prIcon = (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="3" cy="2.6" r="1.4" /><circle cx="3" cy="9.4" r="1.4" /><circle cx="9" cy="9.4" r="1.4" />
    <path d="M3 4v4M9 8V5.6a1.8 1.8 0 0 0-1.8-1.8H5.4M6.6 2.4 5.2 3.8l1.4 1.4" />
  </svg>
);
const askIcon = (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.4 2h5.2A1.4 1.4 0 0 1 10 3.4v3.2A1.4 1.4 0 0 1 8.6 8H5.6L3.4 10V8A1.4 1.4 0 0 1 2 6.6V3.4A1.4 1.4 0 0 1 3.4 2Z" />
  </svg>
);
const choiceIcon = (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 10.6V6.4M6 6.4 2.6 3M6 6.4 9.4 3M2.4 5.4V2.8H5M9.6 5.4V2.8H7" />
  </svg>
);
const checkIcon = (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.9 6.3 5 8.4l4.1-4.6" />
  </svg>
);
const crossIcon = (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
    <path d="m3.8 3.8 4.4 4.4M8.2 3.8 3.8 8.2" />
  </svg>
);

/**
 * A card settling the way Sileo's toasts change shape: its surface springs in one piece from the
 * card to the pill around the decided line, and the rows below follow its height every frame. What the card said fades
 * out inside the shrinking shape and the line fades in as it goes, so there's never a blank frame or two full layers.
 * Measuring the pill would shorten the chat for a moment, and a chat scrolled to its end would jump by the card's
 * height, so the card holds its old height and the scroll is put back before the spring starts. The card's size, look
 * and content are read during render, before React swaps them, as useFlip does; if it held keyboard focus, focus stays
 * on it. Under Reduce Motion the two just cross-fade in place. A card that loads settled doesn't move.
 */
function useSettle(phase: CardPhase): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  const was = useRef(!live(phase));
  const settled = !live(phase), el = ref.current;
  const look = el && was.current !== settled ? getComputedStyle(el) : null;
  const chat = look ? el?.closest<HTMLElement>('.ag-doc') : null;
  const before = el && look ? { rect: el.getBoundingClientRect(), chat, top: chat?.scrollTop ?? 0, focused: el.contains(document.activeElement), content: [...el.childNodes].map((n) => n.cloneNode(true)), color: look.color, surface: { backgroundColor: look.backgroundColor, borderColor: look.borderTopColor, borderRadius: look.borderTopLeftRadius, boxShadow: look.boxShadow } } : null;
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !before) return;
    was.current = settled;
    if (before.focused && settled) node.focus({ preventScroll: true });
    const { width, height } = node.getBoundingClientRect(), still = reduced();
    if (!settled) {
      if (!still && Math.abs(before.rect.height - height) > 1) node.animate([{ height: before.rect.height + 'px' }, { height: height + 'px' }], { duration: SLIDE_MS, easing: SLIDE_CSS });
      return;
    }
    const surface = node.querySelector<HTMLElement>('.cap-card-surface');
    if (!surface) return;
    const ghost = document.createElement('div');
    ghost.className = 'cap-card-ghost';
    ghost.inert = true;
    ghost.style.width = before.rect.width - 2 + 'px';
    ghost.style.color = before.color;
    ghost.append(...before.content);
    surface.append(ghost);
    const end = getComputedStyle(surface), fade = { duration: 200, easing: 'linear' }, spring = { duration: MORPH_MS, easing: MORPH_CSS };
    const to = { backgroundColor: end.backgroundColor, borderColor: end.borderTopColor, borderRadius: end.borderTopLeftRadius, boxShadow: end.boxShadow };
    if (still) surface.animate([before.surface, to], fade);
    else {
      node.style.height = before.rect.height + 'px';
      if (before.chat) before.chat.scrollTop = before.top;
      const shrink = node.animate([{ height: before.rect.height + 'px' }, { height: height + 'px' }], { ...spring, fill: 'forwards' });
      shrink.onfinish = () => (node.style.height = '', shrink.cancel());
      shrink.oncancel = () => (node.style.height = '');
      surface.animate([{ ...before.surface, right: parseFloat(end.right) + width - before.rect.width + 'px' }, { ...to, right: end.right }], spring);
    }
    ghost.animate([{ opacity: 1 }, { opacity: 0 }], { ...(still ? fade : { duration: MORPH_MS * 0.3, easing: 'ease-out' }), fill: 'forwards' }).onfinish = () => ghost.remove();
    for (const child of node.children) {
      if (child !== surface) child.animate([{ opacity: 0 }, { opacity: 1 }], still ? fade : { delay: MORPH_MS * 0.22, duration: MORPH_MS * 0.55, easing: 'ease-out', fill: 'backwards' });
    }
  });
  return ref;
}

/**
 * A decided card opening in place: the pill grows from the decided line around the details on the one slide
 * (SLIDE_MS on the standard curve) while they fade in, and shrinks back while they fade out. Its size and the details
 * are read during render, before React swaps them, as useSettle does, and its children keep their final widths while
 * it moves so no line rewraps mid-slide. A chat resting at its end keeps its end where it was, so the details of the
 * newest card come into view. Under Reduce Motion the size changes at once and the details only fade.
 */
function useUnfold(ref: RefObject<HTMLDivElement | null>, open: boolean): void {
  const was = useRef(open);
  const el = ref.current, moved = !!el && was.current !== open;
  const shown = moved ? el.querySelector<HTMLElement>('.cap-card-more') : null, chat = moved ? el.closest<HTMLElement>('.ag-doc') : null;
  const before = moved ? { rect: el.getBoundingClientRect(), more: shown ? { node: shown.cloneNode(true) as HTMLElement, top: shown.offsetTop, left: shown.offsetLeft, width: shown.offsetWidth } : null, chat, end: chat && nearBottom(chat.scrollHeight, chat.scrollTop, chat.clientHeight) ? chat.scrollHeight - chat.scrollTop - chat.clientHeight : null } : null;
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !before) return;
    was.current = open;
    const still = reduced(), chat = before.chat, end = before.end;
    const keepEnd = () => chat && end !== null && (chat.scrollTop = chat.scrollHeight - chat.clientHeight - end);
    const fade = { duration: DUR.fast, easing: 'linear' };
    const added = node.querySelector<HTMLElement>('.cap-card-more');
    if (open && added) added.animate([{ opacity: 0 }, { opacity: 1 }], still ? fade : { duration: DUR.base, delay: DUR.instant, easing: easeCss(EASE.enter), fill: 'backwards' });
    if (!open && before.more) {
      const ghost = before.more.node;
      ghost.inert = true;
      ghost.removeAttribute('id');
      Object.assign(ghost.style, { position: 'absolute', top: before.more.top + 'px', left: before.more.left + 'px', width: before.more.width + 'px', pointerEvents: 'none' });
      node.append(ghost);
      ghost.animate([{ opacity: 1 }, { opacity: 0 }], { ...fade, easing: easeCss(EASE.exit), fill: 'forwards' }).onfinish = () => ghost.remove();
    }
    const { width, height } = node.getBoundingClientRect();
    if (still) return void keepEnd();
    const kids = [...node.children].filter((n): n is HTMLElement => n instanceof HTMLElement && !n.classList.contains('cap-card-surface') && n.style.position !== 'absolute');
    kids.forEach((n) => Object.assign(n.style, { width: n.getBoundingClientRect().width + 'px', maxWidth: 'none' }));
    node.style.overflow = 'clip';
    node.style.setProperty('overflow-clip-margin', '1px');
    const slide = node.animate([{ width: before.rect.width + 'px', height: before.rect.height + 'px' }, { width: width + 'px', height: height + 'px' }], { duration: SLIDE_MS, easing: SLIDE_CSS });
    let frame = 0;
    const follow = () => (keepEnd(), (frame = requestAnimationFrame(follow)));
    if (end !== null) follow();
    const done = () => {
      cancelAnimationFrame(frame);
      keepEnd();
      kids.forEach((n) => Object.assign(n.style, { width: '', maxWidth: '' }));
      node.style.overflow = '';
      node.style.removeProperty('overflow-clip-margin');
    };
    slide.onfinish = done;
    slide.oncancel = done;
  });
}

/** Whether a decided card shows its details, per session: Return, Space or a click toggles it (and tells the chat to reread its place). */
type Fold = { open: boolean; toggle: () => void; more: string };
function useFold(settle: RefObject<HTMLDivElement | null>, onToggle?: () => void): Fold {
  const [open, setOpen] = useState(false);
  useUnfold(settle, open);
  return { open, more: useId(), toggle: () => (setOpen(!open), onToggle?.()) };
}

/**
 * A decided card: the quiet decided line on its pill, as #299 and #312 left it, with a short note under the title when
 * no button settled it (cardNote: what you said, or who closed its ask). A click on it, or Return or Space with
 * it focused, opens the details under it (`details`, then who decided and when) and the same again closes them; a click
 * on the pull request link only opens the pull request. Not a component, so the card keeps the element it settled on.
 */
function decided({ settle, card, title, fold, at, details }: { settle: RefObject<HTMLDivElement | null>; card: CardState; title: string; fold: Fold; at: number | undefined; details: ReactNode }): ReactElement {
  const { open, toggle, more } = fold, note = cardNote(card);
  return (
    <div ref={settle} tabIndex={-1} className={`cap-card-fold ${card.phase}${open ? ' open' : ''}`} role="status" title={card.reply ? tr('agents.card.sentReply', { reply: card.reply }) : undefined} onClick={(e) => {
      if (!(e.target as Element).closest('.cap-card-ref') && !getSelection()?.toString()) toggle();
    }}>
      <span className="cap-card-surface" aria-hidden="true" />
      <div className={`cap-card settled ${card.phase}`} role="button" tabIndex={0} aria-expanded={open} aria-controls={open ? more : undefined} onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') (e.preventDefault(), toggle());
      }}>
        <span className="cap-card-mark">{card.phase === 'denied' ? crossIcon : checkIcon}</span>
        <span className="cap-card-word">{decidedWord(card)}</span>
        <span className="cap-card-what">{title}</span>
        {note ? <span className="cap-card-note">{note}</span> : null}
      </div>
      {open ? <div id={more} className="cap-card-more">{details}<p className="cap-card-by">{decidedBy(card, at, Date.now())}</p></div> : null}
    </div>
  );
}

/** A card's one-sentence summary on one line; when it doesn't fit, a click or Return shows the rest. */
function CardSummary({ text }: { text: string }): ReactElement {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setLong(el.classList.contains('open') || el.scrollWidth > el.clientWidth + 1);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [text]);
  const toggle = () => long && setOpen(!open);
  return (
    <p ref={ref} className={'cap-card-sum' + (open ? ' open' : '')} title={long && !open ? text : undefined} {...(long ? { role: 'button', tabIndex: 0, 'aria-expanded': open } : {})} onClick={toggle} onKeyDown={(e) => {
      if (long && (e.key === 'Enter' || e.key === ' ')) (e.preventDefault(), toggle());
    }}>{text}</p>
  );
}

/** One of a card's choices: the lead in solid pink, the rest on the quiet surface; the one sending spins and every one waits. */
function CardButton({ label, text, card, onPress, kind = 'quiet' }: { label: string; text?: string; card: CardState; onPress: () => void; kind?: 'lead' | 'quiet' | 'ghost' }): ReactElement {
  const sending = card.phase === 'sending', mine = sending && card.label === label;
  return (
    <button type="button" className={'btn cap-card-btn' + (kind === 'lead' ? ' pri' : kind === 'ghost' ? ' ghost' : '')} disabled={sending} aria-busy={mine || undefined} onClick={onPress}>
      {mine ? <span className="cap-card-spin" aria-hidden="true" /> : null}
      <span>{text ?? label}</span>
    </button>
  );
}

/** A card's failed reply: what went wrong and Try again, which resends the same reply. */
function CardError({ error, onRetry }: { error: string; onRetry: () => void }): ReactElement {
  const t = useT();
  return (
    <div className="cap-card-err" role="alert">
      <span>{error}</span>
      <button type="button" className="cap-card-retry" onClick={onRetry}>{t('agents.card.tryAgain')}</button>
    </div>
  );
}

/** A reply the card sends; a failure before it reaches the outbox (yoji isn't connected) shows on the card with Try again. */
function useAnswer(answer: (text: string) => Promise<unknown>, retry: (key: string) => void, card: CardState) {
  const [fault, setFault] = useState<{ error: string; reply: string } | null>(null);
  const send = (reply: string) => {
    setFault(null);
    void answer(reply).catch((e: unknown) => setFault({ error: integrationError(e), reply }));
  };
  const error = card.phase === 'error' ? card.error : fault?.error;
  const again = () => (card.phase === 'error' && card.key ? retry(card.key) : fault ? send(fault.reply) : undefined);
  return { send, error, again };
}

/**
 * A ship request under the Captain's message, drawn as a card: what the pull request is called, one line on it, the
 * repo#number and head commit in mono, then Approve in solid pink and Deny on the quiet surface. A press sends the
 * reply ("ship it on repo#n" or "no on repo#n") through the Captain outbox and spins until it has gone out; then the
 * card settles to two quiet lines, for good: a check (or a muted cross) and Approved or Denied, then the title under it, with the reply it sent in the tooltip. `sends` is the
 * Captain outbox, `retry` resends a failed reply.
 */
export function ShipCard({ ship, sends, answer, retry, at, onToggle }: { ship: ShipRow; sends: readonly CardSend[]; answer: (text: string) => Promise<unknown>; retry: (key: string) => void; at?: number; onToggle?: () => void }): ReactElement {
  const t = useT();
  const card = shipCard(ship, sends);
  const settle = useSettle(card.phase);
  const fold = useFold(settle, onToggle);
  const reply = useAnswer(answer, retry, card);
  const pr = `https://github.com/${ship.repo}/pull/${ship.number}`;
  const ref = (
    <p className="cap-card-meta">
      <button type="button" className="cap-card-ref" title={t('agents.card.openPull')} onClick={() => openExternal(pr)}>{shipRef(ship)}</button>
      {ship.sha ? <><span aria-hidden="true">·</span><span title={t('agents.card.headCommit')}>{ship.sha}</span></> : null}
    </p>
  );
  if (!live(card.phase)) return decided({ settle, card, title: ship.title, fold, at, details: <>{ship.summary ? <p>{ship.summary}</p> : null}{ref}</> });
  return (
    <div ref={settle} className="cap-card" role="group" aria-label={t('agents.card.shipLabel', { title: ship.title })} aria-busy={card.phase === 'sending'}>
      <div className="cap-card-kind">{prIcon}{t('agents.card.ship')}</div>
      <p className="cap-card-t">{ship.title}</p>
      {ship.summary ? <CardSummary text={ship.summary} /> : null}
      {ref}
      <div className="cap-card-acts">
        <CardButton kind="lead" label="Approve" text={t('agents.card.approve')} card={card} onPress={() => reply.send(shipReply(ship, true))} />
        <CardButton label="Deny" text={t('agents.card.deny')} card={card} onPress={() => reply.send(shipReply(ship, false))} />
      </div>
      {reply.error ? <CardError error={reply.error} onRetry={reply.again} /> : null}
    </div>
  );
}

/**
 * A decision's pictures as rounded-square thumbnails, like photos in Messages: the card's own, then each option's with
 * the option's name under it, each as wide as its shape allows, from square to two and a half times the thumbnail
 * height (the CSS reads its shape from --shape), so a wide screenshot keeps most of itself. A click opens the lightbox on that picture and pages through the ones that loaded (Esc
 * closes it, the arrow keys move). A picture that can't load (a drive file the Captain didn't attach, a dead link) shows
 * its alt text instead, and the card works as before.
 */
function CardPictures({ ask, media }: { ask: AskRow; media: NoteMedia }): ReactElement | null {
  const t = useT();
  const pics = askPictures(ask), which = pics.map((p) => p.fileId ?? p.src).join('\n');
  const [urls, setUrls] = useState<Record<number, string | null>>({});
  const [shape, setShape] = useState<Record<number, number>>({});
  useEffect(() => {
    let alive = true;
    setUrls({});
    setShape({});
    const set = (i: number, url: string | null) => alive && setUrls((u) => ({ ...u, [i]: url }));
    pics.forEach((p, i) => {
      const got = pictureLink(media.source, media.captainId, p);
      if (!got) return set(i, null);
      got.then((url) => set(i, url), () => set(i, null));
    });
    return () => void (alive = false);
  }, [media.captainId, which]);
  if (!pics.length) return null;
  const open = (i: number) => {
    const shown = pics.flatMap((p, j) => (urls[j] ? [{ j, url: urls[j]!, caption: p.caption ? `${p.caption} · ${p.alt}` : p.alt }] : []));
    media.onShow({ images: shown.map(({ url, caption }) => ({ url, caption })), start: Math.max(0, shown.findIndex((s) => s.j === i)) });
  };
  return (
    <div className="cap-card-pics">
      {pics.map((p, i) => (
        <figure key={i} className="cap-card-pic" style={urls[i] && shape[i] ? ({ '--shape': shape[i] } as CSSProperties) : undefined}>
          <button type="button" className="cap-card-thumb" title={p.alt} aria-label={p.caption ? t('agents.card.viewCaptioned', { caption: p.caption, alt: p.alt }) : t('agents.card.viewPicture', { alt: p.alt })} disabled={!urls[i]} aria-busy={urls[i] === undefined || undefined} onClick={() => open(i)}>
            {urls[i] ? <img src={urls[i]!} alt="" draggable={false} onLoad={(e) => {
              const ratio = e.currentTarget.naturalWidth / e.currentTarget.naturalHeight;
              setShape((s) => ({ ...s, [i]: ratio || 1 }));
            }} onError={() => setUrls((u) => ({ ...u, [i]: null }))} /> : urls[i] === null ? <span className="cap-card-alt">{p.alt}</span> : null}
          </button>
          {p.caption ? <figcaption>{p.caption}</figcaption> : null}
        </figure>
      ))}
    </div>
  );
}

/**
 * A decision under the Captain's message, drawn as a card like the ship request: what it asks, one line on it, its id in
 * mono, and its options as buttons, the lead in solid pink and the rest on the quiet surface, with a quiet Other… when
 * the Captain allows a written answer. A press sends that option's reply through the Captain outbox; the card settles
 * to two quiet lines: the choice, then its title under it, muted when the choice turned it down, with the reply in the
 * tooltip. With `media`, the Captain's pictures (CardPictures) sit between the summary and the options.
 *
 * What you write under Other… is the card's draft (`draft`, cardDrafts): it outlives a relaunch, the card opens on it
 * again, and it clears when you send it. While you're writing in it, the card stays open even if something else settles
 * it (the Captain closes or re-asks it), so the field never goes away under you.
 */
export function AskCard({ ask, sends, answer, retry, at, onToggle, media, draft }: { ask: AskRow; sends: readonly CardSend[]; answer: (text: string) => Promise<unknown>; retry: (key: string) => void; at?: number; onToggle?: () => void; media?: NoteMedia; draft: string }): ReactElement {
  const t = useT();
  const text = useDraft(drafts, draft).text;
  const setText = (v: string) => drafts.set(draft, 'text', v);
  const [opened, setOpened] = useState(false);
  const derived = askCard(ask, sends);
  const card: CardState = live(derived.phase) || !writingIn(draft) ? derived : { phase: 'idle' };
  const settle = useSettle(card.phase);
  const fold = useFold(settle, onToggle);
  const reply = useAnswer(answer, retry, card);
  const writing = opened || !!text.trim();
  const box = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(box, text, 'article');
  const sending = card.phase === 'sending';
  const write = () => {
    const body = text.trim();
    if (!body || sending) return;
    drafts.clear(draft);
    box.current?.blur();
    reply.send(askOtherReply(ask, body));
  };
  if (!live(card.phase)) {
    const other = !ask.options.some((o) => o.label === card.label);
    const pick = (label: string, chosen: boolean) => (
      <li key={label} className={chosen ? 'chosen' : undefined} aria-label={chosen ? t('agents.card.chosen', { label }) : label}>
        <span className="cap-card-pick" aria-hidden="true">{chosen ? checkIcon : null}</span>
        <span>{label}</span>
      </li>
    );
    return decided({ settle, card, title: ask.title, fold, at, details: (
      <>
        {ask.summary ? <p>{ask.summary}</p> : null}
        <ul className="cap-card-opts" aria-label={t('agents.card.options')}>
          {ask.options.map((o) => pick(o.label, o.label === card.label))}
          {other && card.label ? pick(t('agents.card.other', { label: card.label }), true) : null}
        </ul>
      </>
    ) });
  }
  const [lead, ...rest] = ask.options as [AskOption, ...AskOption[]];
  return (
    <div ref={settle} className="cap-card" role="group" aria-label={t('agents.card.decisionLabel', { title: ask.title })} aria-busy={sending}>
      <div className="cap-card-kind">{choiceIcon}{t('agents.card.decision')}</div>
      <p className="cap-card-t">{ask.title}</p>
      {ask.summary ? <CardSummary text={ask.summary} /> : null}
      {media ? <CardPictures ask={ask} media={media} /> : null}
      <p className="cap-card-meta"><span title={t('agents.card.decisionId')}>{ask.key}</span></p>
      {writing ? (
        <div className="cap-card-in">
          <textarea ref={box} dir="auto" rows={1} value={text} autoFocus={opened} placeholder={t('agents.card.answerPlaceholder')} aria-label={t('agents.captain.yourAnswer')} data-card-draft={draft} disabled={sending} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => {
            if (e.key === 'Escape') return text.trim() ? e.currentTarget.blur() : (setText(''), setOpened(false));
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              write();
            }
          }} />
          <button type="button" className="cap-card-send" aria-label={t('agents.card.sendAnswer')} title={t('chats.send')} disabled={!text.trim() || sending} aria-busy={sending || undefined} onClick={write}>{sending ? <span className="cap-card-spin" aria-hidden="true" /> : sendIcon}</button>
        </div>
      ) : (
        <div className="cap-card-acts">
          <CardButton kind="lead" label={lead.label} card={card} onPress={() => reply.send(lead.reply)} />
          {rest.map((o) => <CardButton key={o.label} label={o.label} card={card} onPress={() => reply.send(o.reply)} />)}
          {ask.other ? <CardButton kind="ghost" label={t('agents.card.otherButton')} card={card} onPress={() => setOpened(true)} /> : null}
        </div>
      )}
      {reply.error ? <CardError error={reply.error} onRetry={reply.again} /> : null}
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

/** The pill a chat scrolled up shows: back to the newest, with how many arrived meanwhile. */
export function JumpToLatest({ unseen, onJump }: { unseen: number; onJump: () => void }): ReactElement {
  return <div className="cap-jump-wrap"><button type="button" className="cap-jump" onClick={onJump}>{jumpLabel(unseen)}<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 2v6M2.5 5.5 5 8l2.5-2.5" /></svg></button></div>;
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
  const [chat, setChat] = useChatModel(id);
  const agent = thread ? null : (defaults?.agents[id] ?? null), workspace = defaults?.workspace ?? null;
  return {
    caption: t(thread ? 'agents.captain.modelThisChat' : 'agents.captain.modelAgentDefault'),
    value: thread ? chat : agent,
    inherit: { workspace },
    change: (model: ModelChoice | null) => (thread ? setChat(model) : void source.setModelDefault?.(`agent:${id}`, model).catch((e: unknown) => toast(integrationError(e), false, 'error'))),
    send: (): { model?: ModelChoice } => (list ? { model: resolveModel({ chat: thread ? chat : null, agent, workspace, list }).choice } : {}),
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
  useDropInto((files) => (ups.add(files), box.current?.focus()));
  return (
    <div className="ibx-reply cap-reply cap-reply-beta">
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
  const answerCaptain = async (body: string, hold = false) => {
    keep.current = hold;
    place.release();
    if (!hold) follow.current = followRejoin(follow.current);
    const p: PendingCaptainSend = { text: body, key: crypto.randomUUID(), at: Date.now(), sent: false, before: view?.messages.filter((m) => m.mine).map((m) => m.id) ?? [] };
    void sendToCaptain(source, id, p, { files: [], ups: [], ...models.send() }, outcome(p.key));
  };
  const answerCard = (body: string) => answerCaptain(body, true);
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
    return f ? <FormCard form={f} url={captainUrl(id)} answer={answerCaptain} draft={formDraft(k)} held={forms.held(k)} onDismiss={redraw} /> : null;
  };
  const shown = all.slice(win.start, win.end), before = all[win.start - 1];
  const breaks = timeBreaks([...(before ? [before.at] : []), ...shown.map((m) => m.at)], Date.now()).slice(before ? 1 : 0);
  const breakAt = new Map(shown.map((m, i) => [m.id, breaks[i]]));
  const row = useMemo(() => new Map(all.map((m, i) => [m.id, i])), [all]);
  const [runs, setRuns] = useState<Record<string, boolean>>({});
  const items = foldAgentRuns(shown, working && win.end === all.length);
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
    <DropPane className="ibx-pane ag-pane" label={c?.name ?? 'Captain'}>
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
          const m = item.m, label = breakAt.get(m.id);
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
                <div className="ag-you" data-msg={m.id} data-place={m.id}>{m.text ? <div className="ag-bubble" dir="auto"><Folded text={m.text} render={withChannelChips} /></div> : null}<ChatFiles files={withPreviews(m)} source={source} captainId={id} onShow={setShownMedia} /><MessageActions source={source} text={m.text} author="You" chat={here} at={m.at} /></div>
              ) : (
                <div className="ag-msg" data-msg={m.id} data-place={m.id}>
                  <MessageActions source={source} text={m.text} author={c?.name ?? 'Captain'} chat={here} at={m.at} />
                  <div className="ag-msg-b">{m.text ? <Markdown className="ag-text" text={m.text} refs drive={driveOf(m, media)} /> : null}<ChatFiles files={filesOf(m, media)} {...media} start /></div>
                </div>
              )}
              {m.ships?.map((x) => <ShipCard key={shipRef(x)} ship={x} sends={pending} answer={answerCard} retry={retryCard} at={shipDecidedAt(all, row.get(m.id)!, x)} onToggle={keepPlace} />)}
              {m.asks?.map((x) => <AskCard key={x.key} ask={x} sends={pending} answer={answerCard} retry={retryCard} at={x.state === 'closed' || x.state === 'replaced' ? x.closedAt : decidedAt(all, row.get(m.id)!, (t) => askDecision(t, x) !== null || t === x.said)} onToggle={keepPlace} media={media} draft={formDraft(`ask:${x.key}`)} />)}
              {formCard(`reply:${m.id}`)}
            </Fragment>
          );
        })}
        {pending.map((p) => (
          <div key={p.key} className="ag-you">
            {p.text ? <div className="ag-bubble" dir="auto"><Folded text={p.text} render={withChannelChips} /></div> : null}
            <ChatFiles files={p.files?.map((f) => ({ name: f.name, mediaType: f.type, preview: f.preview }))} source={source} captainId={id} onShow={setShownMedia} />
            <SendLine send={p.failed ? { state: 'failed', error: p.failed, retry: () => void deliverToCaptain(source, id, p.key, outcome(p.key)), edit: () => editFailed(p) } : { state: p.sent ? 'sent' : p.waiting ? 'waiting' : 'sending' }} />
          </div>
        ))}
        {formCard('reply:end')}
        {answered && !working && c ? <div className="ag-wait ag-rest" role="status" title={t('agents.captain.answeredHint')}><ThinkingIcon size={14} /><span>{answeredLine(c)}</span></div> : null}
        {waitLine === 'wait' ? <div className="ag-wait" role="status"><ThinkingIcon size={14} live /><span className="ag-shimmer">{t('agents.captain.working')}</span></div>
        : waitLine === 'rest' && rest ? <RestLine rest={rest} lines={crewLines} /> : null}
        {held !== null ? <JumpToLatest unseen={held} onJump={jump} /> : null}
      </div>
      <CaptainComposer id={id} draftKey={draftKey} box={box} ups={ups} block={block} models={models} send={send} tagsRef={tagsRef} />
      <AgentButton />
      {shownMedia ? <Lightbox images={shownMedia.images} start={shownMedia.start} onClose={() => setShownMedia(null)} /> : null}
      {crewMenu ? <Menu x={crewMenu.x} y={crewMenu.y} sections={[[{ label: t('agents.captain.markAnswered'), icon: I.check, keys: ['A'], run: () => void markCrew(crewMenu.id) }, { label: t('agents.captain.openInCapy'), icon: externalIcon, keys: ['O'], run: () => openExternal(captainUrl(crewMenu.id)) }]]} onClose={() => setCrewMenu(null)} /> : null}
    </DropPane>
  );
}
