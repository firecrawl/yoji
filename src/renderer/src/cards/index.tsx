// The ship, decision and form cards a chat draws under an agent's message, with no app runtime behind them: everything
// they need from the app that hosts them (opening a link, wording an error, the draft store, Markdown, the language)
// comes through CardHost, and each has a default, so they also render on their own. Captains.tsx wires yoji's own.
// Their look is cards.css, which the host imports itself, after its own sheets, so its cascade decides where it lands.
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentType, type CSSProperties, type ReactElement, type ReactNode, type RefObject } from 'react';
import { answersInYoji, FORM_COPY, formNote, type CapyForm, type DecisionOption } from '../../../shared/captains';
import { shipRef, shipReply, type ShipRow } from '../../../shared/ship';
import { askOtherReply, askPictures, contextLead, openStep, regionBox, regionShape, stepName, type AskImage, type AskOption, type AskRegion, type AskRow } from '../../../shared/ask';
import { askCard, cardNote, decidedBy, decidedWord, live, shipCard, valueCardState, type CardPhase, type CardSend, type CardState } from '../../../shared/cards';
import { DUR, EASE, easeCss, MORPH_CSS, MORPH_MS, SLIDE_CSS, SLIDE_MS } from '../../../shared/motion';
import { pictureLink } from '../../../shared/captainMedia';
import { nearBottom } from '../../../shared/chatScroll';
import { Drafts, useDraft } from '../../../shared/drafts';
import type { Translate } from '../../../shared/i18n';
import { useT } from '../../../shared/i18n/react';
import type { IntegrationsSource } from '../../../shared/integrations';
import { valueDecline, valueReply, type ValueInput, type ValueResult, type ValueRow, type ValueTargets } from '../../../shared/valueRequest';
import { reduced } from '../motion';
import { useAutoGrow } from '../autoGrow';
import { writingIn } from './focus';

/** What a card needs from the app around it. Every field has a default, so a bare host still draws working cards. */
export interface CardHostValue {
  /** Opens a pull request or a Capy thread outside the app. */
  openExternal: (url: string) => void;
  /** A failed send's message, short enough for the card's error line. */
  errorText: (error: unknown) => string;
  /** Words the cards in another language; by default the shared catalogs in the current language. */
  t?: Translate;
  /** Where what you write in a card is kept until you send or dismiss it. */
  drafts: Drafts;
  /** Draws a form's text. */
  Markdown: ComponentType<{ className?: string; text: string }>;
  /** Where a value request card's value goes: the Mac app's main process. Absent on a device that can't take one, whose card says to finish on the Mac. */
  values?: ValueBridge;
}

/** What a value request card asks of the app (src/main/secureValues.ts, in the Mac app's main process). */
export interface ValueBridge {
  targets(): Promise<ValueTargets>;
  configure(fields: Record<string, string>): Promise<ValueTargets>;
  signIn(): Promise<string | null>;
  save(input: ValueInput): Promise<ValueResult>;
}

/** A form's text as plain paragraphs, for a host without its own Markdown. */
function PlainText({ className, text }: { className?: string; text: string }): ReactElement {
  return <div className={className} dir="auto">{text.split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>)}</div>;
}

