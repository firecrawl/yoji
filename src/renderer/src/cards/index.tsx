// The ship, decision and form cards a chat draws under an agent's message, with no app runtime behind them: everything
// they need from the app that hosts them (opening a link, wording an error, the draft store, Markdown, the language)
// comes through CardHost, and each has a default, so they also render on their own. Captains.tsx wires yoji's own.
// Their look is cards.css, which the host imports itself, after its own sheets, so its cascade decides where it lands.
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentType, type CSSProperties, type ReactElement, type ReactNode, type RefObject } from 'react';
import { answersInYoji, FORM_COPY, formNote, type CapyForm, type DecisionOption } from '../../../shared/captains';
import { shipRef, shipReply, type ShipRow } from '../../../shared/ship';
import { askOtherReply, askPictures, type AskOption, type AskRow } from '../../../shared/ask';
import { askCard, cardNote, decidedBy, decidedWord, live, shipCard, type CardPhase, type CardSend, type CardState } from '../../../shared/cards';
import { DUR, EASE, easeCss, MORPH_CSS, MORPH_MS, SLIDE_CSS, SLIDE_MS } from '../../../shared/motion';
import { pictureLink } from '../../../shared/captainMedia';
import { nearBottom } from '../../../shared/chatScroll';
import { Drafts, useDraft } from '../../../shared/drafts';
import type { Translate } from '../../../shared/i18n';
import { useT } from '../../../shared/i18n/react';
import type { IntegrationsSource } from '../../../shared/integrations';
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
 * repo#number and head commit in mono, then Approve in solid pink and Deny on the quiet surface. A press sends the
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

/**
 * A decision's pictures as rounded-square thumbnails, like photos in Messages: the card's own, then each option's with
 * the option's name under it, each as wide as its shape allows, from square to two and a half times the thumbnail
 * height (the CSS reads its shape from --shape), so a wide screenshot keeps most of itself. A click opens the lightbox on that picture and pages through the ones that loaded (Esc
 * closes it, the arrow keys move). A picture that can't load (a drive file the Captain didn't attach, a dead link) shows
 * its alt text instead, and the card works as before.
 */
function CardPictures({ ask, media }: { ask: AskRow; media: CardMedia }): ReactElement | null {
  const { t } = useCardHost();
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
export function AskCard({ ask, sends, answer, retry, at, onToggle, media, draft }: { ask: AskRow; sends: readonly CardSend[]; answer: (text: string) => Promise<unknown>; retry: (key: string) => void; at?: number; onToggle?: () => void; media?: CardMedia; draft: string }): ReactElement {
  const { t, drafts } = useCardHost();
  const text = useDraft(drafts, draft).text;
  const setText = (v: string) => drafts.set(draft, 'text', v);
  const [opened, setOpened] = useState(false);
  const derived = askCard(ask, sends);
  const card: CardState = live(derived.phase) || !writingIn(drafts, draft) ? derived : { phase: 'idle' };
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
    return decided({ t, settle, card, title: ask.title, fold, at, details: (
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
