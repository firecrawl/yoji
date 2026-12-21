// The New task modal, in the app (N) and in the global window (compact). A project breadcrumb, a large title and a
// description, a row of property pills that open the same cards as the task menu, attached files, Create more and Create
// task. Typed words still set properties ("tomorrow p1 #bug"); a pill overrides what the title says.
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { Maximize2, Paperclip } from 'lucide-react';
import { highlight, parseDateOnly, parseQuick } from '../../../shared/parse';
import type { Person } from '../integrationsData';
import type { Model } from '../../../shared/model';
import { dayLabel, longDate, match } from '../../../shared/time';
import { integrationError } from '../integrationsData';
import { PREFIX, PRIO_KEY, STATUS_KEY, STATUSES } from '../../../shared/types';
import type { Key, Translate } from '../../../shared/i18n';
import { useT } from '../../../shared/i18n/react';
import { Rich } from './SettingsLanguage';
import { createTagRow, dateEmpty, dueRows, loadOwners, ownerEmpty, ownerItems, ownerOf, projectEmpty, projectItems, showCreated, STATUS_LETTERS, tagsEmpty } from '../actions';
import { act, getModel, uploadImage, useModel } from '../data';
import { Dot, I, OwnerFace, PrioIcon, ProjectIcon, StatusIcon } from '../icons';
import { bridge } from '../platform';
import { getUI, toast, type MenuItem, type Picker, type QuickDraft } from '../store';
import { keptSubtasks, notesWithFiles, quickAddOperation, resolveQuickAdd, withDraftDate, type QuickAddChoices, type QuickAddValues, type SuggestedSubtask } from '../../../shared/quickAdd';
import { overviewTab } from '../../../shared/tasksModel';
import { newTaskProject, preferredProjectId } from '../../../shared/projects';
import { MAX_FILE_BYTES } from '../../../shared/documentContent';
import { newRequestId } from '../../../shared/newChat';
import { mediaTypeOf, UPLOAD_MAX, type Upload } from '../../../shared/uploads';
import { openFile } from '../attachFiles';
import { useFileDropTarget, usePastedFiles } from '../paneDrop';
import { openTask } from '../Tabs';
import { UploadChips, type Uploads } from '../uploads';
import { inSubmenu, SubmenuCard } from './Submenu';
import { modalIn, modalOut } from './modalMotion';
import './QuickAdd.css';

/** The pills, in order. "when" is the task's one date, shown as its due date. */
type Pill = 'status' | 'priority' | 'owner' | 'project' | 'when' | 'tags';
const PILLS: Pill[] = ['status', 'priority', 'owner', 'project', 'when', 'tags'];
const PILL_NAMES: Record<Pill, Key> = { status: 'tasks.statusLabel', priority: 'tasks.priority', owner: 'tasks.owner', project: 'tasks.project', when: 'tasks.dueDate', tags: 'tasks.tags' };
/** The task menu's letters (S, P, O, ⇧P, ⇧D, L) open the same pill here when the title or description doesn't have the keyboard. */
const PILL_KEYS: Record<string, Pill> = { s: 'status', p: 'priority', o: 'owner', P: 'project', D: 'when', l: 'tags' };

/** People to own a task, once loaded, or why they couldn't be (shown once; the next open tries again). */
let people: Person[] | null = null, peopleError = '';

interface Draft {
  value: QuickAddValues;
  choices: QuickAddChoices;
  text: string;
  model: Model;
  set: (change: QuickAddChoices) => void;
}

