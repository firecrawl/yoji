// The task page: title, description and subtasks on the left, properties on the right.
import { useEffect, useRef, useState, type ReactElement, type RefObject } from 'react';
import { dkey, longDate, todayKey } from '../../shared/time';
import { dateTone } from '../../shared/rowMeta';
import { idOf, PRIO_KEY, STATUS_KEY, type Task } from '../../shared/types';
import { t as tr, type Key } from '../../shared/i18n';
import { useT } from '../../shared/i18n/react';
import { loadOwners, moveSel, pick, type PickKind } from './actions';
import { act, errorText, getModel, run, uploadImage, useModel } from './data';
import { notesWithFiles } from '../../shared/quickAdd';
import { mediaTypeOf } from '../../shared/uploads';
import { openExternal } from './integrationsData';
import { ClaudeGlyph, Dot, I, OwnerFace, PrioIcon, ProjectIcon, StatusIcon } from './icons';
import { getUI, setUI, toast, useUI } from './store';
import { getTabsState, goBack } from './Tabs';
import { activeRoute } from './tabsModel';
import { flatRows } from '../../shared/tasksModel';
import { Paperclip } from 'lucide-react';
import { leaveTask, openParent, ParentLine, SubtaskPicks, TaskSubtasks } from './TaskSubtasks';
import { taskActivityModule, taskNotesModule } from './editorModules';
import type { Editor } from '@tiptap/react';
import './Documents.css';
import './subtasks.css';
import './TaskPage.css';
import { ChatStrip } from './ChatStrip';
import { warmTask } from './taskWarmup';

/** A text field that edits live but doesn't fight the user while focused. */
function useLiveText(id: string, value: string): [string, (v: string) => void, React.RefObject<HTMLTextAreaElement | null>] {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(value);
  useEffect(() => {
    if (document.activeElement !== ref.current) setText(value);
  }, [id, value]);
  return [text, setText, ref];
}

export { openSubtask } from './TaskSubtasks';

const FROM: Record<string, Key> = { home: 'home.title', tasks: 'tasks.title', cal: 'tasks.place.calendar', inbox: 'tasks.place.inbox', documents: 'tasks.place.documents', document: 'tasks.place.document' };

/** Where the task sits in the list it was opened from (the rows j and k step through), or null when it isn't in that list. */
function usePlace(id: string | undefined): { n: number; total: number } | null {
  const ui = useUI(), m = useModel();
  if (!id || ui.page !== 'task') return null;
  const ids = flatRows(m, ui), i = ids.indexOf(id);
  return i < 0 ? null : { n: i + 1, total: ids.length };
}

function Crumbs({ t: task }: { t?: Task }) {
  const t = useT();
  const m = useModel(), route = activeRoute(getTabsState());
  const from = route.kind === 'task' ? route.from : undefined;
  const project = from?.kind === 'project' ? m.project(from.id) : undefined;
  const place = usePlace(task?._id);
  const parent = task ? m.parentOf(task) : undefined;
  return (
    <div className="vh tp-head">
      <span className="vt crumbs">
        <button className="crumb" onClick={goBack}>
          {project ? <ProjectIcon c={project.color} icon={project.icon} /> : null}
          {project?.name ?? t(FROM[from?.kind ?? 'tasks'] ?? 'tasks.title')}
        </button>
        <span className="crumb-sep">{I.right}</span>
        {task && parent ? (
          <>
            <button className="crumb tp-crumb-parent" onClick={() => openParent(task)}>
              <span className="tp-id">{idOf(parent)}</span>
              <span className="tp-crumb-title">{parent.title}</span>
            </button>
            <span className="crumb-sep">{I.right}</span>
          </>
        ) : null}
        {task ? (
          <span className="crumb-cur tp-cur">
            <span className="tp-id">{idOf(task)}</span>
            <span className="tp-crumb-title">{task.title}</span>
          </span>
        ) : null}
      </span>
      {place && place.total > 1 ? (
        <span className="tp-nav">
          <span className="tp-place">{t('tasks.detail.place', { n: place.n, total: place.total })}</span>
          <button type="button" className="tp-ib tp-step" aria-label={t('tasks.detail.next')} title={`${t('tasks.detail.next')}  J`} disabled={place.n >= place.total} onClick={() => moveSel(1)}>{I.chev}</button>
          <button type="button" className="tp-ib tp-step up" aria-label={t('tasks.detail.previous')} title={`${t('tasks.detail.previous')}  K`} disabled={place.n <= 1} onClick={() => moveSel(-1)}>{I.chev}</button>
        </span>
      ) : null}
    </div>
  );
}

