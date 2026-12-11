// The task page's Activity: the task's changes and comments as one timeline (src/shared/taskActivity.ts). A change is a
// quiet line (who, what, how long ago) on a thin connector that brightens under the pointer; a comment is a card with
// its replies and a reply box. The comment box under the timeline, like each reply box, takes images and PDFs by the
// paperclip, a paste or a drop, uploaded as a chat's are (uploads.tsx). Until the task's Activity has loaded the section
// is only its heading, so the timeline and the comment box appear where they stay rather than the box drawing first and
// moving down; a task about to open loads it ahead (taskWarmup.ts).
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { rich } from '../../shared/i18n/rich';
import { useT } from '../../shared/i18n/react';
import { activityAgo, activityTimeline, eventPhrase, foldRuns, type ActivityActor, type ActivityComment, type ActivityEvent } from '../../shared/taskActivity';
import { formatDate, isHour24 } from '../../shared/time';
import { storedFiles, UPLOAD_ACCEPT, UPLOAD_MAX } from '../../shared/uploads';
import type { Status, Task } from '../../shared/types';
import { openMenu } from './actions';
import { AgentMark } from './AgentMark';
import { SentFiles } from './attachFiles';
import { useNow } from './agentsUi';
import { errorText, getClient, useModel } from './data';
import { I, Logo, OwnerFace, PrioIcon, ProjectIcon, StatusIcon } from './icons';
import { clipIcon, Lightbox, sendIcon, type Shown } from './Inbox';
import { useIntegrationsSource } from './integrationsData';
import { useFileDropTarget, usePastedFiles } from './paneDrop';
import { ProfileFace } from './ProfileFace';
import { toast, useUI } from './store';
import { cachedActivity, keepActivity, type ActivityData } from './taskWarmup';
import { UploadChips, useUploads } from './uploads';
import './TaskActivity.css';

/** The exact time an entry happened, for its hover. */
const exact = (at: number): string => formatDate(new Date(at), { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: !isHour24() });

function ActorFace({ actor, size = 18 }: { actor?: ActivityActor; size?: number }): ReactElement {
  if (actor === 'agent') return <span className="tl-face mark" style={{ width: size, height: size }}><AgentMark size={size - 4} /></span>;
  if (actor === 'yoji' || !actor) return <span className="tl-face mark" style={{ width: size, height: size }}><Logo size={size - 6} /></span>;
  return <span className="tl-face" style={{ width: size, height: size }}><ProfileFace className="tl-me" /></span>;
}

/** The icon beside a change: its new value where it has one (the status, priority, owner, project), else its kind. */
function EventIcon({ e }: { e: ActivityEvent }): ReactElement {
  const m = useModel();
  switch (e.kind) {
    case 'created':
      return <ActorFace actor={e.actor} />;
    case 'status':
      return <StatusIcon s={(e.to ?? 'todo') as Status} />;
    case 'priority':
      return <PrioIcon p={Number(e.to ?? 0)} />;
    case 'owner':
      return e.to ? <OwnerFace o={{ name: e.to }} size={16} /> : I.user;
    case 'due':
      return e.to ? I.cal : I.calX;
    case 'project': {
      const p = m.project(e.to ?? e.from);
      return <ProjectIcon c={p?.color} icon={p?.icon} />;
    }
    case 'link':
      return I.link;
    case 'labels':
      return I.hash;
    case 'subtaskDone':
      return <StatusIcon s="done" />;
    case 'subtaskReopened':
      return <StatusIcon s="todo" />;
    case 'subtaskAdded':
      return I.plus;
    case 'subtaskRemoved':
      return I.x;
    default:
      return I.pencil;
  }
}

function useWho(): (actor: ActivityActor | undefined) => string {
  const t = useT(), name = useUI().profile.name.trim();
  return (actor) => (actor === 'agent' ? 'yoji Agent' : actor === 'yoji' ? 'yoji' : name || t('tasks.activity.you'));
}

function When({ at, now }: { at: number; now: number }): ReactElement {
  const t = useT();
  return (
    <span className="tl-when" title={exact(at)}>
      <i aria-hidden="true">·</i>
      <time dateTime={new Date(at).toISOString()}>{activityAgo(at, now, t)}</time>
    </span>
  );
}

function EventRow({ e, now }: { e: ActivityEvent; now: number }): ReactElement {
  const t = useT(), m = useModel(), who = useWho();
  const { key, vars } = eventPhrase(e, t, (id) => m.project(id)?.name);
  const nodes: Record<string, ReactNode> = { who: <b className="tl-who">{who(e.actor)}</b> };
  for (const [k, v] of Object.entries(vars)) if (k !== 'count') nodes[k] = <span className="tl-val">{v}</span>;
  return (
    <li className="tl-row tl-ev">
      <span className="tl-ic" aria-hidden="true"><EventIcon e={e} /></span>
      <span className="tl-text">
        {rich(t(key, typeof vars.count === 'number' ? { count: vars.count } : undefined), nodes)}
        <When at={e.at} now={now} />
      </span>
    </li>
  );
}