/** A pill's card: the task menu's rows for the same property, applied to the draft instead of a task. Letters filter, numbers (1 to 9) pick. */
function pillPicker(kind: Pill, live: { current: Draft }, t: Translate): Picker | undefined {
  const d = () => live.current;
  const typed = (k: 'priority' | 'tags' | 'when'): MenuItem[] => {
    const { choices, text, model } = d(), parsed = parseQuick(text, model);
    const has = k === 'priority' ? !!parsed.priority : k === 'tags' ? parsed.tags.length > 0 : !!(parsed.day || parsed.sessionId || parsed.due);
    return choices[k] !== undefined && has ? [{ label: t('tasks.quick.typedValue'), icon: I.undo, run: () => d().set({ [k]: undefined }) }] : [];
  };
  if (kind === 'status')
    return {
      placeholder: t('tasks.status.change'),
      bare: true,
      numbers: true,
      items: (q) => STATUSES.map(([s], i): MenuItem => ({ label: t(STATUS_KEY[s]), icon: <StatusIcon s={s} />, num: i + 1, letter: STATUS_LETTERS[s], current: d().value.status === s, run: () => d().set({ status: s }) })).filter((o) => match(o.label, q)),
    };
  if (kind === 'priority')
    return {
      placeholder: t('tasks.prio.set'),
      bare: true,
      numbers: true,
      items: (q) => [...PRIO_KEY.map((k, i): MenuItem => ({ label: t(k), icon: <PrioIcon p={i} />, num: i, current: d().value.priority === i, run: () => d().set({ priority: i }) })).filter((o) => match(o.label, q)), ...typed('priority')],
    };
  if (kind === 'owner') {
    if (peopleError) {
      const note = peopleError;
      peopleError = '';
      return { note };
    }
    if (!people) return { note: t('tasks.owner.loading'), ready: loadOwners().then((list) => void (people = list), (e: unknown) => void (peopleError = integrationError(e))) };
    const list = people;
    return { placeholder: t('tasks.owner.set'), empty: ownerEmpty, numbers: true, items: (q) => ownerItems(q, list, !!d().value.owner, (p) => d().value.owner?.id === p.id, (p) => d().set({ owner: ownerOf(p) ?? null })) };
  }
  if (kind === 'project')
    return {
      placeholder: t('tasks.quick.chooseProject'),
      empty: projectEmpty,
      numbers: true,
      items: (q) => projectItems(q, (id) => (d().model.project(d().value.project) ? d().value.project ?? null : null) === id, (project) => d().set({ project })),
    };
  if (kind === 'tags')
    return {
      placeholder: t('tasks.tags.add'),
      empty: tagsEmpty,
      multi: true,
      numbers: true,
      items: (q) => {
        const { value, model } = d();
        const toggle = (k: string) => { const now = d().value.tags; d().set({ tags: now.includes(k) ? now.filter((x) => x !== k) : [...now, k] }); };
        const rows = model.tagNames.filter((k) => match(k, q)).map((k): MenuItem => ({ label: k, icon: <Dot c={model.tagColor(k)} />, checked: value.tags.includes(k), run: () => toggle(k) }));
        return [...rows, ...createTagRow(q, toggle), ...typed('tags')];
      },
    };
  return {
    placeholder: t('tasks.when.subtaskDate'),
    empty: dateEmpty,
    numbers: true,
    calendar: {
      value: () => d().model.session(d().value.sessionId)?.day ?? d().value.day,
      typed: (q) => parseQuick(q, d().model).day || parseDateOnly(q) || null,
      pick: (day) => d().set({ when: { sessionId: null, day, time: null } }),
    },
    items: (q) => {
      const { value, model } = d(), at = (day: string) => d().set({ when: { sessionId: null, day, time: null } });
      const out: MenuItem[] = [];
      const typedDay = q ? parseQuick(q, model).day || parseDateOnly(q) : null;
      if (typedDay) out.push({ label: longDate(typedDay), icon: I.enter, keys: ['↵'], run: () => at(typedDay) });
      out.push(...dueRows(q, model.session(value.sessionId)?.day ?? value.day, at, true, typedDay));
      if ((value.day || value.sessionId) && match(`${t('tasks.dueDate.none')} clear remove none`, q)) out.push({ label: t('tasks.dueDate.none'), icon: I.x, run: () => d().set({ when: { sessionId: null, day: null, time: null } }) });
      return [...out, ...typed('when')];
    },
  };
}

interface PillView {
  on: boolean;
  label: string;
  node: ReactNode;
}

