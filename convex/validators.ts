import { v } from 'convex/values';
import { documentFields } from './documents';

export const status = v.union(
  v.literal('backlog'),
  v.literal('todo'),
  v.literal('progress'),
  v.literal('review'),
  v.literal('blocked'),
  v.literal('done'),
  v.literal('canceled'),
);

export const taskOwner = v.object({ id: v.string(), name: v.string(), avatar: v.optional(v.string()) });
export const checklistItem = v.object({ text: v.string(), done: v.boolean(), date: v.optional(v.string()), status: v.optional(status), owner: v.optional(taskOwner) });

export const taskFields = {
  num: v.number(),
  title: v.string(),
  notes: v.string(),
  status,
  priority: v.number(),
  tags: v.array(v.string()),
  length: v.number(),
  day: v.optional(v.string()),
  sessionId: v.optional(v.id('sessions')),
  due: v.optional(v.string()),
  link: v.string(),
  checklist: v.array(checklistItem),
  createdAt: v.number(),
  updatedAt: v.number(),
  completedAt: v.optional(v.number()),
  /** Manual order; tasks without one sort by number. */
  rank: v.optional(v.number()),
  /** The project this task belongs to (a projects id). */
  project: v.optional(v.string()),
  /** Set when quick add's draft for it was written by a Claude model. */
  aiDraft: v.optional(v.literal('claude')),
  /** Who owns it: a Slack person, shown by their avatar and never notified. */
  owner: v.optional(taskOwner),
  /** The task this one is a subtask of, a tasks id (one level deep). */
  parent: v.optional(v.string()),
  /** The task for a launch itself, closed the day after its date (launchClose.ts). */
  launch: v.optional(v.boolean()),
  /** Set when yoji closed it the day after its launch: when, and the launch day it closed for. */
  autoClosed: v.optional(v.object({ at: v.number(), day: v.string() })),
};

/** Who made a task change (src/shared/taskActivity.ts). */
export const activityActor = v.union(v.literal('you'), v.literal('agent'), v.literal('yoji'));

/**
 * One entry in a task's Activity (convex/taskActivity.ts): what changed and who changed it. `task` is a string so an
 * entry outlives a delete that undo may take back (undo moves it to the task's new id).
 */
export const taskEventFields = {
  task: v.string(),
  at: v.number(),
  actor: activityActor,
  kind: v.union(
    v.literal('created'),
    v.literal('notes'),
    v.literal('status'),
    v.literal('priority'),
    v.literal('owner'),
    v.literal('due'),
    v.literal('project'),
    v.literal('title'),
    v.literal('link'),
    v.literal('subtaskRenamed'),
    v.literal('labels'),
    v.literal('subtaskAdded'),
    v.literal('subtaskDone'),
    v.literal('subtaskReopened'),
    v.literal('subtaskRemoved'),
  ),
  from: v.optional(v.string()),
  to: v.optional(v.string()),
  added: v.optional(v.array(v.string())),
  removed: v.optional(v.array(v.string())),
};

/** A comment on a task, with the files attached to it (in Convex storage, uploaded as a chat's are). A reply has the comment it answers as `parent`. */
export const taskCommentFields = {
  task: v.string(),
  parent: v.optional(v.id('taskComments')),
  at: v.number(),
  text: v.string(),
  editedAt: v.optional(v.number()),
  files: v.optional(v.array(v.object({ storageId: v.id('_storage'), name: v.string(), type: v.string(), bytes: v.number() }))),
};

/** The Google event showing a session on the task-sessions calendar, and the name and times it was last sent. */
export const sessionMirror = v.object({ calendar: v.id('calendars'), eventId: v.string(), synced: v.string() });

export const sessionFields = {
  day: v.string(),
  start: v.number(),
  end: v.number(),
  title: v.string(),
  tag: v.optional(v.string()),
  /** Kept off the task-sessions calendar even while that setting is on. */
  unmirrored: v.optional(v.boolean()),
  /** Made in the calendar and its popover still open: kept off Google until it's kept (sessions.keep); undo keeps the current value. */
  draft: v.optional(v.boolean()),
  /** Written only by mirror.ts; undo keeps the current value. */
  mirror: v.optional(sessionMirror),
  /** The pending mirror sync, so a burst of edits schedules one. */
  mirrorJob: v.optional(v.id('_scheduled_functions')),
};

export const projectFields = {
  name: v.string(),
  color: v.string(),
  order: v.number(),
  createdAt: v.number(),
  /** A PROJECT_ICONS key; without one the project shows the default glyph. */
  icon: v.optional(v.string()),
  /** False keeps the project's tasks off Home and the Calendar; they stay in Tasks and the project. Unset is shown. */
  homeAndCalendar: v.optional(v.boolean()),
};

export const tagFields = { name: v.string(), color: v.string(), order: v.number() };

/** The state of one document before an action; `before: null` means the action created it. */
export const undoEntry = v.union(
  v.object({ table: v.literal('tasks'), id: v.string(), before: v.union(v.null(), v.object(taskFields)) }),
  v.object({ table: v.literal('sessions'), id: v.string(), before: v.union(v.null(), v.object(sessionFields)) }),
  v.object({ table: v.literal('projects'), id: v.string(), before: v.union(v.null(), v.object(projectFields)) }),
  v.object({ table: v.literal('tags'), id: v.string(), before: v.union(v.null(), v.object(tagFields)) }),
  v.object({ table: v.literal('counter'), before: v.number(), after: v.number() }),
  /** A document yoji Agent changed; `after` is the title and text it saved, so Undo takes back only its own edit (convex/undo.ts). */
  v.object({ table: v.literal('documents'), id: v.string(), before: v.union(v.null(), v.object(documentFields)), after: v.optional(v.object({ title: v.string(), content: v.string() })) }),
  /** A folder yoji Agent made; Undo removes it and moves anything put in it since up a level. */
  v.object({ table: v.literal('folders'), id: v.string(), before: v.null() }),
);