/** One comment or reply in a thread's card: a small face, the name, how long ago, the text and its files. Its … menu edits or deletes it. */
function CommentBlock({ c, now, onShow }: { c: ActivityComment; now: number; onShow: (s: Shown) => void }): ReactElement {
  const t = useT(), who = useWho();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(c.text);
  const save = async () => {
    const text = draft.trim();
    setEditing(false);
    if (text === c.text) return;
    try {
      await getClient()!.mutation(api.taskActivity.editComment, { id: c.id, text });
    } catch (err) {
      toast(errorText(err), false, 'error');
    }
  };
  const remove = async () => {
    try {
      await getClient()!.mutation(api.taskActivity.removeComment, { id: c.id });
      toast(t('tasks.activity.deleted'));
    } catch (err) {
      toast(errorText(err), false, 'error');
    }
  };
  return (
    <div className="tl-post">
      <div className="tl-post-head">
        <ActorFace actor="you" size={20} />
        <b className="tl-name">{who('you')}</b>
        <span className="tl-ago" title={c.editedAt ? `${exact(c.at)} · ${t('tasks.activity.edited')} ${exact(c.editedAt)}` : exact(c.at)}>
          <time dateTime={new Date(c.at).toISOString()}>{activityAgo(c.at, now, t)}</time>
          {c.editedAt ? <span className="tl-edited">{t('tasks.activity.edited')}</span> : null}
        </span>
        <span className="sp" />
        <button
          type="button"
          className="tp-ib tl-more"
          aria-label={t('tasks.activity.actions')}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            openMenu({
              placeholder: t('tasks.activity.actions'),
              anchor: { left: r.right - 200, top: r.bottom + 4 },
              width: 200,
              items: (q) => [
                { label: t('tasks.activity.edit'), icon: I.pencil, run: () => (setDraft(c.text), setEditing(true)) },
                { label: t('tasks.activity.delete'), icon: I.x, run: () => void remove() },
              ].filter((x) => x.label.toLowerCase().includes(q.toLowerCase())),
            });
          }}
        >
          {I.dots}
        </button>
      </div>
      {editing ? (
        <div className="tl-edit">
          <textarea
            autoFocus
            dir="auto"
            rows={1}
            aria-label={t('tasks.activity.edit')}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') setEditing(false);
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void save();
              }
            }}
          />
          <div className="tl-edit-row">
            <button type="button" className="btn ghost" onClick={() => setEditing(false)}>{t('tasks.activity.cancel')}</button>
            <button type="button" className="btn pri" onClick={() => void save()}>{t('tasks.activity.save')}</button>
          </div>
        </div>
      ) : c.text ? (
        <p className="tl-body" dir="auto">{c.text}</p>
      ) : null}
      {c.files.length ? <SentFiles files={c.files} onShow={onShow} start /> : null}
    </div>
  );
}

/**
 * A box that leaves a comment, or with `parent` a reply in that comment's thread: text, attachments (paperclip, paste,
 * drop) and a round send. Enter sends, Shift-Enter starts a new line. A reply box is one row inside its thread's card.
 */