/** What each pill shows: its value with yoji's own icon, or a muted placeholder when unset. */
function pillView(kind: Pill, m: Model, p: QuickAddValues, t: Translate): PillView {
  if (kind === 'status') return { on: true, label: t(STATUS_KEY[p.status]), node: <><StatusIcon s={p.status} />{t(STATUS_KEY[p.status])}</> };
  if (kind === 'priority') return p.priority ? { on: true, label: t(PRIO_KEY[p.priority] ?? PRIO_KEY[0]), node: <><PrioIcon p={p.priority} />{t(PRIO_KEY[p.priority] ?? PRIO_KEY[0])}</> } : { on: false, label: t('tasks.priority'), node: <><PrioIcon p={0} />{t('tasks.priority')}</> };
  if (kind === 'owner') return p.owner ? { on: true, label: p.owner.name, node: <><OwnerFace o={p.owner} />{p.owner.name}</> } : { on: false, label: t('tasks.owner'), node: <>{I.user}{t('tasks.owner')}</> };
  if (kind === 'project') {
    const project = m.project(p.project);
    return project ? { on: true, label: project.name, node: <><ProjectIcon c={project.color} icon={project.icon} />{project.name}</> } : { on: false, label: t('tasks.project'), node: <><ProjectIcon />{t('tasks.project')}</> };
  }
  if (kind === 'tags')
    return p.tags.length
      ? { on: true, label: p.tags.join(', '), node: p.tags.map((k, i) => <Fragment key={k}>{i ? '\u00a0\u00a0' : null}<Dot c={m.tagColor(k)} />{k}</Fragment>) }
      : { on: false, label: t('tasks.tags'), node: <>{I.hash}{t('tasks.tags')}</> };
  const session = m.session(p.sessionId), day = session?.day ?? p.day;
  if (day) return { on: true, label: dayLabel(day), node: <>{I.cal}{dayLabel(day)}</> };
  if (p.sessionId) return { on: true, label: t('tasks.quick.sessionGone'), node: <>{I.cal}{t('tasks.quick.sessionGone')}</> };
  return { on: false, label: t('tasks.date'), node: <>{I.cal}{t('tasks.date')}</> };
}

/** A file attached in the modal, uploaded to Convex storage at once; \`fileId\` is its URL once there. */
interface TaskFiles extends Uploads {
  /** Whether any file is still on its way up. */
  busy: boolean;
  /** The uploaded files, as the description embeds them. */
  done: () => { url: string; name: string; type: string; bytes: number }[];
  clear: () => void;
}

