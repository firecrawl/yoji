// Decisions asked together: two or more yoji:ask markers in one message are one card with a step each, in marker order
// (askGroups), unless `group` splits them; `step` names a step; an option's picture can be one frame of a sheet
// (`region`); and a card takes up to six options. openStep says which step is open.
import { describe, expect, it } from 'vitest';
import { ASK_OPTIONS_MAX, ASK_STEP_MAX, askGroups, askMarkers, askPictures, linkAskImages, openStep, regionBox, regionShape, stepName } from './ask';

const marker = (v: unknown) => `<!-- yoji:ask ${JSON.stringify(v)} -->`;
const sheet = 'drive://user/renders/finance-film/02-transcripts/v5/sheet-v5.png';

/** The Finance v5 message as a Captain would send it now: the intro in prose, then a marker per beat with its paragraph, its sheet and each option's frame cropped from it. */
const finance = [
  'Finance v5 is in: 30 new frames, 10 per beat. Pick one per beat.',
  marker({
    key: 'finance-v5-beat2', step: 'Beat 2 · Earnings call transcripts', title: 'Finance beat 2 (transcripts): pick a frame',
    context: 'My pick is **3, Out of the audio**: a quote lifts out of the waveform at its timestamp.',
    images: [{ src: sheet, alt: 'Beat 2 v5, all 10 frames' }],
    options: [
      { label: '1 Skip to Q&A', does: 'Scrubber jumps to the Q&A', image: { src: sheet, region: [0, 0.1, 0.2, 0.45] } },
      { label: '3 Out of the audio', does: 'Quote lifts out of the waveform', image: { src: sheet, region: [0.4, 0.1, 0.2, 0.45] } },
      { label: '4 Raised on the call', does: '70% to 75% stat' },
      { label: '7 35 of 62 turns', does: 'Stat with transcript lines' },
      { label: '9 Into your model', does: 'Number lands in a model row' },
      { label: '10 The exact moment', does: 'Share a timestamped quote' },
    ],
    recommended: 1,
  }),
  marker({ key: 'finance-v5-beat3', step: 'Beat 3 · Short interest and dark pools', title: 'Finance beat 3: pick a frame', options: [{ label: '3 Dark-pool tab' }, { label: '8 Back to 2017' }], recommended: 0 }),
  marker({ key: 'finance-v5-beat4', title: 'Finance beat 4 (Form D): pick a frame', options: [{ label: '7 Mosaic' }, { label: '9 Redaction wipe' }], recommended: 0 }),
].join('\n\n');

describe('decisions asked together', () => {
  it('keeps all six of beat 2\'s options, the recommended one first', () => {
    expect(ASK_OPTIONS_MAX).toBe(6);
    const [beat2] = askMarkers(finance);
    expect(beat2!.options.map((o) => o.label)).toEqual(['3 Out of the audio', '1 Skip to Q&A', '4 Raised on the call', '7 35 of 62 turns', '9 Into your model', '10 The exact moment']);
    expect(beat2!.recommended).toBe(true);
  });

  it('reads a step name, cut to its limit, and a group, and leaves both out when blank', () => {
    const [beat2, beat3, beat4] = askMarkers(finance);
    expect([beat2!.step, beat3!.step, beat4!.step]).toEqual(['Beat 2 · Earnings call transcripts', 'Beat 3 · Short interest and dark pools', undefined]);
    expect([stepName(beat2!), stepName(beat4!)]).toEqual(['Beat 2 · Earnings call transcripts', 'Finance beat 4 (Form D): pick a frame']);
    expect(askMarkers(marker({ id: 'a', step: 'x'.repeat(80), group: '  ' }))[0]).toMatchObject({ step: 'x'.repeat(ASK_STEP_MAX) });
    expect(askMarkers(marker({ id: 'a', group: '  ' }))[0]!.group).toBeUndefined();
    expect(askMarkers(marker({ id: 'a', group: ' picks ' }))[0]!.group).toBe('picks');
  });

  it('asks every decision of a message on one card, in marker order', () => {
    expect(askGroups(askMarkers(finance)).map((g) => g.map((a) => a.key))).toEqual([['finance-v5-beat2', 'finance-v5-beat3', 'finance-v5-beat4']]);
  });

  it('splits them by group, each group where its first decision was, and a group of one is a card of its own', () => {
    const text = ['a', 'b', 'c', 'd'].map((id, i) => marker({ id, title: id.toUpperCase(), ...(i % 2 ? { group: 'later' } : {}) })).join('\n');
    expect(askGroups(askMarkers(text)).map((g) => g.map((a) => a.key))).toEqual([['a', 'c'], ['b', 'd']]);
    const alone = marker({ id: 'one', title: 'One' }) + marker({ id: 'two', title: 'Two', group: 'own' });
    expect(askGroups(askMarkers(alone)).map((g) => g.map((a) => a.key))).toEqual([['one'], ['two']]);
  });

  it('leaves a message with one decision exactly as it was: one card, nothing new on it', () => {
    const [only] = askGroups(askMarkers(marker({ id: 'orbit', title: 'Start the render' })));
    expect(only).toEqual([{ key: 'orbit', ref: 'orbit', title: 'Start the render', summary: '', other: false, options: [{ label: 'Approve', reply: 'go on orbit' }, { label: 'Deny', reply: 'no on orbit' }] }]);
  });
});

