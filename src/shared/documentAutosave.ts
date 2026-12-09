import { mergeDocuments, type MergedDocument } from './documentMerge';

export interface DocumentDraft { title: string; content: string }
export interface SavedDocument { revision: number; updatedAt: number }
export type SaveState = 'saved' | 'pending' | 'saving' | 'error';

/** The message documents:update throws when the document was saved elsewhere since this draft's revision. */
const CONFLICT = /changed in another window/;
const CONFLICT_GRACE_MS = 4000;

export class DocumentAutosave {
  private draft: DocumentDraft;
  /** The saved version the draft started from (the last one this device saved or took from the server). */
  private base: DocumentDraft | null;
  /** The last version known to be saved, compared field by field: no copy of a long document is made per keystroke. */
  private saved: DocumentDraft | null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private conflictTimer: ReturnType<typeof setTimeout> | undefined;
  private flight: Promise<boolean> | null = null;
  /** A newer version from another device that arrived while a save was in flight. */
  private incoming: { draft: DocumentDraft; revision: number } | null = null;
  /** A draft recovered from this device, until a version is saved or taken: its own save may still be on its way. */
  private recovered: DocumentDraft | null;
  revision: number;
  state: SaveState = 'saved';
  error: unknown = null;
  /** Shows a version that arrived or was merged while a save was in flight; set by the editor that owns this draft. */
  onRemote?: (draft: DocumentDraft, kept: number, otherTitle?: string) => void;

  /** `initial` is the saved version at `revision`; null when it isn't known (a recovered draft from before bases were kept). */
  constructor(initial: DocumentDraft | null, revision: number, private persist: (draft: DocumentDraft, revision: number) => Promise<SavedDocument>, private notify: () => void, private delay = 700, draft?: DocumentDraft) {
    this.base = initial;
    this.saved = initial;
    this.draft = draft ?? initial ?? { title: '', content: '' };
    this.recovered = draft ?? null;
    this.revision = revision;
    if (this.dirty) this.state = 'pending';
  }

  get dirty(): boolean { return !this.saved || this.draft.title !== this.saved.title || this.draft.content !== this.saved.content; }
  get current(): DocumentDraft { return this.draft; }
  /** The saved version this draft started from, kept with a recovered draft so it can merge later. */
  get savedVersion(): DocumentDraft | null { return this.base; }

  private adopt(draft: DocumentDraft, revision: number): void {
    this.recovered = null;
    this.base = draft;
    this.saved = draft;
    this.revision = revision;
  }

  acceptRemote(draft: DocumentDraft, revision: number): boolean {
    if (this.dirty || this.flight || revision < this.revision) return false;
    this.adopt(draft, revision);
    this.draft = draft;
    this.state = 'saved';
    this.notify();
    return true;
  }

  /**
   * A newer saved version from another device. Clean drafts take it as it is; a draft with unsaved edits is merged
   * with it (see mergeDocuments) and saved again. Answers what the editor should now show, or null for nothing
   * new (an older version, the echo of this device's own save, or one held until the save in flight settles).
   */
  receiveRemote(draft: DocumentDraft, revision: number): MergedDocument | null {
    if (revision <= this.revision) return null;
    if (this.flight) {
      if (!this.incoming || revision > this.incoming.revision) this.incoming = { draft, revision };
      return null;
    }
    if (!this.dirty) {
      this.acceptRemote(draft, revision);
      return { draft, kept: 0 };
    }
    return this.merge(draft, revision);
  }

  private merge(remote: DocumentDraft, revision: number): MergedDocument | null {
    const own = this.recovered?.content === remote.content && this.recovered.title.trim() === remote.title.trim();
    const merged = own ? null : mergeDocuments(this.base, this.draft, remote);
    if (!own && !merged) return null;
    clearTimeout(this.conflictTimer);
    this.adopt(remote, revision);
    if (merged) this.draft = merged.draft;
    this.error = null;
    this.state = this.dirty ? 'pending' : 'saved';
    this.notify();
    clearTimeout(this.timer);
    if (this.dirty) this.timer = setTimeout(() => { void this.flush(); }, 0);
    return merged;
  }

  reset(draft: DocumentDraft, revision: number): boolean {
    if (this.flight) return false;
    clearTimeout(this.timer);
    clearTimeout(this.conflictTimer);
    this.adopt(draft, revision);
    this.draft = draft;
    this.state = 'saved';
    this.error = null;
    this.notify();
    return true;
  }

  change(draft: DocumentDraft): void {
    this.draft = draft;
    clearTimeout(this.timer);
    const dirty = this.dirty;
    if (this.state !== 'saving') this.state = dirty ? 'pending' : 'saved';
    this.error = null;
    this.notify();
    if (dirty) this.timer = setTimeout(() => { void this.flush(); }, this.delay);
  }

  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    if (this.flight) {
      if (!await this.flight) return false;
      return this.flush();
    }
    if (!this.dirty) return true;
    const draft = { title: this.draft.title, content: this.draft.content };
    this.state = 'saving';
    this.error = null;
    this.notify();
    let conflict = false;
    this.flight = Promise.resolve().then(() => this.persist(draft, this.revision)).then((result) => {
      this.recovered = null;
      this.base = draft;
      this.saved = draft;
      this.revision = result.revision;
      this.state = this.dirty ? 'pending' : 'saved';
      return true;
    }).catch((error: unknown) => {
      conflict = CONFLICT.test(error instanceof Error ? error.message : String((error as { data?: unknown })?.data ?? error));
      this.error = error;
      this.state = 'error';
      return false;
    });
    const success = await this.flight;
    this.flight = null;
    const incoming = this.incoming;
    this.incoming = null;
    if (incoming && incoming.revision > this.revision) {
      const shown: MergedDocument | null = this.dirty ? this.merge(incoming.draft, incoming.revision) : this.acceptRemote(incoming.draft, incoming.revision) ? { draft: incoming.draft, kept: 0 } : null;
      if (shown) {
        this.onRemote?.(shown.draft, shown.kept, shown.otherTitle);
        return this.dirty ? this.flush() : true;
      }
    }
    if (!success && conflict) {
      // The other device's version is on its way down the subscription; receiveRemote merges and saves when it lands.
      this.state = 'pending';
      const error = this.error;
      this.error = null;
      clearTimeout(this.conflictTimer);
      this.conflictTimer = setTimeout(() => { if (this.state === 'pending' && this.dirty) { this.state = 'error'; this.error = error; this.notify(); } }, CONFLICT_GRACE_MS);
    }
    this.notify();
    return success && this.dirty ? this.flush() : success;
  }

  dispose(): void { clearTimeout(this.timer); clearTimeout(this.conflictTimer); }
}
