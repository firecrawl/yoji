import { describe, expect, it } from 'vitest';
import { cleanCaptainText } from './captains';
import { askDecision, askMarkers, askOtherReply, askPictures, askRows, brokenMarkers, decisionCards, driveRef, linkAskImages, stripAsk } from './ask';

const marker = (o: object) => `<!-- yoji:ask ${JSON.stringify(o)} -->`;
const go = { id: 'orbit-post', title: 'Publish the Orbit post', summary: 'Goes live on the blog at 9am.' };
const pick = { title: 'Pick the end-card line', other: true, options: [{ label: 'Plan in orbit', reply: 'end card: plan in orbit' }, { label: 'Everything, in orbit', reply: 'end card: everything', primary: true }, { label: 'Neither' }] };
const msg = `Two calls for you.\n\n${marker(go)}\n${marker(pick)}\n\nTap one each.`;

describe('ask markers', () => {
  it('defaults to Approve and Deny, replying "go on" and "no on" the id', () => {
    expect(askMarkers(marker(go))).toEqual([{ key: 'orbit-post', ref: 'orbit-post', title: 'Publish the Orbit post', summary: 'Goes live on the blog at 9am.', other: false, options: [{ label: 'Approve', reply: 'go on orbit-post' }, { label: 'Deny', reply: 'no on orbit-post' }] }]);
  });

  it('names the default replies after the title when there is no id, and keys the card on the title', () => {
    const [a] = askMarkers(marker({ title: 'Start the  Orbit render' }));
    expect(a).toMatchObject({ key: 'start-the-orbit-render', ref: 'Start the Orbit render', options: [{ label: 'Approve', reply: 'go on Start the Orbit render' }, { label: 'Deny', reply: 'no on Start the Orbit render' }] });
    expect(askMarkers(marker({ id: 'render', options: [] }))[0]).toMatchObject({ title: 'render', options: [{ reply: 'go on render' }, { reply: 'no on render' }] });
  });

  it('puts the primary option first, fills a missing reply, and allows Other', () => {
    const [a] = askMarkers(marker(pick));
    expect(a!.options).toEqual([{ label: 'Everything, in orbit', reply: 'end card: everything' }, { label: 'Plan in orbit', reply: 'end card: plan in orbit' }, { label: 'Neither', reply: 'Neither on Pick the end-card line' }]);
    expect(a!.other).toBe(true);
  });

  it('keeps the first six distinct options', () => {
    const options = ['A', 'B', 'b', 'C', 'D', 'E', 'F', 'G'].map((label) => ({ label, reply: `pick ${label}` }));
    expect(askMarkers(marker({ id: 'x', options }))[0]!.options.map((o) => o.label)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
  });

  it('skips broken, nameless, repeated and option-less markers', () => {
    const text = ['<!-- yoji:ask {not json} -->', marker({ summary: 'no name' }), marker({ id: 'x', options: 'yes' }), marker({ id: 'x', options: [{ reply: 'no label' }] }), marker({ id: 'ok' }), marker({ id: 'ok', title: 'again' })].join('\n');
    expect(askMarkers(text).map((a) => a.key)).toEqual(['ok']);
    expect(askMarkers('No markers, and <!-- a plain comment -->.')).toEqual([]);
  });

  it('says why it skipped each broken ask or ship marker, and nothing for good ones', () => {
    const text = ['Pick one. <!-- yoji:ask {not json} -->', marker({ summary: 'no name' }), marker({ id: 'x', options: 'yes' }), marker({ id: 'y', options: [{ reply: 'no label' }] }), marker({ id: 'ok' }), marker({ id: 'ok', title: 'again' }), '<!-- yoji:ship {"repo":"a/b"} -->'].join('\n');
    expect(brokenMarkers(text).map((b) => b.slice(b.lastIndexOf('-->: ') + 5))).toEqual(['no "number", "pr" or "url"', 'not JSON', 'neither "id" nor "title"', '"options" isn\'t a list', 'no option has a "label"']);
    expect(brokenMarkers(`${msg}\n<!-- yoji:ship {"repo":"a/b","pr":3} -->`)).toEqual([]);
    expect(brokenMarkers('No markers, and <!-- a plain comment -->.')).toEqual([]);
  });

  it('never shows the markers as text, beside ship markers too', () => {
    const both = `${msg}\n<!-- yoji:ship {"repo":"a/b","number":3} -->`;
    expect(stripAsk(msg)).not.toContain('yoji:ask');
    expect(cleanCaptainText(`<@user_01ABC> ${both}`)).toBe('Two calls for you.\n\n\n\n\nTap one each.');
  });

  it('reads back an option reply or an Other answer', () => {
    const [a, b] = askMarkers(msg);
    expect(askDecision('go on orbit-post', a!)).toBe('Approve');
    expect(askDecision(' No  on ORBIT-POST ', a!)).toBe('Deny');
    expect(askDecision('go on orbit-post now', a!)).toBeNull();
    expect(askDecision('orbit-post: later', a!)).toBe('later');
    expect(askDecision('about orbit-post: later', a!)).toBeNull();
    expect(askOtherReply(b!, '  Orbit,  everywhere ')).toBe('Pick the end-card line: Orbit, everywhere');
    expect(askDecision('Pick the end-card line: Orbit, everywhere', b!)).toBe('Orbit, everywhere');
    expect(askDecision('Pick the end-card line:', b!)).toBeNull();
  });
});

describe('askRows', () => {
  it('opens every card until its own reply arrives, needs-you or not', () => {
    expect(askRows(msg, []).map((r) => r.state)).toEqual(['open', 'open']);
  });

  it('folds an answered card for good and keeps its sibling open', () => {
    expect(askRows(msg, ['go on orbit-post']).map((r) => [r.state, r.chosen])).toEqual([['chosen', 'Approve'], ['open', undefined]]);
    expect(askRows(msg, ['go on orbit-post', 'end card: plan in orbit']).map((r) => r.chosen)).toEqual(['Approve', 'Plan in orbit']);
  });

  it('keeps unanswered cards open after a message of yours about something else', () => {
    expect(askRows(msg, ['no on orbit-post', 'hold the rest']).map((r) => [r.key, r.state, r.chosen])).toEqual([['orbit-post', 'chosen', 'Deny'], ['pick-the-end-card-line', 'open', undefined]]);
    expect(askRows(msg, ['Can you show me both first?', 'and the font size']).map((r) => r.state)).toEqual(['open', 'open']);
  });
});

describe('decisionCards', () => {
  const both = `${marker(go)}\n<!-- yoji:ship {"repo":"lumen/site","number":244,"title":"PR 244"} -->`;
  it('counts only a card’s own reply as its answer', () => {
    expect(decisionCards(both, ['go on orbit-post'])).toMatchObject({ asks: [{ state: 'chosen', chosen: 'Approve' }], ships: [{ number: 244, state: 'open' }] });
    expect(decisionCards(both, ['ship it on lumen/site#244'])).toMatchObject({ asks: [{ state: 'open' }], ships: [{ state: 'approved' }] });
    expect(decisionCards(both, ['something else'])).toMatchObject({ asks: [{ state: 'open' }], ships: [{ state: 'open' }] });
  });
});

describe('ask images', () => {
  const layout = {
    id: 'yoji-p6-layout',
    title: 'First-run layout',
    images: [{ src: 'drive://captain-halcyon/renders/p6/p6-layout-options.png', alt: 'A and B side by side' }],
    options: [
      { label: 'Centered card', reply: 'p6 layout: A', primary: true, image: { src: 'drive://captain-halcyon/renders/p6/p6-layout-A.png', alt: 'A: centered card' } },
      { label: 'Step rail', reply: 'p6 layout: B', image: 'https://example.com/mocks/p6%20B.png' },
    ],
  };

  it('reads card images and option images, from {src, alt} or a bare src', () => {
    const [a] = askMarkers(marker(layout));
    expect(a!.images).toEqual([{ src: 'drive://captain-halcyon/renders/p6/p6-layout-options.png', alt: 'A and B side by side' }]);
    expect(a!.options).toEqual([
      { label: 'Centered card', reply: 'p6 layout: A', image: { src: 'drive://captain-halcyon/renders/p6/p6-layout-A.png', alt: 'A: centered card' } },
      { label: 'Step rail', reply: 'p6 layout: B', image: { src: 'https://example.com/mocks/p6%20B.png', alt: 'p6 B.png' } },
    ]);
    expect(askPictures(a!).map((p) => [p.alt, p.caption])).toEqual([['A and B side by side', undefined], ['A: centered card', 'Centered card'], ['p6 B.png', 'Step rail']]);
  });

  it('takes a drive file by its ~/.capy/drive path too, and refuses a path that climbs out', () => {
    expect(driveRef('~/.capy/drive/captain-halcyon/renders/x.png')).toEqual({ location: 'captain-halcyon', path: 'renders/x.png' });
    expect(driveRef('/home/user/.capy/drive/project-orbit/a/b.png')).toEqual({ location: 'project-orbit', path: 'a/b.png' });
    expect(driveRef('drive://captain-halcyon/../secrets.png')).toBeNull();
    expect(driveRef('drive://only-a-location')).toBeNull();
    expect(askMarkers(marker({ id: 'x', images: ['~/.capy/drive/loc/a.png'] }))[0]!.images).toEqual([{ src: 'drive://loc/a.png', alt: 'a.png' }]);
  });

  it('drops bad images but keeps the card: http, data and file URLs, junk, a non-list, and more than six', () => {
    const bad = marker({ id: 'x', images: ['http://example.com/a.png', 'data:image/png;base64,AAAA', 'file:///etc/passwd', 'not a url', 42, null, { alt: 'no src' }, ['https://example.com/a.png']], options: [{ label: 'Go', image: 'javascript:alert(1)' }] });
    const [a] = askMarkers(bad);
    expect(a).toMatchObject({ key: 'x', options: [{ label: 'Go', reply: 'Go on x' }] });
    expect(a!.images).toBeUndefined();
    expect(a!.options[0]!.image).toBeUndefined();
    expect(brokenMarkers(bad)).toEqual([]);
    expect(askMarkers(marker({ id: 'y', images: 'https://example.com/a.png' }))[0]!.images).toBeUndefined();
    const many = Array.from({ length: 8 }, (_, i) => `https://example.com/${i}.png`);
    expect(askMarkers(marker({ id: 'z', images: many }))[0]!.images!.map((i) => i.alt)).toEqual(['0.png', '1.png', '2.png', '3.png', '4.png', '5.png']);
  });

  it('matches drive images to the Captain message’s files: by reference, then path, then a unique name', () => {
    const [row] = askRows(marker(layout), []);
    const linked = linkAskImages(row!, [
      { fileId: 'f-opts', name: 'p6-layout-options.png', location: 'captain-halcyon', path: 'renders/p6/p6-layout-options.png' },
      { fileId: 'f-a', name: 'p6-layout-A.png' },
    ]);
    expect(linked.images![0]!.fileId).toBe('f-opts');
    expect(linked.options[0]!.image!.fileId).toBe('f-a');
    expect(linked.options[1]!.image!.fileId).toBeUndefined();
    const twins = linkAskImages(row!, [{ fileId: 'f1', name: 'p6-layout-A.png' }, { fileId: 'f2', name: 'p6-layout-A.png' }]);
    expect(twins.options[0]!.image!.fileId).toBeUndefined();
    expect(linkAskImages(row!, []).options[0]!.image).toEqual(layout.options[0]!.image);
    const plain = askRows(marker(go), [])[0]!;
    expect(linkAskImages(plain, [{ fileId: 'f', name: 'x.png' }])).toBe(plain);
  });

  it('takes the path of a file attached to the message as a src, and refuses one that climbs out or is a URL in disguise', () => {
    const srcs = (images: unknown[]) => askMarkers(marker({ id: 'x', images }))[0]!.images?.map((i) => [i.src, i.alt]);
    expect(srcs(['/home/user/.capy/work/md24c/cover-v3.png', { src: '~/shots/a.png', alt: 'A' }, '/tmp/b.png'])).toEqual([['/home/user/.capy/work/md24c/cover-v3.png', 'cover-v3.png'], ['~/shots/a.png', 'A'], ['/tmp/b.png', 'b.png']]);
    expect(srcs(['//evil.example/a.png', '/home/user/../etc/a.png', '/home/user/renders/', 'renders/a.png'])).toBeUndefined();
  });

  it('matches each src form to the message’s files: drive by reference or by the drive path it was attached from, a path by its source path, else a unique name', () => {
    const images = [
      { src: 'drive://user-juniper/renders/launches/cover.png', alt: 'Cover' },
      { src: 'drive://user-juniper/renders/launches/visual.png', alt: 'Visual' },
      { src: '/home/user/.capy/work/md24c/cover-v3.png', alt: 'Cover v3' },
      { src: '~/.capy/work/rk3/table-v3.png', alt: 'Table' },
      { src: 'https://example.com/a.png', alt: 'Web' },
    ];
    const [row] = askRows(marker({ id: 'assets', images }), []);
    const linked = linkAskImages(row!, [
      { fileId: 'f-cover', name: 'cover.png', location: 'user-juniper', path: 'renders/launches/cover.png' },
      { fileId: 'f-visual', name: 'visual-copy.png', sourcePath: '/home/user/.capy/drive/user-juniper/renders/launches/visual.png' },
      { fileId: 'f-v3', name: 'cover-v3.png', sourcePath: '/home/user/.capy/work/md24c/cover-v3.png' },
      { fileId: 'f-table', name: 'renamed.png', sourcePath: '/home/user/.capy/work/rk3/table-v3.png' },
    ]);
    expect(linked.images!.map((i) => i.fileId)).toEqual(['f-cover', 'f-visual', 'f-v3', 'f-table', undefined]);
  });

  it('leaves a drive picture unlinked when only a differently named copy of it is attached, so it shows as one that couldn’t load', () => {
    const [row] = askRows(marker({ id: 'cover', images: [{ src: 'drive://user-juniper/renders/launches/2026-12-24/cover.png', alt: 'Cover v3' }] }), []);
    const linked = linkAskImages(row!, [{ fileId: 'f-copy', name: 'cover-v3.png', sourcePath: '/home/user/.capy/work/md24c/cover-v3.png' }, { fileId: 'f-other', name: 'table-v3.png', sourcePath: '/home/user/.capy/work/rk3/table-v3.png' }]);
    expect(linked.images![0]!.fileId).toBeUndefined();
  });
});