describe('a picture cropped to one frame of a sheet', () => {
  it('reads a region as four fractions kept inside the picture, and drops one that isn\'t', () => {
    const img = (region: unknown) => askMarkers(marker({ id: 'x', images: [{ src: 'https://example.com/s.png', region }] }))[0]!.images![0]!.region;
    expect(img([0.4, 0.1, 0.2, 0.45])).toEqual([0.4, 0.1, 0.2, 0.45]);
    expect(img([0.9, 0.9, 0.5, 0.5])).toEqual([0.9, 0.9, 0.09999999999999998, 0.09999999999999998]);
    expect(img([-1, 0, 0.5, 0.5])).toEqual([0, 0, 0.5, 0.5]);
    for (const bad of [[0, 0, 0, 0.5], [0, 0, 0.5], [0, 0, '0.5', 0.5], 'all', null, [0, 0, -0.2, 0.5]]) expect(img(bad)).toBeUndefined();
  });

  it('places the sheet so the region fills the frame, and the frame takes the region\'s shape', () => {
    expect(regionBox([0.4, 0.1, 0.2, 0.45], 60, 34)).toEqual({ left: -120, top: -34 * (0.1 / 0.45), width: 300, height: 34 / 0.45 });
    expect(regionBox(undefined, 60, 34)).toEqual({ left: 0, top: 0, width: 60, height: 34 });
    expect(regionShape([0, 0, 0.2, 0.5], 6080 / 1680)).toBeCloseTo((6080 * 0.2) / (1680 * 0.5));
    expect(regionShape(undefined, 1.5)).toBe(1.5);
  });

  it('keeps the region when the sheet is matched to the message\'s files, so every cropped option loads the one attachment', () => {
    const [beat2] = askMarkers(finance);
    const linked = linkAskImages({ ...beat2!, state: 'open' }, [{ fileId: 'file_sheet', location: 'user', path: 'renders/finance-film/02-transcripts/v5/sheet-v5.png' }]);
    expect(askPictures(linked).map((p) => [p.fileId, p.region ?? null, p.caption ?? null])).toEqual([
      ['file_sheet', null, null],
      ['file_sheet', [0.4, 0.1, 0.2, 0.45], '3 Out of the audio'],
      ['file_sheet', [0, 0.1, 0.2, 0.45], '1 Skip to Q&A'],
    ]);
  });
});

describe('which step is open', () => {
  it('opens the first step that waits on you from the last one answered, wrapping round', () => {
    expect(openStep([true, true, true], null, 0)).toBe(0);
    expect(openStep([false, true, true], null, 0)).toBe(1);
    expect(openStep([true, false, true], null, 1)).toBe(2);
    expect(openStep([true, false, false], null, 2)).toBe(0);
  });

  it('keeps a step open while its answer is on its way, since it still waits on you', () => {
    expect(openStep([true, true], null, 0)).toBe(0);
  });

  it('opens the step you opened, decided or not, and none once all are decided', () => {
    expect(openStep([false, true, true], 0, 0)).toBe(0);
    expect(openStep([true, true, true], 2, 0)).toBe(2);
    expect(openStep([false, false, false], null, 2)).toBe(-1);
    expect(openStep([false, false], 5, 0)).toBe(-1);
  });
});