function CommentBox({ task, parent }: { task: Task; parent?: string }): ReactElement {
  const t = useT();
  const source = useIntegrationsSource(), ups = useUploads('plain', source, parent ? `reply:${parent}` : `comment:${task._id}`);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null), picker = useRef<HTMLInputElement>(null);
  const attach = (files: FileList | File[]) => ups.add(files);
  const drop = useFileDropTarget(box, attach);
  usePastedFiles(() => box.current, attach, false);
  const busy = ups.list.some((u) => !u.fileId && !u.error);
  const canSend = !sending && (!!text.trim() || ups.list.some((u) => u.fileId)) && !busy;
  const send = async () => {
    if (busy) return void toast(t('tasks.activity.waitUploads'), false, 'error');
    if (!canSend) return;
    setSending(true);
    try {
      const files = storedFiles(ups.list).map((f) => ({ storageId: f.storageId as Id<'_storage'>, name: f.name }));
      await getClient()!.mutation(api.taskActivity.comment, { task: task._id, text, files, parent });
      setText('');
      ups.set([]);
    } catch (err) {
      toast(errorText(err), false, 'error');
    }
    setSending(false);
    input.current?.focus();
  };
  const label = parent ? t('tasks.activity.replyPlaceholder') : t('tasks.activity.placeholder');
  const tools = (
    <div className="tl-box-tools">
      <button type="button" className="tl-clip" aria-label={t('tasks.activity.attach')} title={t('tasks.activity.attach')} disabled={ups.list.length >= UPLOAD_MAX} onClick={(e) => (e.stopPropagation(), picker.current?.click())}>
        {clipIcon}
      </button>
      <button type="button" className="tl-send" aria-label={parent ? t('tasks.activity.reply') : t('tasks.activity.send')} title={busy ? t('tasks.activity.waitUploads') : parent ? t('tasks.activity.reply') : t('tasks.activity.send')} disabled={!canSend} onClick={(e) => (e.stopPropagation(), void send())}>
        {sendIcon}
      </button>
    </div>
  );
  return (
    <div ref={box} className={`tl-box ${parent ? 'reply' : 'main'}${drop ? ' file-drop' : ''}`} onClick={() => input.current?.focus()}>
      <UploadChips up={ups} disabled={sending} />
      <div className="tl-box-row">
        {parent ? <ActorFace actor="you" size={20} /> : null}
        <textarea
          ref={input}
          dir="auto"
          rows={parent ? 1 : 2}
          aria-label={label}
          placeholder={label}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            if (!e.clipboardData.files.length) return;
            e.preventDefault();
            attach(e.clipboardData.files);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            void send();
          }}
        />
        {parent ? tools : null}
      </div>
      {parent ? null : tools}
      <input ref={picker} type="file" multiple hidden accept={UPLOAD_ACCEPT.plain} onChange={(e) => (e.target.files && attach(e.target.files), (e.target.value = ''))} />
    </div>
  );
}

/** A comment and its replies as one card, with the reply box at its foot under a hairline. */
function Thread({ task, c, replies, now, onShow }: { task: Task; c: ActivityComment; replies: ActivityComment[]; now: number; onShow: (s: Shown) => void }): ReactElement {
  return (
    <li className="tl-cm">
      <div className="tl-card">
        <CommentBlock c={c} now={now} onShow={onShow} />
        {replies.map((r) => <CommentBlock key={r.id} c={r} now={now} onShow={onShow} />)}
        <CommentBox task={task} parent={c.id} />
      </div>
    </li>
  );
}

/**
 * The task's Activity, from the first render when this window has it (the query is live, the task was warmed before it
 * opened, or it was open before), then live.
 */
function useActivity(task: string): { data?: ActivityData; error?: string } {
  const [state, setState] = useState<{ data?: ActivityData; error?: string }>(() => {
    const data = cachedActivity(task);
    return data ? { data } : {};
  });
  const client = getClient();
  useEffect(() => {
    if (!client) return;
    const watch = client.watchQuery(api.taskActivity.list, { task });
    const read = () => {
      try {
        const data = watch.localQueryResult();
        if (data === undefined) return;
        keepActivity(task, data);
        setState((s) => (s.data === data ? s : { data }));
      } catch (e) {
        setState({ error: errorText(e) });
      }
    };
    read();
    return watch.onUpdate(read);
  }, [task, client]);
  return state;
}

export function TaskActivity({ task }: { task: Task }): ReactElement {
  const t = useT(), now = useNow();
  const live = useActivity(task._id);
  const [open, setOpen] = useState(false);
  const [viewing, setViewing] = useState<Shown | null>(null);
  const all = live.data ? activityTimeline(live.data.events, live.data.comments, task) : [];
  const items = foldRuns(all, open), folds = open && foldRuns(all, false).some((x) => x.type === 'fold');
  return (
    <section className="tl-sec" aria-label={t('tasks.activity.heading')}>
      <h2 className="tl-h">{t('tasks.activity.heading')}</h2>
      {!live.data && !live.error ? null : live.error ? <p className="tl-note">{t('tasks.activity.unavailable')}</p> : (
        <ol className="tl-list">
          {items.map((x) =>
            x.type === 'event' ? <EventRow key={x.key} e={x.event} now={now} /> : x.type === 'comment' ? <Thread key={x.key} task={task} c={x.comment} replies={x.replies} now={now} onShow={setViewing} /> : (
              <li key={x.key} className="tl-row tl-ev tl-fold">
                <span className="tl-ic" aria-hidden="true"><span className="tl-dots" /></span>
                <button type="button" className="tl-more-btn" onClick={() => setOpen(true)}>{t('tasks.activity.more', { count: x.events.length })}</button>
              </li>
            ),
          )}
          {folds ? (
            <li className="tl-row tl-ev tl-fold">
              <span className="tl-ic" aria-hidden="true" />
              <button type="button" className="tl-more-btn" onClick={() => setOpen(false)}>{t('tasks.activity.fewer')}</button>
            </li>
          ) : null}
        </ol>
      )}
      {live.data ? <CommentBox task={task} /> : null}
      {viewing ? <Lightbox images={viewing.images} start={viewing.start} onClose={() => setViewing(null)} /> : null}
    </section>
  );
}
