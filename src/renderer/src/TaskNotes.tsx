// A task's description: the documents editor (Tiptap and ProseMirror), loaded on its own so the first screen doesn't wait for it.
import { memo, useEffect, useRef, useState, type ReactElement } from 'react';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import { exitSuggestion } from '@tiptap/suggestion';
import { notesDocument, storedNotes } from '../../shared/documentContent';
import { openDocFile } from './attachFiles';
import { errorText, run, uploadImage } from './data';
import { documentExtensions, insertImages, slashKey, type SlashState } from './documentEditor';
import { FormatBubble, SlashMenu, taskMentions } from './RichParts';
import { toast } from './store';
import { useT } from '../../shared/i18n/react';
import { t as tr } from '../../shared/i18n';

/** The paperclip under the description: each file uploads as a pasted or dropped one does, and lands at the description's end as an image or a file card, the blocks the New task modal adds its files as. */
export function attachFiles(editor: Editor, files: File[]): boolean {
  return insertImages(editor, files, uploadImage, (e) => toast(tr('tasks.notes.uploadFailed', { error: errorText(e) }), false, 'error'), editor.state.doc.content.size);
}

/** The description: the documents editor (formatting, links, lists, images) saving into the task's notes. It takes only the notes, so an edit to the title doesn't redraw it. */
export const Notes = memo(function Notes({ id, notes, editorRef }: { id: string; notes: string; editorRef: { current: Editor | null } }): ReactElement {
  const t = useT();
  const [slash, setSlash] = useState<SlashState | null>(null), [linkOpen, setLinkOpen] = useState(false);
  const saved = useRef(notes), queued = useRef<string | null>(null), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flush = () => {
    clearTimeout(timer.current);
    const value = queued.current;
    queued.current = null;
    if (value === null || value === saved.current) return;
    saved.current = value;
    void run({ kind: 'updateTask', id, patch: { notes: value } }).catch(() => undefined);
  };
  const editor = useEditor(
    {
      extensions: documentExtensions(setSlash, { placeholder: t('tasks.detail.descriptionHint'), upload: uploadImage, onUploadError: (e) => toast(t('tasks.notes.uploadFailed', { error: errorText(e) }), false, 'error'), onOpenFile: openDocFile, onLinkKey: () => setLinkOpen(true), tasks: taskMentions }),
      content: notesDocument(notes),
      editorProps: { attributes: { class: 'docs-prose tp-notes', role: 'textbox', 'aria-label': t('tasks.detail.description'), 'aria-multiline': 'true', spellcheck: 'true' } },
      onUpdate: ({ editor: e }) => {
        queued.current = storedNotes(e.getJSON());
        clearTimeout(timer.current);
        timer.current = setTimeout(flush, 400);
      },
      onBlur: ({ editor: e }) => {
        exitSuggestion(e.view, slashKey);
        flush();
      },
    },
    [id],
  );
  editorRef.current = editor;
  useEffect(() => flush, [id]);
  useEffect(() => {
    if (!editor || editor.isFocused || queued.current !== null || notes === saved.current) return;
    saved.current = notes;
    editor.commands.setContent(notesDocument(notes), { emitUpdate: false });
  }, [editor, notes]);
  if (!editor)
    return (
      <div className="docs-prose tp-notes" aria-label={t('tasks.detail.description')}>
        <p className="is-editor-empty" data-placeholder={t('tasks.detail.descriptionHint')} />
      </div>
    );
  return (
    <>
      <EditorContent editor={editor} />
      <FormatBubble editor={editor} linkOpen={linkOpen} setLinkOpen={setLinkOpen} />
      {slash && <SlashMenu editor={editor} slash={slash} />}
    </>
  );
});