/** The modal's attachments: each uploads as a description's image or file does (files:uploadUrl), with the composer's chips. */
function useTaskFiles(): TaskFiles {
  const t = useT();
  const [list, setList] = useState<Upload[]>([]);
  const blobs = useRef(new Map<string, File>()), previews = useRef(new Map<string, string>());
  const forget = (id: string) => {
    const url = previews.current.get(id);
    if (url) URL.revokeObjectURL(url);
    previews.current.delete(id);
    blobs.current.delete(id);
  };
  useEffect(() => () => [...blobs.current.keys()].forEach(forget), []);
  const patch = (id: string, change: Partial<Upload>) => setList((l) => l.map((u) => (u.id === id ? { ...u, ...change } : u)));
  const start = (id: string) => {
    const file = blobs.current.get(id);
    if (!file) return;
    patch(id, { error: undefined, progress: 0 });
    uploadImage(file).then(
      (url) => blobs.current.has(id) && patch(id, { fileId: url, progress: 1 }),
      (e: unknown) => blobs.current.has(id) && patch(id, { error: e instanceof Error ? e.message : t('shell.uploadFailed') }),
    );
  };
  return {
    list,
    previews: Object.fromEntries(previews.current),
    busy: list.some((u) => !u.fileId),
    done: () => list.flatMap((u) => (u.fileId ? [{ url: u.fileId, name: u.name, type: u.type, bytes: u.bytes }] : [])),
    add: (files) => {
      const picked = [...files].slice(0, Math.max(0, UPLOAD_MAX - list.length));
      for (const file of picked) {
        if (file.size > MAX_FILE_BYTES) {
          toast(t('tasks.notes.uploadFailed', { error: t('tasks.quick.tooBig', { name: file.name }) }), false, 'error');
          continue;
        }
        const id = newRequestId(), type = mediaTypeOf(file);
        blobs.current.set(id, file);
        if (/^(image|video)\//.test(type)) previews.current.set(id, URL.createObjectURL(file));
        setList((l) => [...l, { id, name: file.name || 'File', type, bytes: file.size, progress: 0 }]);
        queueMicrotask(() => start(id));
      }
    },
    remove: (id) => {
      forget(id);
      setList((l) => l.filter((u) => u.id !== id));
    },
    retry: start,
    set: setList,
    open: (u) => {
      const blob = blobs.current.get(u.id);
      if (blob) void openFile(u.name, blob);
    },
    clear: () => {
      [...blobs.current.keys()].forEach(forget);
      setList([]);
    },
  };
}

interface QuickAddProps {
  status?: string;
  compact?: boolean;
  draft?: QuickDraft;
  project?: string | null;
  onClose: () => void;
}

/**
 * The modal: its box and scrim, which come and go with motion (modalMotion.ts), around the form. \`leaving\` plays it out
 * after its layer closed, then \`onGone\`; a reopen meanwhile clears \`leaving\` and passes a new \`form\`, so the same box
 * turns around with a fresh, empty form in it.
 */
export function QuickAdd({ form, leaving = false, onGone, ...props }: QuickAddProps & { form?: number; leaving?: boolean; onGone?: () => void }): ReactElement {
  const t = useT();
  const box = useRef<HTMLDivElement>(null), scrim = useRef<HTMLDivElement>(null), shown = useRef(false);
  const gone = useRef(onGone);
  gone.current = onGone;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || props.compact) return;
    if (!leaving) {
      modalIn(el, scrim.current, !shown.current);
      shown.current = true;
      return;
    }
    if (el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    let on = true;
    modalOut(el, scrim.current).then(() => on && gone.current?.(), () => undefined);
    return () => void (on = false);
  }, [leaving]);
  return (
    <>
      {props.compact ? null : (
        <div
          ref={scrim}
          className={`scrim qa-scrim ${leaving ? 'gone' : ''}`}
          onPointerDown={(e) => {
            e.preventDefault();
            if (!leaving) props.onClose();
          }}
        />
      )}
      <div ref={box} className={`pop modal qa ${props.compact ? 'compact' : ''} ${leaving ? 'gone' : ''}`} role="dialog" aria-modal="true" aria-label={t('tasks.newTask')} inert={leaving || undefined}>
        <QuickAddForm key={form} {...props} leaving={leaving} />
      </div>
    </>
  );
}