const defaults: CardHostValue = {
  openExternal: (url) => {
    if (/^https?:\/\//.test(url)) window.open(url, '_blank', 'noopener');
  },
  errorText: (error) => (error instanceof Error ? error.message.split('\n')[0]! : String(error)),
  drafts: new Drafts({ read: () => null, write: () => {} }),
  Markdown: PlainText,
};

/** The host's values for the cards under it; `<CardHost value={…}>` takes any of them and keeps the defaults for the rest. */
export const CardHost = createContext<Partial<CardHostValue>>({});

function useCardHost(): CardHostValue & { t: Translate } {
  const host = useContext(CardHost), shared = useT();
  return { ...defaults, ...host, t: host.t ?? shared };
}

/** The pictures a decision card shows: where its files come from and what opens them full size. */
export type CardMedia = { source: Pick<IntegrationsSource, 'captainFileUrl'>; captainId: string; onShow: (shown: { images: { url: string; caption?: string }[]; start: number }) => void };

export const externalIcon = (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5.2 3H3v8h8V8.8M7.8 3H11v3.2M10.7 3.3 6.3 7.7" />
  </svg>
);
export const sendIcon = (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M7 11.5V2.8M3.2 6.4 7 2.6l3.8 3.8" />
  </svg>
);

/**
 * A Capy form waiting on you, drawn as a card like the ship and decision cards: what it asks and, when Capy's API takes a
 * message as the answer (a needs-you ask or clarify questions), a reply field that grows like the composer, with Send
 * as the one primary action (or Return) and Open in Capy as the quiet one. Environment, desktop and terminal requests,
 * which Capy's API can't answer, get Open in Capy as their primary. yoji never takes a key or secret.
 *
 * A decision request draws its options as buttons, the lead (the recommended one, or the go side of a go-or-hold pair)
 * in the yoji pink and the rest quiet (one per row with what each does, Choices, when they say or one is recommended), and a press sends that option's reply (its label, unless it has its own line) as
 * your answer. Writing your own answer is the quiet Something else…, and Open in Capy stays a quiet link. A go-or-hold
 * request Capy's API sent without options gets yoji's own Approve and Deny (approvalOptions); any other request without
 * options takes a written answer, with Answer here… as the primary.
 *
 * What you write is the card's draft (`draft`, cardDrafts), so it outlives the card going away and a relaunch, and
 * clears when you send it or Dismiss the card. A `held` card is one whose ask has gone while you were writing in it: it
 * stays where it was, says so, and offers Dismiss.
 */
export function FormCard({ form, thread, url, answer, draft, held = false, onDismiss }: { form: CapyForm; thread?: string; url: string; answer?: (text: string) => Promise<unknown>; draft: string; held?: boolean; onDismiss?: () => void }): ReactElement {
  const { t, openExternal, errorText, drafts, Markdown } = useCardHost();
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
  const rows = replies && state !== 'sent' && !writing && options.length > 0 && listed(options, decision!.recommended);
  const context = decision?.context ? <AskContext context={decision.context} /> : null;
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
      setError(errorText(e));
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
      ) : rows ? (
        <>
          <Choices choices={options.map((o) => ({ label: o.label, text: o.verb ? t(o.verb === 'approve' ? 'agents.card.approve' : 'agents.card.deny') : o.label, ...(o.does ? { does: o.does } : {}), reply: o.reply ?? o.label }))} recommended={decision!.recommended} busy={sending ? picked : null} disabled={sending} onPick={(c) => void send(c.reply, c.text)} />
          {context}
          <div className="cap-card-acts">
            <button type="button" className="btn cap-card-btn ghost" disabled={sending} onClick={() => setOpened(true)}>{t('agents.form.somethingElse')}</button>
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
      {rows ? null : context}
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
 * A card settling by changing shape: its surface springs in one piece from the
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
function decided({ t, settle, card, title, fold, at, details }: { t: Translate; settle: RefObject<HTMLDivElement | null>; card: CardState; title: string; fold: Fold; at: number | undefined; details: ReactNode }): ReactElement {
  const { open, toggle, more } = fold, note = cardNote(card);
  return (
    <div ref={settle} tabIndex={-1} className={`cap-card-fold ${card.phase}${open ? ' open' : ''}`} role="status" title={card.reply ? t('agents.card.sentReply', { reply: card.reply }) : undefined} onClick={(e) => {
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

/** One of a card's choices: the lead in the yoji pink, the rest on the quiet surface; the one sending spins and every one waits. */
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
  const { t } = useCardHost();
  return (
    <div className="cap-card-err" role="alert">
      <span>{error}</span>
      <button type="button" className="cap-card-retry" onClick={onRetry}>{t('agents.card.tryAgain')}</button>
    </div>
  );
}

/** A reply the card sends; a failure before it reaches the outbox (yoji isn't connected) shows on the card with Try again. */
function useAnswer(answer: (text: string) => Promise<unknown>, retry: (key: string) => void, card: CardState) {
  const { errorText } = useCardHost();
  const [fault, setFault] = useState<{ error: string; reply: string } | null>(null);
  const send = (reply: string) => {
    setFault(null);
    void answer(reply).catch((e: unknown) => setFault({ error: errorText(e), reply }));
  };
  const error = card.phase === 'error' ? card.error : fault?.error;
  const again = () => (card.phase === 'error' && card.key ? retry(card.key) : fault ? send(fault.reply) : undefined);
  return { send, error, again };
}

/**
 * A ship request under the Captain's message, drawn as a card: what the pull request is called, one line on it, the
 * repo#number and head commit in mono, then Approve in the yoji pink and Deny on the quiet surface. A press sends the
 * reply ("ship it on repo#n" or "no on repo#n") through the Captain outbox and spins until it has gone out; then the
 * card settles to two quiet lines, for good: a check (or a muted cross) and Approved or Denied, then the title under it, with the reply it sent in the tooltip. `sends` is the
 * Captain outbox, `retry` resends a failed reply.
 */
export function ShipCard({ ship, sends, answer, retry, at, onToggle }: { ship: ShipRow; sends: readonly CardSend[]; answer: (text: string) => Promise<unknown>; retry: (key: string) => void; at?: number; onToggle?: () => void }): ReactElement {
  const { t, openExternal } = useCardHost();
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
  if (!live(card.phase)) return decided({ t, settle, card, title: ship.title, fold, at, details: <>{ship.summary ? <p>{ship.summary}</p> : null}{ref}</> });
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

/** A decision's picture, with the option it shows as its caption when it is an option's. */
type Pic = AskImage & { caption?: string };

/** A picture cropped to its region: placed so the region fills its frame, which takes the region's shape. */
const cropStyle = (region: AskRegion | undefined): CSSProperties | undefined => {
  if (!region) return undefined;
  const box = regionBox(region, 100, 100);
  return { left: box.left + '%', top: box.top + '%', width: box.width + '%', height: box.height + '%' };
};

/**
 * Links for a decision's pictures, each loaded once through pictureLink (a drive file the Captain didn't attach, or no
 * media at all, gives null and the picture shows its alt text), the shape each takes once it loads (its region's, when it
 * has one), and what opens the lightbox on one, paging through the ones that loaded. Pictures cropped from the same
 * sheet page through it once.
 */
function usePictures(pics: readonly Pic[], media: CardMedia | undefined) {
  const which = pics.map((p) => p.fileId ?? p.src).join('\n');
  const [urls, setUrls] = useState<Record<number, string | null>>({});
  const [shape, setShape] = useState<Record<number, number>>({});
  useEffect(() => {
    let alive = true;
    setUrls({});
    setShape({});
    const set = (i: number, url: string | null) => alive && setUrls((u) => ({ ...u, [i]: url }));
    pics.forEach((p, i) => {
      const got = media ? pictureLink(media.source, media.captainId, p) : null;
      if (!got) return set(i, null);
      got.then((url) => set(i, url), () => set(i, null));
    });
    return () => void (alive = false);
  }, [media?.captainId, which]);
  const first = (j: number) => (pics[j]!.region ? pics.findIndex((_, k) => urls[k] === urls[j]) : j);
  const open = (i: number) => {
    if (!media) return;
    const shown = pics.flatMap((p, j) => (urls[j] && first(j) === j ? [{ j, url: urls[j]!, caption: p.caption ? (p.region ? p.caption : `${p.caption} · ${p.alt}`) : p.alt }] : []));
    media.onShow({ images: shown.map(({ url, caption }) => ({ url, caption })), start: Math.max(0, shown.findIndex((s) => s.j === first(i))) });
  };
  const loaded = (i: number, img: HTMLImageElement) => setShape((s) => ({ ...s, [i]: regionShape(pics[i]!.region, img.naturalWidth / img.naturalHeight) || 1 }));
  const failed = (i: number) => setUrls((u) => ({ ...u, [i]: null }));
  return { urls, shape, open, loaded, failed };
}
type Pictures = ReturnType<typeof usePictures>;

const brokenIcon = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M13.5 9.5v3a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3" /><path d="m2.5 11 3-3 2.5 2.5" /><path d="m10 2.5 3.5 3.5M13.5 2.5 10 6" />
  </svg>
);

/** One picture's image, cropped to its region when it has one, or, when it can't load, a broken-picture mark with its alt text (the mark alone where it's `small`). */
function PicImage({ pic, i, pictures, small }: { pic: Pic; i: number; pictures: Pictures; small?: boolean }): ReactElement | null {
  const url = pictures.urls[i];
  if (url) return <img src={url} alt="" draggable={false} className={pic.region ? 'cap-card-crop' : undefined} style={cropStyle(pic.region)} onLoad={(e) => pictures.loaded(i, e.currentTarget)} onError={() => pictures.failed(i)} />;
  return url === null ? <span className="cap-card-alt">{brokenIcon}{small ? null : <span>{pic.alt}</span>}</span> : null;
}

/** What a picture's button is called: View and its name, or that it couldn't load. */
const picLabel = (t: Translate, pic: Pic, url: string | null | undefined): string =>
  url === null ? t('agents.card.pictureMissing', { alt: pic.caption ? `${pic.caption}: ${pic.alt}` : pic.alt }) : pic.caption ? t('agents.card.viewCaptioned', { caption: pic.caption, alt: pic.alt }) : t('agents.card.viewPicture', { alt: pic.alt });

/** A rounded-square thumbnail, as wide as its picture's shape allows (the CSS reads --shape), with the option's name under it. */
function Thumb({ pic, i, pictures }: { pic: Pic; i: number; pictures: Pictures }): ReactElement {
  const { t } = useCardHost();
  const url = pictures.urls[i];
  return (
    <figure className="cap-card-pic" style={url && pictures.shape[i] ? ({ '--shape': pictures.shape[i] } as CSSProperties) : undefined}>
      <button type="button" className="cap-card-thumb" title={url === null ? picLabel(t, pic, url) : pic.alt} aria-label={picLabel(t, pic, url)} disabled={!url} aria-busy={url === undefined || undefined} onClick={() => pictures.open(i)}>
        <PicImage pic={pic} i={i} pictures={pictures} />
      </button>
      {pic.caption ? <figcaption>{pic.caption}</figcaption> : null}
    </figure>
  );
}

/**
 * A decision's pictures as rounded-square thumbnails, like photos in Messages: the card's own, then each option's with
 * the option's name under it, each as wide as its shape allows, from square to two and a half times the thumbnail
 * height, so a wide screenshot keeps most of itself, and a picture with a region shows just that part. A click opens
 * the lightbox on that picture and pages through the ones that loaded (Esc closes it, the arrow keys move). A picture
 * that can't load (a drive file the Captain didn't attach, a dead link) shows its alt text instead, and the card works
 * as before.
 */
function CardPictures({ ask, media }: { ask: AskRow; media: CardMedia }): ReactElement | null {
  const pics = askPictures(ask), pictures = usePictures(pics, media);
  if (!pics.length) return null;
  return <div className="cap-card-pics">{pics.map((p, i) => <Thumb key={i} pic={p} i={i} pictures={pictures} />)}</div>;
}

/** One choice as a card lists it: its button text, what picking it does, the reply a press sends, and its picture's place among the decision's, when its row shows one. */
type Choice = { label: string; text: string; does?: string; reply: string; pic?: number };

/** Whether a card lists its choices one per row with what each does: when one says what it does, or the agent recommends one. */
const listed = (choices: readonly { does?: string }[], recommended: boolean): boolean => recommended || choices.some((c) => !!c.does);

/**
 * A decision's choices one per row, each a button with its label and, under it, what picking it does; the recommended
 * one comes first in the yoji pink with its Recommended tag (no ring), the rest on the quiet surface. With `pictures`,
 * a choice with a picture shows it small at the start of its row. A press sends its reply; the one sending spins and
 * every row waits.
 */
function Choices({ choices, recommended, busy, disabled, onPick, pictures, pics }: { choices: readonly Choice[]; recommended: boolean; busy: string | null; disabled: boolean; onPick: (c: Choice) => void; pictures?: Pictures; pics?: readonly Pic[] }): ReactElement {
  const { t } = useCardHost();
  return (
    <div className="cap-card-choices" role="list" aria-label={t('agents.card.options')}>
      {choices.map((c, i) => {
        const rec = recommended && i === 0, mine = busy !== null && (busy === c.label || busy === c.text), pic = pictures && pics && c.pic !== undefined ? pics[c.pic] : undefined;
        return (
          <div key={c.label} role="listitem">
            <button type="button" className={'cap-card-choice' + (rec ? ' rec' : '') + (pic ? ' pic' : '')} disabled={disabled} aria-busy={mine || undefined} aria-label={[c.text, rec ? t('agents.form.recommended') : '', c.does ?? ''].filter(Boolean).join('. ')} title={c.does} onClick={() => onPick(c)}>
              {pic ? <span className="cap-card-choice-pic" aria-hidden="true"><PicImage pic={pic} i={c.pic!} pictures={pictures!} small /></span> : null}
              <span className="cap-card-choice-top">
                {mine ? <span className="cap-card-spin" aria-hidden="true" /> : null}
                <span className="cap-card-choice-label">{c.text}</span>
                {rec ? <span className="cap-card-rec">{t('agents.form.recommended')}</span> : null}
              </span>
              {c.does ? <span className="cap-card-choice-does">{c.does}</span> : null}
            </button>
          </div>
        );
      })}
    </div>
  );
}

const watchIcon = (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M1.2 6S3 2.8 6 2.8 10.8 6 10.8 6 9 9.2 6 9.2 1.2 6 1.2 6Z" /><circle cx="6" cy="6" r="1.5" />
  </svg>
);
const chevronIcon = (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 4.6 6 7.6l3-3" />
  </svg>
);

/** How many characters of a decision's opening line fit its folded two lines on the card's width. */
const CONTEXT_FIT = 150;

/**
 * A decision's context, folded to its opening prose on at most two quiet lines; when the agent wrote more, a quiet More
 * opens its whole Markdown (line breaks and lists kept) and Less folds it again. Without context, its one-line summary.
 */
function AskContext({ context, summary }: { context?: string; summary?: string }): ReactElement | null {
  const { t, Markdown } = useCardHost();
  const [open, setOpen] = useState(false);
  if (!context) return summary ? <CardSummary text={summary} /> : null;
  const { lead, more } = contextLead(context, CONTEXT_FIT);
  return (
    <div className={'cap-card-ctx-box' + (open ? ' open' : '')}>
      {open ? <Markdown className="cap-card-ctx" text={context} /> : <p className="cap-card-lead">{lead}</p>}
      {more ? <button type="button" className="cap-card-more-btn" aria-expanded={open} onClick={() => setOpen(!open)}>{t(open ? 'agents.card.less' : 'agents.card.more')}</button> : null}
    </div>
  );
}

/** A decided decision's details: its context (else its summary), then every option with a check on the one chosen, or on what you wrote under Other. */
function AskDetails({ ask, card }: { ask: AskRow; card: CardState }): ReactElement {
  const { t, Markdown } = useCardHost();
  const other = !ask.options.some((o) => o.label === card.label);
  const pick = (label: string, chosen: boolean) => (
    <li key={label} className={chosen ? 'chosen' : undefined} aria-label={chosen ? t('agents.card.chosen', { label }) : label}>
      <span className="cap-card-pick" aria-hidden="true">{chosen ? checkIcon : null}</span>
      <span>{label}</span>
    </li>
  );
  return (
    <>
      {ask.context ? <Markdown className="cap-card-ctx" text={ask.context} /> : ask.summary ? <p>{ask.summary}</p> : null}
      <ul className="cap-card-opts" aria-label={t('agents.card.options')}>
        {ask.options.map((o) => pick(o.label, o.label === card.label))}
        {other && card.label ? pick(t('agents.card.other', { label: card.label }), true) : null}
      </ul>
    </>
  );
}

type Reply = ReturnType<typeof useAnswer>;

/**
 * What a decision waiting on you offers under its title. On its own card: its pictures as thumbnails, its options (one
 * per row with what each does on one line, the whole of it on hover, or buttons), then its context folded to two lines
 * with a quiet More, and a quiet Other… when the Captain allows a written answer. As a step of a grouped card
 * (`step`): its context in full first, its first picture across the step's width and any others as thumbnails, then
 * its options, each with its own picture small in its row. A press sends that option's reply, and `onPick` hears of
 * it; `keys` gets what picks an option by its place, while the step takes a pick.
 */
function AskBody({ ask, card, reply, media, draft, text, step = false, onPick, keys }: { ask: AskRow; card: CardState; reply: Reply; media?: CardMedia; draft: string; text: string; step?: boolean; onPick?: () => void; keys?: (pick: ((n: number) => void) | null) => void }): ReactElement {
  const { t, drafts, openExternal, Markdown } = useCardHost();
  const setText = (v: string) => drafts.set(draft, 'text', v);
  const [opened, setOpened] = useState(false);
  const writing = opened || !!text.trim();
  const box = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(box, text, 'article');
  const sending = card.phase === 'sending';
  const send = (body: string) => (reply.send(body), onPick?.());
  const write = () => {
    const body = text.trim();
    if (!body || sending) return;
    drafts.clear(draft);
    box.current?.blur();
    send(askOtherReply(ask, body));
  };
  const [lead, ...rest] = ask.options as AskOption[];
  const own = ask.images?.length ?? 0;
  const choices: Choice[] = ask.options.map((o, i) => ({ label: o.label, text: o.label, ...(o.does ? { does: o.does } : {}), reply: o.reply, ...(o.image ? { pic: own + ask.options.slice(0, i).filter((x) => x.image).length } : {}) }));
  const link = ask.link, rows = !writing && listed(choices, !!ask.recommended);
  const pics = step ? askPictures(ask) : [];
  const pictures = usePictures(pics, step ? media : undefined);
  const takes = !writing && !sending;
  useEffect(() => {
    keys?.(takes ? (n: number) => {
      const o = ask.options[n];
      if (o) send(o.reply);
    } : null);
  });
  useEffect(() => () => keys?.(null), []);
  const context = <AskContext context={ask.context} summary={ask.summary} />;
  const acts = ask.other || link ? (
    <div className="cap-card-acts">
      {ask.other ? <CardButton kind="ghost" label={t('agents.card.otherButton')} card={card} onPress={() => setOpened(true)} /> : null}
      {link ? <button type="button" className="btn cap-card-btn ghost cap-card-link" onClick={() => openExternal(link.url)}>{link.label}{externalIcon}</button> : null}
    </div>
  ) : null;
  const stepPics = step && media && pics.length ? (
    <>
      {own ? (
        <button type="button" className="cap-card-hero" title={pictures.urls[0] === null ? picLabel(t, pics[0]!, null) : pics[0]!.alt} aria-label={picLabel(t, pics[0]!, pictures.urls[0])} disabled={!pictures.urls[0]} aria-busy={pictures.urls[0] === undefined || undefined} style={pics[0]!.region && pictures.shape[0] ? { aspectRatio: String(pictures.shape[0]) } : undefined} onClick={() => pictures.open(0)}>
          <PicImage pic={pics[0]!} i={0} pictures={pictures} />
        </button>
      ) : null}
      {own > 1 || (!rows && pics.length > own) ? (
        <div className="cap-card-pics">{pics.map((p, i) => (i === 0 && own) || (i >= own && rows) ? null : <Thumb key={i} pic={p} i={i} pictures={pictures} />)}</div>
      ) : null}
    </>
  ) : null;
  return (
    <>
      {step ? (ask.context ? <Markdown className="cap-card-ctx cap-step-ctx" text={ask.context} /> : ask.summary ? <p className="cap-card-sum open">{ask.summary}</p> : null) : null}
      {step ? stepPics : media ? <CardPictures ask={ask} media={media} /> : null}
      {ask.watching ? <p className="cap-card-watch">{watchIcon}<span>{ask.watching}</span></p> : null}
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
      ) : rows ? (
        <>
          <Choices choices={choices} recommended={!!ask.recommended} busy={sending ? card.label ?? null : null} disabled={sending} onPick={(c) => send(c.reply)} {...(step && media ? { pictures, pics } : {})} />
          {step ? null : context}
          {acts}
        </>
      ) : (
        <div className="cap-card-acts">
          {lead ? <CardButton kind="lead" label={lead.label} card={card} onPress={() => send(lead.reply)} /> : null}
          {rest.map((o) => <CardButton key={o.label} label={o.label} card={card} onPress={() => send(o.reply)} />)}
          {ask.other ? <CardButton kind="ghost" label={t('agents.card.otherButton')} card={card} onPress={() => setOpened(true)} /> : null}
          {link ? <button type="button" className={'btn cap-card-btn cap-card-link' + (lead ? ' ghost' : '')} onClick={() => openExternal(link.url)}>{link.label}{externalIcon}</button> : null}
        </div>
      )}
      {rows || step ? null : context}
      {reply.error ? <CardError error={reply.error} onRetry={reply.again} /> : null}
    </>
  );
}

/** A decision's state on its card: what askCard says, kept waiting on you while you're writing in its Other… field, so the field never goes away under you, and what that field holds. */
function useAskState(ask: AskRow, sends: readonly CardSend[], draft: string): { card: CardState; text: string } {
  const { drafts } = useCardHost();
  const text = useDraft(drafts, draft).text;
  const derived = askCard(ask, sends);
  return { card: live(derived.phase) || !writingIn(drafts, draft) ? derived : { phase: 'idle' }, text };
}

/**
 * A decision under the Captain's message, drawn as a card like the ship request: what it asks, then its options (one per
 * row with what each does on one line, the whole of it on hover, or buttons), then its context folded to two lines with a
 * quiet More, the options the lead in the yoji pink and the rest on the quiet surface, with a quiet Other… when
 * the Captain allows a written answer. A press sends that option's reply through the Captain outbox; the card settles
 * to two quiet lines: the choice, then its title under it, muted when the choice turned it down, with the reply in the
 * tooltip. With `media`, the Captain's pictures (CardPictures) sit between the summary and the options.
 *
 * What you write under Other… is the card's draft (`draft`, cardDrafts): it outlives a relaunch, the card opens on it
 * again, and it clears when you send it. While you're writing in it, the card stays open even if something else settles
 * it (the Captain closes or re-asks it), so the field never goes away under you.
 */
export function AskCard({ ask, sends, answer, retry, at, onToggle, media, draft }: { ask: AskRow; sends: readonly CardSend[]; answer: (text: string) => Promise<unknown>; retry: (key: string) => void; at?: number; onToggle?: () => void; media?: CardMedia; draft: string }): ReactElement {
  const { t } = useCardHost();
  const { card, text } = useAskState(ask, sends, draft);
  const settle = useSettle(card.phase);
  const fold = useFold(settle, onToggle);
  const reply = useAnswer(answer, retry, card);
  if (!live(card.phase)) return decided({ t, settle, card, title: ask.title, fold, at, details: <AskDetails ask={ask} card={card} /> });
  return (
    <div ref={settle} className="cap-card" role="group" aria-label={t('agents.card.decisionLabel', { title: ask.title })} aria-busy={card.phase === 'sending'}>
      <div className="cap-card-kind">{choiceIcon}{t(ask.task ? 'agents.card.task' : 'agents.card.decision')}</div>
      <p className="cap-card-t">{ask.title}</p>
      <AskBody ask={ask} card={card} reply={reply} media={media} draft={draft} text={text} />
    </div>
  );
}

/**
 * One step of a grouped card: its line (its number, or a check once decided, then its name and, decided, what you
 * chose), and under it while it's open what it asks (AskBody, as a step), or, decided, its details and who decided it
 * and when. A click on the line opens or closes it.
 */
function AskStep({ ask, n, open, sends, answer, retry, at, media, draft, onLine, onPick, keys }: { ask: AskRow; n: number; open: boolean; sends: readonly CardSend[]; answer: (text: string) => Promise<unknown>; retry: (key: string) => void; at?: number; media?: CardMedia; draft: string; onLine: () => void; onPick: () => void; keys: (pick: ((n: number) => void) | null) => void }): ReactElement {
  const { t } = useCardHost();
  const { card, text } = useAskState(ask, sends, draft);
  const reply = useAnswer(answer, retry, card);
  const waits = live(card.phase), body = useId();
  return (
    <div className={`cap-step ${card.phase}${open ? ' open' : ''}${waits ? '' : ' done'}`} role="group" aria-label={t('agents.card.decisionLabel', { title: ask.title })} aria-busy={card.phase === 'sending'}>
      <button type="button" className="cap-step-line" aria-expanded={open} aria-controls={open ? body : undefined} title={!waits && card.reply ? t('agents.card.sentReply', { reply: card.reply }) : undefined} onClick={onLine}>
        <span className="cap-step-mark" aria-hidden="true">{waits ? n : card.phase === 'denied' ? crossIcon : checkIcon}</span>
        <span className="cap-step-name">{stepName(ask)}</span>
        {waits ? null : <span className="cap-step-word">{decidedWord(card)}</span>}
        <span className="cap-step-chev" aria-hidden="true">{chevronIcon}</span>
      </button>
      {open ? (
        <div id={body} className="cap-step-body">
          {ask.step && ask.step !== ask.title ? <p className="cap-card-t">{ask.title}</p> : null}
          {waits ? <AskBody ask={ask} card={card} reply={reply} media={media} draft={draft} text={text} step onPick={onPick} keys={keys} /> : <div className="cap-step-more"><AskDetails ask={ask} card={card} /><p className="cap-card-by">{decidedBy(card, at, Date.now())}</p></div>}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Two or more decisions from one message asked as one card, a step each in marker order, so each decision's context and
 * pictures sit right above its options: the card's kind and how many are answered, then each step's line, with the
 * current one open (openStep). A pick sends that option's reply as a card of its own would, and once it has gone out
 * the step folds to its line (a check, its name and what you chose) and the next step that waits on you opens, scrolled
 * into view when it isn't. A click on any line opens it (a decided one shows what you chose) and a second click closes
 * it; once all are decided the card is just their lines. With focus in the card, 1 to 6 pick the open step's option
 * and ← → move between the steps.
 */
export function AskGroup({ asks, sends, answer, retry, at, onToggle, media, draft }: { asks: readonly AskRow[]; sends: readonly CardSend[]; answer: (key: string) => (text: string) => Promise<unknown>; retry: (key: string) => void; at?: (ask: AskRow) => number | undefined; onToggle?: () => void; media?: CardMedia; draft: (key: string) => string }): ReactElement {
  const { t, drafts } = useCardHost();
  const waits = asks.map((a) => live(askCard(a, sends).phase) || writingIn(drafts, draft(a.key)));
  const [pin, setPin] = useState<number | null>(null);
  const [last, setLast] = useState(0);
  const open = openStep(waits, pin, last), done = waits.filter((w) => !w).length;
  const root = useRef<HTMLDivElement>(null);
  const picks = useRef<Record<number, ((n: number) => void) | null>>({});
  const follow = useRef(false), shown = useRef(open);
  useLayoutEffect(() => {
    if (shown.current === open) return;
    shown.current = open;
    if (!follow.current || open < 0) return;
    follow.current = false;
    const step = root.current?.querySelectorAll<HTMLElement>(':scope > .cap-step')[open], chat = root.current?.closest<HTMLElement>('.ag-doc');
    if (!step || !chat) return;
    const top = step.getBoundingClientRect().top - chat.getBoundingClientRect().top;
    if (top < 0 || top + step.offsetHeight > chat.clientHeight) chat.scrollTo({ top: chat.scrollTop + top - 12, behavior: reduced() ? 'auto' : 'smooth' });
  });
  const show = (i: number | null) => {
    setPin(i);
    onToggle?.();
  };
  const line = (i: number) => (i !== open ? show(i) : pin !== null ? show(null) : undefined);
  return (
    <div ref={root} tabIndex={-1} className="cap-card cap-group" role="group" aria-label={t('agents.card.decisions', { count: asks.length })} onKeyDown={(e) => {
      if ((e.target as Element).closest('textarea,input') || e.metaKey || e.ctrlKey || e.altKey) return;
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (step) {
        e.preventDefault();
        show(Math.min(asks.length - 1, Math.max(0, (open < 0 ? (step > 0 ? -1 : asks.length) : open) + step)));
      } else if (/^[1-9]$/.test(e.key) && open >= 0 && picks.current[open]) {
        e.preventDefault();
        picks.current[open]!(Number(e.key) - 1);
      }
    }}>
      <div className="cap-group-head"><div className="cap-card-kind">{choiceIcon}<span>{t('agents.card.decisions', { count: asks.length })}</span><span className="cap-group-count">{done === asks.length ? t('agents.card.allAnswered') : t('agents.card.answeredOf', { done, count: asks.length })}</span></div></div>
      {asks.map((a, i) => (
        <AskStep key={a.key} ask={a} n={i + 1} open={i === open} sends={sends} answer={answer(a.key)} retry={retry} at={at?.(a)} media={media} draft={draft(a.key)} keys={(pick) => void (picks.current[i] = pick)} onLine={() => line(i)} onPick={() => {
          setPin(null);
          setLast(i);
          follow.current = true;
          root.current?.focus({ preventScroll: true });
        }} />
      ))}
    </div>
  );
}

const keyIcon = (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="4" cy="7.8" r="2.2" /><path d="M5.6 6.2 10.2 1.6M8.4 3.4l1.3 1.3M7.2 4.6l1 1" />
  </svg>
);

/**
 * A value request under the agent's message: what it's for, the variable name in mono, a masked field (and Generate,
 * when the agent asks for a new random value, which the main process makes so the window never holds it), and where the
 * value will go, each on a quiet line: the build's secret store, with where in it, and a route token, of which only the
 * SHA-256 leaves the Mac. Save hands the value to the main process (`host.values`) and clears the field whatever comes
 * back; once it's placed, the card sends "set on <ref>" naming where it went, never the value. Not now sends "no on <ref>".
 * The field is never a draft, so nothing you type in it is kept anywhere. On a device without `host.values` the card says
 * to finish on the Mac.
 */
export function ValueCard({ row, sends, answer, retry, at, onToggle }: { row: ValueRow; sends: readonly CardSend[]; answer: (text: string) => Promise<unknown>; retry: (key: string) => void; at?: number; onToggle?: () => void }): ReactElement {
  const host = useCardHost(), { t, errorText } = host, vault = host.values;
  const card = valueCardState(row, sends);
  const settle = useSettle(card.phase);
  const fold = useFold(settle, onToggle);
  const reply = useAnswer(answer, retry, card);
  const [value, setValue] = useState('');
  const [generated, setGenerated] = useState(false);
  const [targets, setTargets] = useState<ValueTargets | null>(null);
  const [editing, setEditing] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'save' | 'signIn' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const open = live(card.phase);
  useEffect(() => {
    if (!vault || !open) return;
    let alive = true;
    vault.targets().then((x) => alive && setTargets(x), () => alive && setTargets({ store: null, routes: false }));
    return () => void (alive = false);
  }, [vault, open]);
  const forget = () => {
    setValue('');
    setGenerated(false);
    if (field.current) field.current.value = '';
  };
  if (!open) return decided({ t, settle, card, title: row.title, fold, at, details: <>{row.summary ? <p>{row.summary}</p> : null}<p className="cap-card-meta"><span className="cap-value-name">{row.name}</span></p></> });
  const store = targets?.store ?? null, storeReady = !row.store || (!!store && !!store.where);
  const routeReady = !row.route || !!targets?.routes;
  const ready = !!vault && !!targets && storeReady && routeReady && (generated || !!value) && !busy && card.phase !== 'sending';
  const save = async () => {
    if (!vault || !ready) return;
    setBusy('save');
    setError(null);
    const input: ValueInput = { name: row.name, store: row.store, ...(row.route ? { route: row.route } : {}), ...(generated ? { generate: true } : { value }) };
    forget();
    try {
      const r = await vault.save(input);
      if (r.error) {
        const partly = [r.placed.store ? t('agents.value.savedTo', { where: r.placed.store }) : '', r.placed.route ? t('agents.value.routeSet', { route: r.placed.route }) : ''].filter(Boolean).join(' ');
        setError(partly ? `${r.error} ${partly}` : r.error);
      } else reply.send(valueReply(row, r.placed));
      if (store && !store.signedIn) setTargets(await vault.targets());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const editStore = () => {
    setFields(Object.fromEntries((store?.fields ?? []).map((f) => [f.key, f.value])));
    setEditing(true);
  };
  const saveStore = async () => {
    if (!vault) return;
    setTargets(await vault.configure(fields));
    setEditing(false);
  };
  const signIn = async () => {
    if (!vault) return;
    setBusy('signIn');
    setError(null);
    const failed = await vault.signIn().catch((e: unknown) => errorText(e));
    if (failed) setError(failed);
    setTargets(await vault.targets().catch(() => targets));
    setBusy(null);
  };
  const storeLine = !row.store ? null : !store ? (
    <li className="off">{t('agents.value.noStore')}</li>
  ) : (
    <li className={store.where ? undefined : 'off'}>
      <span className="cap-card-pick" aria-hidden="true">{checkIcon}</span>
      <span className="cap-value-to">{store.where ? t('agents.value.saveTo', { store: store.name, where: store.where }) : t('agents.value.chooseWhere', { store: store.name })}</span>
      {!editing ? <button type="button" className="cap-card-more-btn" onClick={editStore}>{t('agents.value.change')}</button> : null}
      {!store.signedIn ? <button type="button" className="cap-card-more-btn" disabled={busy !== null} aria-busy={busy === 'signIn' || undefined} onClick={() => void signIn()}>{t('agents.value.signIn', { store: store.name })}</button> : null}
    </li>
  );
  return (
    <div ref={settle} className="cap-card cap-value" role="group" aria-label={t('agents.value.label', { title: row.title })} aria-busy={busy !== null || card.phase === 'sending'}>
      <div className="cap-card-kind">{keyIcon}{t('agents.value.kind')}</div>
      <p className="cap-card-t">{row.title}</p>
      {row.summary ? <CardSummary text={row.summary} /> : null}
      <p className="cap-card-meta"><span className="cap-value-name" title={t('agents.value.nameTitle')}>{row.name}</span></p>
      {!vault ? (
        <p className="cap-value-note">{t('agents.value.onMac')}</p>
      ) : (
        <>
          <div className="cap-value-in">
            {generated ? (
              <span className="cap-value-made" role="status">{t('agents.value.generated')}</span>
            ) : (
              <input ref={field} type="password" className="cap-value-field" value={value} autoComplete="off" spellCheck={false} autoCorrect="off" autoCapitalize="off" maxLength={16384} placeholder={t('agents.value.placeholder')} aria-label={t('agents.value.fieldLabel', { name: row.name })} disabled={busy !== null} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.preventDefault(), void save());
                if (e.key === 'Escape') forget();
              }} />
            )}
            {row.generate ? <button type="button" className="btn cap-card-btn ghost" disabled={busy !== null} onClick={() => (generated ? forget() : (forget(), setGenerated(true)))}>{t(generated ? 'agents.value.clear' : 'agents.value.generate')}</button> : null}
          </div>
          <ul className="cap-value-dest" aria-label={t('agents.value.where')}>
            {storeLine}
            {row.route ? <li className={targets && !targets.routes ? 'off' : undefined}><span className="cap-card-pick" aria-hidden="true">{checkIcon}</span><span className="cap-value-to">{t('agents.value.routeTo', { route: row.route })}</span></li> : null}
          </ul>
          {editing && store ? (
            <div className="cap-value-cfg">
              {store.fields.map((f) => (
                <label key={f.key}><span>{f.label}</span><input type="text" value={fields[f.key] ?? ''} placeholder={f.placeholder} spellCheck={false} onChange={(e) => setFields({ ...fields, [f.key]: e.target.value })} /></label>
              ))}
              <div className="cap-card-acts">
                <button type="button" className="btn cap-card-btn" onClick={() => void saveStore()}>{t('agents.value.saveSettings')}</button>
                <button type="button" className="btn cap-card-btn ghost" onClick={() => setEditing(false)}>{t('agents.card.dismiss')}</button>
              </div>
            </div>
          ) : null}
          <p className="cap-value-note">{t('agents.value.private')}</p>
        </>
      )}
      <div className="cap-card-acts">
        {vault ? (
          <button type="button" className="btn cap-card-btn pri" disabled={!ready} aria-busy={busy === 'save' || undefined} onClick={() => void save()}>
            {busy === 'save' ? <span className="cap-card-spin" aria-hidden="true" /> : null}
            <span>{t('agents.value.save')}</span>
          </button>
        ) : null}
        <CardButton label="Not now" text={t('agents.value.notNow')} card={card} onPress={() => reply.send(valueDecline(row))} />
      </div>
      {error ? <div className="cap-card-err" role="alert"><span>{error}</span></div> : null}
      {reply.error ? <CardError error={reply.error} onRetry={reply.again} /> : null}
    </div>
  );
}