/** Files attached before the description's editor has loaded: uploaded and added at the description's end the way the New task modal adds them. */
function attachToNotes(id: string, files: File[]): void {
  void Promise.all(files.map(async (f) => ({ url: await uploadImage(f), name: f.name, type: mediaTypeOf(f), bytes: f.size }))).then(
    (done) => {
      const cur = getModel().task(id);
      if (cur) void act({ kind: 'updateTask', id, patch: { notes: notesWithFiles(cur.notes, done) } });
    },
    (e: unknown) => toast(tr('tasks.notes.uploadFailed', { error: errorText(e) }), false, 'error'),
  );
}

/** The title field. Typing redraws only the field; the page redraws when the saved title reaches the snapshot. */
function TaskTitle({ task, notes }: { task: Task; notes: RefObject<Editor | null> }) {
  const t = useT();
  const [title, setTitle, titleRef] = useLiveText(task._id, task.title);
  return (
    <textarea
      ref={titleRef}
      className="tp-title"
      aria-label={t('tasks.taskTitle')}
      rows={1}
      spellCheck={false}
      value={title}
      onChange={(e) => {
        const v = e.target.value.replace(/\n/g, ' ');
        setTitle(v);
        void run({ kind: 'updateTask', id: task._id, patch: { title: v } }).catch(() => undefined);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (notes.current) notes.current.commands.focus('start');
        else e.currentTarget.blur();
      }}
    />
  );
}