function QuickAddForm({ status = 'todo', compact = false, draft, project: inProject, onClose, leaving }: QuickAddProps & { leaving: boolean }): ReactElement {
  const m = useModel(), t = useT();
  const st = STATUSES.find(([key]) => key === status)?.[0] ?? 'todo';
  const [text, setText] = useState(draft?.title ?? '');
  const [notes, setNotes] = useState(draft?.notes ?? '');
  const [more, setMore] = useState(false);
  const [choices, setChoices] = useState<QuickAddChoices>(() => {
    const ui = getUI(), model = getModel(), here = inProject !== undefined ? inProject : ui.project || overviewTab(model, ui);
    const project = newTaskProject(model.projects, !compact && !draft && ui.page === 'tasks' ? here : null, preferredProjectId());
    return withDraftDate(project ? { project } : {}, draft?.due);
  });
  const [drafting, setDrafting] = useState(!!draft?.pending);
  const [subs, setSubs] = useState<SuggestedSubtask[]>([]);
  const typed = useRef({ title: false, notes: false }), ai = useRef<'claude' | undefined>(undefined);
  /** The open card, and what it hangs under: its pill, or the breadcrumb for the project. */
  const [picker, setPicker] = useState<{ kind: Pill; crumb?: boolean } | null>(null);
  const [error, setError] = useState('');
  const root = useRef<HTMLDivElement>(null), inp = useRef<HTMLTextAreaElement>(null), hl = useRef<HTMLDivElement>(null), notesEl = useRef<HTMLTextAreaElement>(null), clip = useRef<HTMLInputElement>(null);
  const triggers = useRef<Partial<Record<Pill | 'crumb', HTMLButtonElement | null>>>({});
  const files = useTaskFiles();
  const resolved = resolveQuickAdd(text, m, choices, st);
  const p = draft?.link && !resolved.link ? { ...resolved, link: draft.link } : resolved;
  const set = (change: QuickAddChoices) => {
    setChoices((current) => ({ ...current, ...change }));
    setError('');
  };
  const live = useRef<Draft>({ value: p, choices, text, model: m, set });
  live.current = { value: p, choices, text, model: m, set };
  const attach = (list: FileList | File[]) => !compact && files.add(list);
  const drop = useFileDropTarget(root, compact || leaving ? null : attach);
  usePastedFiles(() => root.current, attach, false);
  const pasted = (e: ClipboardEvent) => {
    if (compact || !e.clipboardData.files.length) return;
    e.preventDefault();
    attach(e.clipboardData.files);
  };

  // The title has the keyboard on the first frame the modal is drawn.
  useLayoutEffect(() => {
    inp.current?.focus({ preventScroll: true });
    if (draft) inp.current?.select();
  }, []);
  useEffect(() => {
    let on = true;
    draft?.pending?.then((d) => {
      if (!on) return;
      setDrafting(false);
      if (!typed.current.title) setText(d.title);
      if (!typed.current.notes) setNotes(d.notes);
      if (!typed.current.title || !typed.current.notes) ai.current = d.aiDraft;
      setSubs((d.subtasks ?? []).map((text) => ({ text, on: true })));
      setChoices((c) => withDraftDate(c, d.due));
      requestAnimationFrame(() => document.activeElement === inp.current && inp.current?.select());
    });
    return () => void (on = false);
  }, []);
  useLayoutEffect(() => {
    const box = hl.current?.parentElement;
    if (box && hl.current) box.style.height = Math.max(30, hl.current.offsetHeight) + 'px';
    const n = notesEl.current;
    if (n) {
      n.style.height = 'auto';
      n.style.height = n.scrollHeight + 'px';
    }
  });

  const open = (kind: Pill, crumb = false) => setPicker({ kind, crumb });
  const create = (expand = false) => {
    const model = getModel(), parsed = resolveQuickAdd(text, model, choices, st);
    const q = draft?.link && !parsed.link ? { ...parsed, link: draft.link } : parsed;
    if (!q.title) {
      inp.current?.focus();
      return;
    }
    if (files.busy) return;
    if (q.sessionId && !model.session(q.sessionId)) {
      setError(t('tasks.quick.sessionGoneError'));
      open('when');
      return;
    }
    const num = model.nextNum;
    const op = quickAddOperation(q, compact ? '' : notesWithFiles(notes, files.done()));
    if (ai.current) op.task.aiDraft = ai.current;
    const subtasks = keptSubtasks(subs);
    if (subtasks.length) op.task.subtasks = subtasks;
    if (!model.project(op.task.project)) delete op.task.project;
    const pending = act(op);
    const now = getModel(), task = now.tasks.find((x) => x.num === num);
    const when = task ? now.whenLabel(task) : '';
    toast(<Rich text={when ? t('tasks.toast.createdWhen', { when }) : t('tasks.toast.created')} parts={{ id: <span className="id">{`${PREFIX}-${num}`}</span> }} />, true);
    if (more && !expand) {
      ai.current = undefined;
      typed.current = { title: false, notes: false };
      setText('');
      setNotes('');
      setSubs([]);
      files.clear();
      setPicker(null);
      setError('');
      inp.current?.focus();
    } else onClose();
    void pending.then((r) => {
      if (!r) return;
      if (compact) bridge.shareUndo(r.undo);
      else if (r.taskId && expand) openTask(r.taskId);
      else if (r.taskId) showCreated(r.taskId);
      if (r.taskId) draft?.onCreated?.(r.taskId);
    });
  };

  const project = m.project(p.project);
  const anchor = picker ? triggers.current[picker.crumb ? 'crumb' : picker.kind] : null;
  const card = picker && !leaving && anchor ? (
    <SubmenuCard
      key={`${picker.kind}-${picker.crumb ? 'crumb' : 'pill'}`}
      below
      focus
      picker={() => pillPicker(picker.kind, live, t)}
      anchor={() => {
        const r = anchor.getBoundingClientRect(), b = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        return { menu: b, trigger: b };
      }}
      onPlace={() => undefined}
      onEnter={() => undefined}
      onBack={() => setPicker(null)}
      onDone={() => setPicker(null)}
    />
  ) : null;

  return (
    <div
      ref={root}
      className={`qa-form${drop ? ' file-drop' : ''}`}
      onPointerDown={(e) => {
        if (picker && !inSubmenu(e.target) && !(e.target as Element).closest('[data-quick-picker]')) setPicker(null);
      }}
      onFocusCapture={(e) => {
        if (picker && !inSubmenu(e.target) && !(e.target as Element).closest('[data-quick-picker]')) setPicker(null);
      }}
      onKeyDown={(e) => {
        if (e.defaultPrevented || e.nativeEvent.isComposing || inSubmenu(e.target)) return;
        const mod = e.metaKey || e.ctrlKey, field = e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement;
        if (e.key === 'Tab') {
          const fields = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled):not([tabindex="-1"]),input:not(:disabled):not([hidden]),textarea')];
          const first = fields[0], last = fields.at(-1);
          if (e.shiftKey && e.target === first) { e.preventDefault(); last?.focus(); }
          else if (!e.shiftKey && e.target === last) { e.preventDefault(); first?.focus(); }
        } else if (e.key === 'Enter' && (mod || e.target === inp.current) && !e.shiftKey) {
          e.preventDefault();
          create();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (picker) setPicker(null);
          else onClose();
        } else if (!field && !mod && !e.altKey && PILL_KEYS[e.key]) {
          e.preventDefault();
          open(PILL_KEYS[e.key]!);
        }
      }}
    >
      <div className="qhead">
        <button
          ref={(el) => void (triggers.current.crumb = el)}
          type="button"
          className="qcrumb"
          title={t('tasks.quick.chooseProject')}
          aria-haspopup="menu"
          aria-expanded={!!picker?.crumb}
          data-quick-picker="project"
          onClick={() => (picker?.crumb ? setPicker(null) : open('project', true))}
        >
          <ProjectIcon c={project?.color} icon={project?.icon} />
          <span className="lab">{project?.name ?? t('tasks.noProject')}</span>
        </button>
        <span className="qsep" aria-hidden="true">{I.right}</span>
        <span className="qhere">{t('tasks.newTask')}</span>
        <span className="id">{`${PREFIX}-${m.nextNum}`}</span>
        <span className="sp" />
        {compact ? <span className="qany">{t('tasks.quick.anyApp')}</span> : (
          <button type="button" className="qx" title={t('tasks.quick.expand')} aria-label={t('tasks.quick.expand')} disabled={files.busy} onClick={() => create(true)}>
            <Maximize2 size={14} strokeWidth={1.8} />
          </button>
        )}
        <button type="button" className="qx" aria-label={t('tasks.close')} onClick={onClose}>
          {I.x}
        </button>
      </div>
      <div className="qin">
        <div className="hl" ref={hl}>
          {highlight(text, p.marks).map((s, i) =>
            s.c ? (
              <mark key={i} style={{ '--m': s.c } as CSSProperties}>
                {s.text}
              </mark>
            ) : (
              <Fragment key={i}>{s.text}</Fragment>
            ),
          )}
          {'\u200b'}
        </div>
        <textarea
          ref={inp}
          rows={1}
          aria-label={t('tasks.taskTitle')}
          placeholder={drafting ? t('tasks.quick.drafting') : t('tasks.taskTitle')}
          spellCheck={false}
          value={text}
          onPaste={pasted}
          onChange={(e) => {
            typed.current.title = true;
            setText(e.target.value.replace(/\s*\n\s*/g, ' '));
          }}
        />
      </div>
      {compact ? null : (
        <textarea ref={notesEl} className="qnotes" aria-label={t('tasks.quick.description')} rows={1} placeholder={t('tasks.detail.descriptionHint')} value={notes} onPaste={pasted} onChange={(e) => { typed.current.notes = true; setNotes(e.target.value); }} />
      )}
      {subs.length ? (
        <div className="qsubs" role="group" aria-label={t('tasks.quick.suggested')}>
          <div className="qsubs-lab">{t('tasks.quick.suggested')}</div>
          {subs.map((x, i) => (
            <div key={i} className={`qsub ${x.on ? 'on' : ''}`}>
              <button
                type="button"
                role="checkbox"
                aria-checked={x.on}
                aria-label={t('tasks.quick.keepSubtask', { n: i + 1 })}
                className="qsub-check"
                onClick={() => setSubs((list) => list.map((y, j) => (j === i ? { ...y, on: !y.on } : y)))}
              >
                {x.on ? I.check : null}
              </button>
              <input
                className="qsub-text"
                aria-label={t('tasks.quick.subtaskN', { n: i + 1 })}
                spellCheck={false}
                value={x.text}
                onChange={(e) => {
                  const text = e.target.value;
                  setSubs((list) => list.map((y, j) => (j === i ? { ...y, text } : y)));
                }}
              />
              <button type="button" className="qsub-x" aria-label={t('tasks.quick.removeSubtask', { n: i + 1 })} onClick={() => setSubs((list) => list.filter((_, j) => j !== i))}>
                {I.x}
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {files.list.length ? <div className="qfiles"><UploadChips up={files} /></div> : null}
      <div className="qchips">
        {PILLS.map((kind) => {
          const v = pillView(kind, m, p, t);
          return (
            <button
              key={kind}
              ref={(el) => void (triggers.current[kind] = el)}
              type="button"
              className={`qc ${v.on ? 'on' : 'off'}`}
              title={v.label}
              aria-label={v.on ? t('tasks.quick.chipValue', { name: t(PILL_NAMES[kind]), value: v.label }) : v.label}
              aria-haspopup="menu"
              aria-expanded={picker?.kind === kind && !picker.crumb}
              data-quick-picker={kind}
              onClick={() => (picker?.kind === kind && !picker.crumb ? setPicker(null) : open(kind))}
            >
              <span className="qc-content">{v.node}</span>
            </button>
          );
        })}
        {p.link ? <span className="qc on" title={p.link}><span className="qc-content">{I.link}{p.link.replace(/^https?:\/\/(www\.)?/, '').slice(0, 26)}</span></span> : null}
      </div>
      {(choices.status ?? st) === 'backlog' && p.sessionId ? <div className="qpicker-note" role="status">{t('tasks.quick.backlogToTodo')}</div> : null}
      {error ? <div className="qpicker-note" role="alert">{error}</div> : null}
      {card}
      <div className="qfoot">
        {compact ? null : (
          <>
            <input ref={clip} type="file" multiple hidden onChange={(e) => (e.target.files && attach(e.target.files), (e.target.value = ''))} />
            <button type="button" className="qclip" title={t('tasks.quick.attach')} aria-label={t('tasks.quick.attach')} disabled={files.list.length >= UPLOAD_MAX} onClick={() => clip.current?.click()}>
              <Paperclip size={15} strokeWidth={1.8} />
            </button>
          </>
        )}
        <span className="sp" />
        <button
          type="button"
          role="switch"
          aria-checked={more}
          className={`tog ${more ? 'on' : ''}`}
          onClick={() => {
            setMore(!more);
            inp.current?.focus();
          }}
        >
          <i />
          {t('tasks.quick.createMore')}
        </button>
        <button type="button" className="btn pri" title={files.busy ? t('tasks.quick.uploading') : undefined} disabled={files.busy} onClick={() => create()}>
          {t('tasks.quick.create')}
        </button>
      </div>
    </div>
  );
}
