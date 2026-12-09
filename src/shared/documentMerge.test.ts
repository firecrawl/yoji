import { describe, expect, it } from 'vitest';
import { mergeDocuments } from './documentMerge';

const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const doc = (...texts: string[]) => JSON.stringify({ type: 'doc', content: texts.map(p) });
const texts = (content: string) => (JSON.parse(content).content as { content: { text: string }[] }[]).map((b) => b.content[0].text);
const draft = (...lines: string[]) => ({ title: 'Notes', content: doc(...lines) });

describe('merging two devices’ edits to one document', () => {
  const base = draft('one', 'two', 'three', 'four');

  it('combines edits to different paragraphs', () => {
    const merged = mergeDocuments(base, draft('one', 'two (mac)', 'three', 'four'), draft('one', 'two', 'three', 'four (phone)'))!;
    expect(texts(merged.draft.content)).toEqual(['one', 'two (mac)', 'three', 'four (phone)']);
    expect(merged.kept).toBe(0);
  });

  it('combines edits to neighbouring paragraphs', () => {
    const merged = mergeDocuments(base, draft('one', 'two (mac)', 'three', 'four'), draft('one', 'two', 'three (phone)', 'four'))!;
    expect(texts(merged.draft.content)).toEqual(['one', 'two (mac)', 'three (phone)', 'four']);
    expect(merged.kept).toBe(0);
  });

  it('keeps paragraphs each side added and drops one only the other side deleted', () => {
    const merged = mergeDocuments(base, draft('zero', 'one', 'two', 'three', 'four'), draft('one', 'two', 'four', 'five'))!;
    expect(texts(merged.draft.content)).toEqual(['zero', 'one', 'two', 'four', 'five']);
  });

  it('combines an edit to a paragraph with what the other side added right after it or right before it', () => {
    const after = mergeDocuments(base, draft('one', 'two', 'three', 'four (mac)'), draft('one', 'two', 'three', 'four', 'five'))!;
    expect(texts(after.draft.content)).toEqual(['one', 'two', 'three', 'four (mac)', 'five']);
    expect(after.kept).toBe(0);
    const before = mergeDocuments(base, draft('zero', 'one', 'two', 'three', 'four'), draft('one (phone)', 'two', 'three', 'four'))!;
    expect(texts(before.draft.content)).toEqual(['zero', 'one (phone)', 'two', 'three', 'four']);
    expect(before.kept).toBe(0);
  });

  it('keeps both versions when both changed the same paragraph, the other device’s first', () => {
    const merged = mergeDocuments(base, draft('one', 'two mac', 'three', 'four'), draft('one', 'two phone', 'three', 'four'))!;
    expect(texts(merged.draft.content)).toEqual(['one', 'two phone', 'two mac', 'three', 'four']);
    expect(merged.kept).toBe(1);
  });

  it('keeps the other device’s edit to a paragraph this one deleted', () => {
    const merged = mergeDocuments(base, draft('one', 'three', 'four'), draft('one', 'two edited', 'three', 'four'))!;
    expect(texts(merged.draft.content)).toEqual(['one', 'two edited', 'three', 'four']);
  });

  it('keeps an empty line either side added at the end after what the other side added there, without counting it as kept', () => {
    const merged = mergeDocuments(base, { title: 'Notes', content: JSON.stringify({ type: 'doc', content: [...JSON.parse(base.content).content, { type: 'paragraph' }] }) }, draft('one', 'two', 'three', 'four', 'five'))!;
    expect(JSON.parse(merged.draft.content).content).toEqual([p('one'), p('two'), p('three'), p('four'), p('five'), { type: 'paragraph' }]);
    expect(merged.kept).toBe(0);
    const other = mergeDocuments(base, draft('one', 'two', 'three', 'four', 'five'), { title: 'Notes', content: JSON.stringify({ type: 'doc', content: [...JSON.parse(base.content).content, { type: 'paragraph' }] }) })!;
    expect(JSON.parse(other.draft.content).content).toEqual([p('one'), p('two'), p('three'), p('four'), p('five'), { type: 'paragraph' }]);
    expect(other.kept).toBe(0);
  });

  it('takes the same change once when both sides made it', () => {
    const merged = mergeDocuments(base, draft('one', 'TWO', 'three', 'four'), draft('one', 'TWO', 'three', 'four'))!;
    expect(texts(merged.draft.content)).toEqual(['one', 'TWO', 'three', 'four']);
    expect(merged.kept).toBe(0);
  });

  it('takes the other device’s title unless this one renamed it too', () => {
    expect(mergeDocuments(base, draft('one', 'two', 'three', 'four'), { ...base, title: 'Renamed' })!.draft.title).toBe('Renamed');
    expect(mergeDocuments(base, { ...base, title: 'Mine' }, { ...base, title: 'Theirs' })!.draft.title).toBe('Mine');
  });

  it('when both renamed it, keeps this title and hands back the other instead of counting it as kept', () => {
    const merged = mergeDocuments(base, { ...draft('one', 'two', 'three', 'four'), title: 'Notes alpha' }, { ...draft('one', 'two', 'three', 'four'), title: 'Notes bravo' })!;
    expect(merged.draft.title).toBe('Notes alpha');
    expect(merged.otherTitle).toBe('Notes bravo');
    expect(merged.kept).toBe(0);
    expect(mergeDocuments(base, draft('one', 'two mac', 'three', 'four'), { ...draft('one', 'two', 'three', 'four'), title: 'Renamed' })!.otherTitle).toBeUndefined();
    expect(mergeDocuments(base, { ...base, title: 'Same ' }, { ...base, title: 'Same' })!.otherTitle).toBeUndefined();
    expect(mergeDocuments(null, { ...base, title: 'Mine' }, { ...base, title: 'Theirs' })!.otherTitle).toBe('Theirs');
  });

  it('without the starting version, keeps everything either side has', () => {
    const merged = mergeDocuments(null, draft('one', 'mac', 'three'), draft('one', 'phone', 'three'))!;
    expect(texts(merged.draft.content)).toEqual(['one', 'phone', 'mac', 'three']);
  });

  it('gives up on content it can’t read', () => {
    expect(mergeDocuments(base, { title: 'x', content: 'nope' }, base)).toBeNull();
  });
});