export function TaskBody({ t: task }: { t: Task }) {
  const t = useT();
  const m = useModel();
  const b = m.sessionOf(task);
  const clip = useRef<HTMLInputElement>(null), notes = useRef<Editor | null>(null);
  const notesModule = taskNotesModule.use(), Notes = notesModule?.Notes, Activity = taskActivityModule.use()?.TaskActivity;
  useEffect(() => void loadOwners().catch(() => undefined), []);
  /** A property opens its card under its pill, for this task (picks of other rows let go). */
  const pk = (kind: PickKind) => () => {
    const picked = getUI().picked;
    setUI({ sel: { kind: 'task', id: task._id }, picked: picked.includes(task._id) ? picked : [] });
    pick(kind);
  };
  const prop = (kind: PickKind) => ({ 'data-prop': kind, 'data-prop-for': task._id });
  const cr = new Date(task.createdAt), project = m.project(task.project);
  const when = b ? (
    <>
      <span>{longDate(b.day)}</span>
      {b.title ? (
        <span className="sub tp-session">
          <Dot c={m.sessionColor(b)} />
          {b.title}
        </span>
      ) : null}
    </>
  ) : task.day || task.due ? <span>{longDate((task.day || task.due)!)}</span> : null;
  const day = b?.day ?? task.day ?? task.due, tone = day && task.status !== 'done' ? dateTone(day, todayKey(), b || task.day ? m.overdue(task) : undefined) : '';
  return (
    <div className="tp-scroll">
      <div className="tp-wrap">
        <div className="tp-main">
          <TaskTitle task={task} notes={notes} />
          <ParentLine task={task} />
          {task.aiDraft === 'claude' ? (
            <div className="tp-ai">
              <ClaudeGlyph />
              {t('tasks.detail.claude')}
            </div>
          ) : null}
          {task.status === 'done' && task.autoClosed ? <div className="tp-ai">{t('tasks.detail.autoClosed')}</div> : null}
          {Notes ? <Notes key={task._id} id={task._id} notes={task.notes} editorRef={notes} /> : (
            <div className="docs-prose tp-notes" aria-label={t('tasks.detail.description')}>
              <p className="is-editor-empty" data-placeholder={t('tasks.detail.descriptionHint')} />
            </div>
          )}
          <div className="tp-tools">
            <input ref={clip} type="file" multiple hidden onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = '';
              if (notes.current && notesModule) notesModule.attachFiles(notes.current, files);
              else if (files.length) attachToNotes(task._id, files);
            }} />
            <button type="button" className="tp-ib tp-clip" aria-label={t('tasks.quick.attach')} title={t('tasks.quick.attach')} onClick={() => clip.current?.click()}>
              <Paperclip size={15} strokeWidth={1.8} />
            </button>
          </div>
          <ChatStrip taskId={task._id} />
          <TaskSubtasks task={task} canAdd={!task.parent} />
          {Activity ? <Activity task={task} /> : null}
        </div>
        <aside className="tp-side" aria-label={t('tasks.detail.properties')}>
          <div className="tp-lab">{t('tasks.detail.properties')}</div>
          <button type="button" className="tp-prop" {...prop('status')} onClick={pk('status')}>
            <StatusIcon s={task.status} />
            {t(STATUS_KEY[task.status])}
          </button>
          <button type="button" className={`tp-prop ${task.priority ? '' : 'dim'}`} {...prop('prio')} onClick={pk('prio')}>
            <PrioIcon p={task.priority} />
            {task.priority ? t(PRIO_KEY[task.priority]) : t('tasks.detail.setPriority')}
          </button>
          <button type="button" className={`tp-prop ${when ? '' : 'dim'} ${tone}`} title={t('tasks.date')} {...prop('when')} onClick={pk('when')}>
            {tone === 'late' ? I.calX : I.cal}
            {when ? <span className="tp-val">{when}</span> : t('tasks.date')}
          </button>
          {task.link ? (
            <div className="tp-link" {...prop('link')}>
              <button type="button" className="tp-prop" title={task.link} onClick={() => openExternal(task.link!)}>
                {I.link}
                <span className="trunc">{task.link.replace(/^https?:\/\//, '')}</span>
              </button>
              <button type="button" className="tp-ib" aria-label={t('tasks.link.edit')} title={t('tasks.link.edit')} onClick={pk('link')}>{I.pencil}</button>
            </div>
          ) : (
            <button type="button" className="tp-prop dim" {...prop('link')} onClick={pk('link')}>
              {I.link}
              {t('tasks.link.add')}
            </button>
          )}
          <button type="button" className={`tp-prop ${task.owner ? '' : 'dim'}`} {...prop('owner')} onClick={pk('owner')} title={`${t('tasks.owner')}  O`}>
            {task.owner ? <OwnerFace o={task.owner} /> : I.user}
            {task.owner?.name ?? t('tasks.detail.setOwner')}
          </button>
          <div className="tp-lab">{t('tasks.detail.labels')}</div>
          <button type="button" className={`tp-prop ${task.tags.length ? 'wrap' : 'dim'}`} {...prop('tags')} onClick={pk('tags')}>
            {task.tags.length ? (
              task.tags.map((k) => (
                <span key={k} className="tp-pill">
                  <Dot c={m.tagColor(k)} />
                  {k}
                </span>
              ))
            ) : (
              <>{I.hash}{t('tasks.detail.addLabel')}</>
            )}
          </button>
          <div className="tp-lab">{t('tasks.project')}</div>
          <button type="button" className={`tp-prop ${project ? '' : 'dim'}`} {...prop('project')} onClick={pk('project')}>
            <ProjectIcon c={project?.color} icon={project?.icon} />
            {project?.name ?? t('tasks.detail.addToProject')}
          </button>
          <div className="tp-lab">{t('tasks.detail.created')}</div>
          <div className="tp-prop static">{longDate(dkey(cr))}</div>
        </aside>
      </div>
    </div>
  );
}

export function Detail(): ReactElement {
  const ui = useUI(), m = useModel(), t = useT();
  const task = m.task(ui.detail);
  useEffect(() => {
    if (!task) return;
    const ids = flatRows(getModel(), getUI()), i = ids.indexOf(task._id);
    for (const id of [...(i < 0 ? [] : [ids[i - 1], ids[i + 1]]), task.parent]) if (id) warmTask(id);
  }, [task?._id]);
  return (
    <section className="view tp">
      <Crumbs t={task} />
      {task ? (
        <>
          <TaskBody key={task._id} t={task} />
          <SubtaskPicks task={task} />
        </>
      ) : (
        <div className="empty-state">
          <b>{t('tasks.detail.gone')}</b>
          <button className="btn" onClick={leaveTask}>
            {t('tasks.back')}
          </button>
        </div>
      )}
    </section>
  );
}
